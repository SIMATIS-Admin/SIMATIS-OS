import { and, desc, eq, inArray, lt, sql } from 'drizzle-orm';
import { zoned } from '../connecteurs/google/creneaux.js';
import type { Database, Tx } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { withInstance } from '../db/context.js';
import { listInstances } from '../instances/service.js';
import { logEvent } from '../journal/service.js';
import { jourDe } from '../pilotage/realisees.js';
import { CLES, paramsOf, paramsSchemas, ROUTINES } from './params.js';
import {
  executions,
  routines,
  type CauseExecution,
  type CleRoutine,
  type Execution,
  type Rapport,
  type Routine,
} from './schema.js';

export class DejaEnCours extends Error {}
export class RoutineInconnue extends Error {}

// Raised by a tool that needs a missing connection: the run stops there and is marked failed.
export class RoutineArretee extends Error {
  constructor(
    message: string,
    readonly executionId: string | null,
  ) {
    super(message);
  }
}

const isCle = (cle: string): cle is CleRoutine => (CLES as string[]).includes(cle);
export function cleOf(cle: string): CleRoutine {
  if (!isCle(cle)) throw new RoutineInconnue(`Routine inconnue : ${cle}`);
  return cle;
}

// The instance's routines, created with their defaults the first time they are read.
export async function listerRoutines(tx: Tx): Promise<Routine[]> {
  await tx
    .insert(routines)
    .values(
      ROUTINES.map((r) => ({
        instanceId: currentInstance,
        cle: r.cle,
        skill: r.skill,
        params: paramsOf(r.cle, {}),
        actif: !r.pause,
      })),
    )
    .onConflictDoNothing();
  const rows = await tx.select().from(routines).where(eq(routines.instanceId, currentInstance));
  return CLES.map((cle) => rows.find((r) => r.cle === cle)).filter((r): r is Routine => !!r);
}

export async function getRoutine(tx: Tx, cle: CleRoutine): Promise<Routine> {
  const routine = (await listerRoutines(tx)).find((r) => r.cle === cle);
  if (!routine) throw new RoutineInconnue(`Routine inconnue : ${cle}`);
  return routine;
}

// Demande retirée par une mise en pause : ni un passage ni un échec. À la réactivation, la routine
// repart comme si rien n'avait été demandé.
const retiree = () => ({
  statut: 'terminee' as const,
  debut: null,
  fin: new Date(),
  etapes: [],
  rapport: {
    fait: ['Mise en pause avant son passage.'],
    attente: [],
    echec: [],
    cause: 'pause' as const,
  },
  updatedAt: new Date(),
});
export const nonRetiree = sql`coalesce(${executions.rapport}->>'cause', '') <> 'pause'`;

// Settings are checked against their bounds (e.g. quotidienne.aRelire: 1 to 50) before being saved.
export async function modifierRoutine(
  tx: Tx,
  cle: CleRoutine,
  change: { actif?: boolean; params?: Record<string, unknown> },
): Promise<Routine> {
  const current = await getRoutine(tx, cle);
  const params = change.params
    ? paramsSchemas[cle].parse({ ...paramsOf(cle, current.params), ...change.params })
    : current.params;
  const [row] = await tx
    .update(routines)
    .set({ actif: change.actif ?? current.actif, params, updatedAt: new Date() })
    .where(eq(routines.id, current.id))
    .returning();
  // Une demande peut attendre le Mac toute la journée : en pause, elle ne doit plus partir.
  if (change.actif === false)
    await tx
      .update(executions)
      .set(retiree())
      .where(
        and(
          eq(executions.instanceId, currentInstance),
          eq(executions.routine, cle),
          eq(executions.statut, 'demandee'),
        ),
      );
  const nom = ROUTINES.find((r) => r.cle === cle)?.nom ?? cle;
  await logEvent(tx, {
    acteur: 'pilote',
    action:
      change.actif === undefined
        ? `Réglages modifiés : ${nom}`
        : `Routine ${change.actif ? 'activée' : 'mise en pause'} : ${nom}`,
    niveau: 'L2',
  });
  return row ?? current;
}

// Vigilance 5: a second request while a run is open is refused (also enforced by a unique index).
export async function demanderExecution(tx: Tx, cle: CleRoutine, par: string): Promise<Execution> {
  const routine = await getRoutine(tx, cle);
  if (!routine.actif) throw new DejaEnCours('Routine en pause : activez-la pour la lancer.');
  const [ouverte] = await tx
    .select({ id: executions.id })
    .from(executions)
    .where(
      and(
        eq(executions.instanceId, currentInstance),
        eq(executions.routine, cle),
        inArray(executions.statut, ['demandee', 'en_cours']),
      ),
    );
  if (ouverte) throw new DejaEnCours('Une exécution de cette routine est déjà en cours.');
  const [row] = await tx
    .insert(executions)
    .values({ instanceId: currentInstance, routine: cle, demandePar: par })
    .returning();
  if (!row) throw new Error('Exécution non créée');
  await logEvent(tx, {
    acteur: par,
    action: `Exécution demandée : ${ROUTINES.find((r) => r.cle === cle)?.nom ?? cle}`,
  });
  return row;
}

