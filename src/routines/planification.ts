import { and, desc, eq, gte } from 'drizzle-orm';
import { zoned } from '../connecteurs/google/creneaux.js';
import type { Database, Tx } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { withInstance } from '../db/context.js';
import { abandonnerEchanges } from '../inbox/echanges.js';
import { compterATrier } from '../inbox/tri.js';
import { listInstances } from '../instances/service.js';
import { jourDe } from '../pilotage/realisees.js';
import { questionsEnAttente } from '../inbox/questions-partenaire.js';
import { concerne, JOURS_SEMAINE, paramsOf } from './params.js';
import { executions, type CleRoutine } from './schema.js';
import {
  abandonnerEnCoursPerimees,
  abandonnerNonPrises,
  DejaEnCours,
  demanderExecution,
  getRoutine,
  listerRoutines,
} from './service.js';

const FUSEAU = 'Europe/Paris';
const PLANIFIE = 'planification';

const hhmm = (heure: string) => {
  const [h, m] = heure.split('h');
  return `${(h ?? '0').padStart(2, '0')}:${(m || '00').padStart(2, '0')}`;
};
// 1 = Monday … 7 = Sunday, in Paris.
const jourSemaine = (jour: string) => {
  const d = new Date(`${jour}T12:00:00Z`).getUTCDay();
  return d === 0 ? 7 : d;
};

// Time of today's scheduled run (Paris), or null when the routine does not run today.
export function heurePrevue(
  cle: CleRoutine,
  params: Record<string, unknown>,
  jour: string,
): Date | null {
  const j = jourSemaine(jour);
  if (cle === 'inbox' || cle === 'quotidienne') {
    const p = paramsOf(cle, params);
    const ok = p.jours === 'Tous les jours' || (p.jours === 'Du lundi au jeudi' ? j <= 4 : j <= 5);
    return ok ? zoned(jour, hhmm(p.heure), FUSEAU) : null;
  }
  if (cle === 'hebdo') {
    const p = paramsOf('hebdo', params);
    return j === (p.jour === 'Lundi' ? 1 : 5) ? zoned(jour, hhmm(p.heure), FUSEAU) : null;
  }
  if (cle === 'nettoyage') {
    const p = paramsOf('nettoyage', params);
    return p.declenchement === 'Chaque jour à 18h00' ? zoned(jour, '18:00', FUSEAU) : null;
  }
  if (cle === 'marketing') {
    const p = paramsOf('marketing', params);
    return j === JOURS_SEMAINE.indexOf(p.jour) + 1 ? zoned(jour, hhmm(p.heure), FUSEAU) : null;
  }
  // « Sur événement » is triggered by events, not by the clock.
  return null;
}

// « Après chaque envoi de relances »: once today's daily run has ended, the cleanup follows once.
async function nettoyerApresRelance(tx: Tx, debutJour: Date): Promise<number> {
  const nettoyage = (await listerRoutines(tx)).find((r) => r.cle === 'nettoyage');
  if (
    !nettoyage?.actif ||
    paramsOf('nettoyage', nettoyage.params).declenchement !== 'Après chaque envoi de relances'
  ) {
    return 0;
  }
  const [relance] = await tx
    .select({ fin: executions.fin })
    .from(executions)
    .where(
      and(
        eq(executions.instanceId, currentInstance),
        eq(executions.routine, 'quotidienne'),
        eq(executions.statut, 'terminee'),
        gte(executions.fin, debutJour),
      ),
    )
    .orderBy(desc(executions.fin))
    .limit(1);
  if (!relance?.fin) return 0;
  const [suite] = await tx
    .select({ id: executions.id })
    .from(executions)
    .where(
      and(
        eq(executions.instanceId, currentInstance),
        eq(executions.routine, 'nettoyage'),
        gte(executions.createdAt, relance.fin),
      ),
    );
  if (suite) return 0;
  try {
    await demanderExecution(tx, 'nettoyage', PLANIFIE);
    return 1;
  } catch (error) {
    if (error instanceof DejaEnCours) return 0;
    throw error;
  }
}