export async function getExecution(tx: Tx, id: string): Promise<Execution> {
  const [row] = await tx
    .select()
    .from(executions)
    .where(and(eq(executions.instanceId, currentInstance), eq(executions.id, id)));
  if (!row) throw new RoutineInconnue('Exécution introuvable dans cette instance');
  return row;
}

export async function dernieresExecutions(tx: Tx) {
  const rows = await tx
    .select()
    .from(executions)
    .where(eq(executions.instanceId, currentInstance))
    .orderBy(desc(executions.createdAt))
    .limit(40);
  return CLES.map((cle) => ({ cle, derniere: rows.find((r) => r.routine === cle) ?? null }));
}

// Only a requested run starts: two runners never both start the same one.
export async function demarrerExecution(tx: Tx, id: string): Promise<Execution> {
  const current = await getExecution(tx, id);
  if (current.statut !== 'demandee') throw new DejaEnCours(`Exécution déjà ${current.statut}`);
  const [row] = await tx
    .update(executions)
    .set({ statut: 'en_cours', debut: new Date(), updatedAt: new Date() })
    .where(eq(executions.id, id))
    .returning();
  return row ?? current;
}

async function ouverte(tx: Tx, id: string): Promise<Execution> {
  const current = await getExecution(tx, id);
  if (current.statut !== 'en_cours' && current.statut !== 'demandee') {
    throw new RoutineInconnue(`Exécution déjà ${current.statut}`);
  }
  return current;
}

export async function noterEtape(
  tx: Tx,
  id: string,
  etape: string,
  statut: 'en_cours' | 'fait' | 'echec',
): Promise<Execution> {
  const current = await ouverte(tx, id);
  const etapes = [
    ...current.etapes.filter((e) => e.etape !== etape),
    { etape, statut, at: new Date().toISOString() },
  ];
  const [row] = await tx
    .update(executions)
    .set({ etapes, updatedAt: new Date() })
    .where(eq(executions.id, id))
    .returning();
  return row ?? current;
}

// Une remarque (un agenda non branché, par exemple) n'est pas un échec : la routine a échoué quand
// elle le dit, ou quand elle signale un problème sans avoir rien fait.
export async function terminerExecution(
  tx: Tx,
  id: string,
  rapport: Rapport,
  par: string,
  abouti: boolean = rapport.fait.length > 0 || rapport.echec.length === 0,
): Promise<Execution> {
  const current = await ouverte(tx, id);
  const statut = abouti ? 'terminee' : 'echouee';
  const [row] = await tx
    .update(executions)
    .set({ statut, rapport, fin: new Date(), updatedAt: new Date() })
    .where(eq(executions.id, id))
    .returning();
  await logEvent(tx, {
    acteur: par,
    action: `Routine Claude exécutée : ${ROUTINES.find((r) => r.cle === current.routine)?.nom ?? current.routine}${statut === 'echouee' ? ' (arrêtée)' : ''}`,
    niveau: 'L3',
    details: { execution: id },
  });
  return row ?? current;
}

// Marks an open run as failed with this reason (connection missing, runner crash…).
export async function echouerExecution(
  tx: Tx,
  id: string,
  message: string,
  par: string,
  cause?: CauseExecution,
) {
  const current = await getExecution(tx, id);
  if (current.statut !== 'en_cours' && current.statut !== 'demandee') return current;
  return terminerExecution(
    tx,
    id,
    {
      fait: current.etapes.filter((e) => e.statut === 'fait').map((e) => e.etape),
      attente: current.rapport?.attente ?? [],
      echec: [message],
      ...(cause ? { cause } : {}),
    },
    par,
    false,
  );
}

// Rien n'a été fait et la cause va passer (Claude déconnecté, réseau coupé) : la demande reprend sa
// place dans la file au lieu d'être perdue.
export async function remettreEnAttente(tx: Tx, id: string): Promise<Execution> {
  const current = await getExecution(tx, id);
  if (current.statut !== 'en_cours') return current;
  const { actif } = await getRoutine(tx, current.routine);
  const [row] = await tx
    .update(executions)
    .set(actif ? { statut: 'demandee', debut: null, etapes: [], updatedAt: new Date() } : retiree())
    .where(eq(executions.id, id))
    .returning();
  return row ?? current;
}

// Une routine à l'heure qui n'a rien à faire laisse une trace, sans lancer Claude.
export async function noterSansLancer(
  tx: Tx,
  cle: CleRoutine,
  par: string,
  { cause, texte }: { cause: 'rien' | 'connexion'; texte: string },
): Promise<void> {
  await tx.insert(executions).values({
    instanceId: currentInstance,
    routine: cle,
    demandePar: par,
    statut: 'terminee',
    // L'heure de la transaction, comme `createdAt` : la suite (nettoyage) compare les deux.
    fin: sql`now()`,
    rapport: { fait: [texte], attente: [], echec: [], cause },
  });
}

const FUSEAU = 'Europe/Paris';

// Une demande attend l'exécuteur : le Mac peut dormir, Claude être déconnecté. Elle est fermée le
// lendemain, quand celle du jour prend la suite ; la marge épargne une demande faite vers minuit.
const MARGE_VEILLE_MS = 3_600_000;
export const MOTIF_NON_LANCEE =
  'Pas lancée dans la journée : le Mac était éteint ou en veille, ou Claude déconnecté.';

// L'envoi SalesNav agit chez un tiers, aux horaires choisis : il ne part jamais longtemps après le clic.
export const DELAI_PRISE_SALESNAV_MS = 15 * 60_000;
export const MOTIF_NON_PRISE =
  "Abandonné : le Mac n'a pas pris la demande en 15 minutes. Rien n'a été envoyé, vous pouvez recommencer.";

export async function abandonnerNonPrises(tx: Tx, maintenant = new Date()): Promise<number> {
  const debutJour = zoned(jourDe(maintenant, FUSEAU), '00:00', FUSEAU);
  const attente = await tx
    .select({ id: executions.id, routine: executions.routine, createdAt: executions.createdAt })
    .from(executions)
    .where(and(eq(executions.instanceId, currentInstance), eq(executions.statut, 'demandee')));
  const perimees = attente.filter(({ routine, createdAt }) => {
    const age = maintenant.getTime() - createdAt.getTime();
    return routine === 'salesnav'
      ? age > DELAI_PRISE_SALESNAV_MS
      : createdAt < debutJour && age > MARGE_VEILLE_MS;
  });
  for (const { id, routine } of perimees)
    await echouerExecution(
      tx,
      id,
      routine === 'salesnav' ? MOTIF_NON_PRISE : MOTIF_NON_LANCEE,
      'planification',
      'mac',
    );
  return perimees.length;
}

// A run started but never closed (runner killed, computer off mid-run) would lock its routine. The
// runner stops a run after 50 minutes and its token lives one hour: past 70 minutes nothing can
// report any more, the server closes it.
export const DELAI_EXECUTION_MS = 70 * 60_000;
export const MOTIF_INTERROMPUE =
  "Interrompue avant la fin : le Mac s'est mis en veille ou l'exécuteur s'est arrêté.";

export async function abandonnerEnCoursPerimees(tx: Tx, maintenant = new Date()): Promise<number> {
  const perimees = await tx
    .select({ id: executions.id })
    .from(executions)
    .where(
      and(
        eq(executions.instanceId, currentInstance),
        eq(executions.statut, 'en_cours'),
        lt(executions.debut, new Date(maintenant.getTime() - DELAI_EXECUTION_MS)),
      ),
    );
  for (const { id } of perimees)
    await echouerExecution(tx, id, MOTIF_INTERROMPUE, 'planification', 'interrompue');
  return perimees.length;
}

// Le signe de vie part à côté des séries : une exécution prise à l'instant peut y manquer.
const MARGE_PRISE_MS = 2 * 60_000;

// L'exécuteur annonce ce qu'il a en main : le reste, « en cours » sans lui, ne finira jamais. Il n'y
// a qu'un exécuteur ; un second fermerait les exécutions du premier.
export async function fermerOrphelines(
  db: Database,
  enMain: string[],
  maintenant = new Date(),
): Promise<number> {
  let fermees = 0;
  for (const instance of await listInstances(db)) {
    fermees += await withInstance(db, instance.id, async (tx) => {
      const enCours = await tx
        .select({ id: executions.id })
        .from(executions)
        .where(
          and(
            eq(executions.instanceId, currentInstance),
            eq(executions.statut, 'en_cours'),
            lt(executions.debut, new Date(maintenant.getTime() - MARGE_PRISE_MS)),
          ),
        );
      const perdues = enCours.filter(({ id }) => !enMain.includes(id));
      for (const { id } of perdues)
        await echouerExecution(tx, id, MOTIF_INTERROMPUE, 'planification', 'interrompue');
      return perdues.length;
    });
  }
  return fermees;
}