// « Après chaque routine Inbox » : une fois le passage du jour terminé, le tri suit une fois, et
// seulement s'il reste des entrées qu'il n'a pas vues (un passage de Claude pour rien coûte).
async function trierApresInbox(tx: Tx, debutJour: Date): Promise<number> {
  const tri = (await listerRoutines(tx)).find((r) => r.cle === 'tri');
  if (!tri?.actif || paramsOf('tri', tri.params).declenchement !== 'Après chaque routine Inbox')
    return 0;
  const [inbox] = await tx
    .select({ fin: executions.fin })
    .from(executions)
    .where(
      and(
        eq(executions.instanceId, currentInstance),
        eq(executions.routine, 'inbox'),
        eq(executions.statut, 'terminee'),
        gte(executions.fin, debutJour),
      ),
    )
    .orderBy(desc(executions.fin))
    .limit(1);
  if (!inbox?.fin) return 0;
  const [suite] = await tx
    .select({ id: executions.id })
    .from(executions)
    .where(
      and(
        eq(executions.instanceId, currentInstance),
        eq(executions.routine, 'tri'),
        gte(executions.createdAt, inbox.fin),
      ),
    );
  if (suite || (await compterATrier(tx)) === 0) return 0;
  try {
    await demanderExecution(tx, 'tri', PLANIFIE);
    return 1;
  } catch (error) {
    if (error instanceof DejaEnCours) return 0;
    throw error;
  }
}

const RELANCE_APRES_ECHEC_MS = 3_600_000;

// Une question en attente appelle l'agent sans attendre une heure fixe : une fois par question
// nouvelle, et de nouveau une heure après un passage en échec (poste éteint, connexion expirée).
async function repondreAuxQuestions(tx: Tx, maintenant: Date): Promise<number> {
  const attente = await questionsEnAttente(tx);
  if (!attente.length) return 0;
  const [dernier] = await tx
    .select({ statut: executions.statut, createdAt: executions.createdAt })
    .from(executions)
    .where(and(eq(executions.instanceId, currentInstance), eq(executions.routine, 'question')))
    .orderBy(desc(executions.createdAt))
    .limit(1);
  const nouvelle = !dernier || attente.some((q) => q.recueLe > dernier.createdAt);
  const aReprendre =
    dernier?.statut === 'echouee' &&
    maintenant.getTime() - dernier.createdAt.getTime() >= RELANCE_APRES_ECHEC_MS;
  if (!nouvelle && !aReprendre) return 0;
  if (!(await getRoutine(tx, 'question')).actif) return 0;
  try {
    await demanderExecution(tx, 'question', PLANIFIE);
    return 1;
  } catch (error) {
    if (error instanceof DejaEnCours) return 0;
    throw error;
  }
}

// Creates the requests whose time has come. A run missed while the computer was off is caught up
// once, never more than one per routine and day.
export async function planifier(db: Database, maintenant = new Date()): Promise<number> {
  const jour = jourDe(maintenant, FUSEAU);
  const debutJour = zoned(jour, '00:00', FUSEAU);
  let creees = 0;
  for (const instance of await listInstances(db)) {
    await withInstance(db, instance.id, async (tx) => {
      await abandonnerNonPrises(tx, maintenant);
      await abandonnerEnCoursPerimees(tx, maintenant);
      await abandonnerEchanges(tx, maintenant);
    });
    // Demo instances only run on demand.
    if (instance.type === 'prospect') continue;
    creees += await withInstance(db, instance.id, async (tx) => {
      let n = 0;
      for (const r of await listerRoutines(tx)) {
        const prevue = heurePrevue(r.cle, r.params, jour);
        if (!r.actif || !concerne(r.cle, instance) || !prevue || maintenant < prevue) continue;
        const [deja] = await tx
          .select({ id: executions.id })
          .from(executions)
          .where(
            and(
              eq(executions.instanceId, currentInstance),
              eq(executions.routine, r.cle),
              eq(executions.demandePar, PLANIFIE),
              gte(executions.createdAt, debutJour),
            ),
          );
        if (deja) continue;
        try {
          await demanderExecution(tx, r.cle, PLANIFIE);
          n += 1;
        } catch (error) {
          if (!(error instanceof DejaEnCours)) throw error;
        }
      }
      n += await nettoyerApresRelance(tx, debutJour);
      n += await trierApresInbox(tx, debutJour);
      if (concerne('question', instance)) n += await repondreAuxQuestions(tx, maintenant);
      return n;
    });
  }
  return creees;
}

export function startPlanification(
  db: Database,
  { everyMs = 60_000, onError }: { everyMs?: number; onError: (err: unknown) => void },
): () => void {
  const timer = setInterval(() => {
    planifier(db).catch(onError);
  }, everyMs);
  return () => clearInterval(timer);
}
