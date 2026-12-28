import { and, count, desc, eq, inArray, ne, sql } from 'drizzle-orm';
import type { ConnexionDeps } from '../connexions/service.js';
import { contacts, entreprises, taches } from '../crm/schema.js';
import { CrmIndisponible } from '../crm/service.js';
import { TacheInvalide } from '../crm/taches.js';
import type { Executor, Tx } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { perimetre } from '../instances/service.js';
import { logEvent } from '../journal/service.js';
import { executions } from '../routines/schema.js';
import { DejaEnCours, demanderExecution } from '../routines/service.js';
import {
  DECISIONS_TRI,
  PRIORITE_MAX,
  PRIORITE_MIN,
  sujets,
  type DecisionTri,
  type OrigineSujet,
  type Sujet,
  type TriPropose as Propose,
  type TriSujet,
  type TypeSujet,
} from './schema.js';
import { SujetRefuse, transformerEnTache } from './service.js';

// Entries one run of the sorting routine reads, and entries one click acknowledges.
export const TRI_MAX = 200;
const RESUME_MAX = 1500;

export const propose = (t: TriSujet | null): Propose | null => (t?.etat === 'propose' ? t : null);

// What the sort has to look at: open entries it never saw, and those that changed since its
// proposal. An entry the pilot decided on himself (`ecarte`) never comes back.
const aTrier = and(
  eq(sujets.instanceId, currentInstance),
  eq(sujets.statut, 'a_traiter'),
  ne(sujets.type, 'a_valider'),
  sql`(${sujets.tri} is null or (${sujets.tri}->>'etat' = 'propose' and ${sujets.updatedAt} > (${sujets.tri}->>'proposeLe')::timestamptz))`,
);

export async function compterATrier(tx: Tx): Promise<number> {
  const [row] = await tx.select({ n: count() }).from(sujets).where(aTrier);
  return row?.n ?? 0;
}

const normaliser = (titre: string) =>
  titre
    .toLowerCase()
    .replace(/^(\s*(re|tr|fwd?|fw)\s*:\s*)+/i, '')
    .replace(/\s+/g, ' ')
    .trim();

export type EntreeATrier = {
  id: string;
  type: TypeSujet;
  titre: string;
  resume: string | null;
  origine: OrigineSujet;
  echeance: string | null;
  priorite: number;
  recueLe: string;
  contact: string | null;
  entreprise: string | null;
  reponsePrete: boolean;
  // Entrée ouverte plus ancienne du même contact, au même objet : un doublon probable, à confirmer.
  doublonProbableDe: string | null;
};

export async function entreesATrier(tx: Tx): Promise<EntreeATrier[]> {
  const ouvertes = await tx
    .select({
      id: sujets.id,
      titre: sujets.titre,
      contactId: sujets.contactId,
      createdAt: sujets.createdAt,
    })
    .from(sujets)
    .where(and(eq(sujets.instanceId, currentInstance), eq(sujets.statut, 'a_traiter')))
    .orderBy(sujets.createdAt);
  const premiers = new Map<string, string>();
  const doublons = new Map<string, string>();
  for (const s of ouvertes) {
    const titre = normaliser(s.titre);
    if (!s.contactId || !titre) continue;
    const cle = `${s.contactId}|${titre}`;
    const premier = premiers.get(cle);
    if (premier) doublons.set(s.id, premier);
    else premiers.set(cle, s.id);
  }
  const rows = await tx
    .select({ sujet: sujets, contactNom: contacts.nom, entrepriseNom: entreprises.nom })
    .from(sujets)
    .leftJoin(
      contacts,
      and(eq(contacts.id, sujets.contactId), eq(contacts.instanceId, currentInstance)),
    )
    .leftJoin(
      entreprises,
      and(eq(entreprises.id, sujets.entrepriseId), eq(entreprises.instanceId, currentInstance)),
    )
    .where(aTrier)
    .orderBy(desc(sujets.createdAt))
    .limit(TRI_MAX);
  return rows.map(({ sujet: s, contactNom, entrepriseNom }) => ({
    id: s.id,
    type: s.type,
    titre: s.titre,
    resume: s.resume ? s.resume.slice(0, RESUME_MAX) : null,
    origine: s.origine,
    echeance: s.echeance?.toISOString() ?? null,
    priorite: s.priorite,
    recueLe: (s.recuLe ?? s.createdAt).toISOString(),
    contact: contactNom,
    entreprise: entrepriseNom,
    reponsePrete: s.reponsePreparee !== null,
    doublonProbableDe: doublons.get(s.id) ?? null,
  }));
}

export type PropositionTri = {
  id: string;
  decision: DecisionTri;
  raison: string;
  echeance?: string | undefined;
  priorite?: number | undefined;
  doublonDe?: string | undefined;
};
export type ResultatProposition = {
  enregistrees: number;
  ignorees: { id: string; raison: string }[];
};

// Stores the proposals on the entries. Nothing is applied but the priority of what stays to handle:
// closing an entry or creating a task waits for the pilot.
export async function proposerTri(
  tx: Tx,
  propositions: PropositionTri[],
  acteur: string,
  maintenant = new Date(),
): Promise<ResultatProposition> {
  const ids = [...new Set(propositions.map((p) => p.id))];
  const lignes = ids.length
    ? await tx
        .select()
        .from(sujets)
        .where(and(eq(sujets.instanceId, currentInstance), inArray(sujets.id, ids)))
        .for('update')
    : [];
  const cibles = [...new Set(propositions.flatMap((p) => (p.doublonDe ? [p.doublonDe] : [])))];
  const ouvertes = new Set(
    cibles.length
      ? (
          await tx
            .select({ id: sujets.id })
            .from(sujets)
            .where(
              and(
                eq(sujets.instanceId, currentInstance),
                eq(sujets.statut, 'a_traiter'),
                inArray(sujets.id, cibles),
              ),
            )
        ).map((s) => s.id)
      : [],
  );
  const resultat: ResultatProposition = { enregistrees: 0, ignorees: [] };
  const vus = new Set<string>();
  for (const p of propositions) {
    if (vus.has(p.id)) continue;
    vus.add(p.id);
    const s = lignes.find((l) => l.id === p.id);
    const raison = !s
      ? 'Entrée introuvable dans cet espace.'
      : s.type === 'a_valider'
        ? 'Proposition à valider : elle se décide sur son écran.'
        : s.statut !== 'a_traiter'
          ? 'Entrée déjà traitée.'
          : s.tri?.etat === 'ecarte'
            ? 'Le pilote a déjà décidé pour cette entrée.'
            : p.decision === 'doublon' &&
                (!p.doublonDe || p.doublonDe === p.id || !ouvertes.has(p.doublonDe))
              ? "Doublon : l'entrée doublée doit être une autre entrée ouverte de cet espace."
              : null;
    if (raison) {
      resultat.ignorees.push({ id: p.id, raison });
      continue;
    }
    const tri: TriSujet = {
      etat: 'propose',
      decision: p.decision,
      raison: p.raison,
      proposeLe: maintenant.toISOString(),
      doublonDe: p.decision === 'doublon' ? (p.doublonDe ?? null) : null,
      echeance: p.decision === 'tache' ? (p.echeance ?? null) : null,
    };
    const reste = p.decision === 'repondre' || p.decision === 'a_voir';
    const priorite =
      reste && p.priorite !== undefined
        ? Math.min(PRIORITE_MAX, Math.max(PRIORITE_MIN, p.priorite))
        : undefined;
    // `updatedAt` ne bouge pas : il sert à repérer une entrée modifiée depuis la proposition.
    await tx
      .update(sujets)
      .set({ tri, ...(priorite !== undefined ? { priorite } : {}) })
      .where(eq(sujets.id, p.id));
    resultat.enregistrees += 1;
  }
  if (resultat.enregistrees)
    await logEvent(tx, {
      acteur,
      action: `Tri de l'Inbox : ${resultat.enregistrees} proposition(s) à acquitter`,
    });
  return resultat;
}

export type LigneTri = {
  id: string;
  decision: DecisionTri;
  titre: string;
  raison: string;
  // Échéance proposée pour la tâche.
  echeance: string | null;
  doublonDe: { id: string; titre: string } | null;
  qui: string | null;
  reponsePrete: boolean;
  instance: { slug: string; nom: string; couleur: string | null };
};
export type TriEnAttente = {
  proposeLe: string | null;
  total: number;
  // Entrées ouvertes que le tri n'a pas encore vues.
  aTrier: number;
  enCours: boolean;
  paquets: { decision: DecisionTri; lignes: LigneTri[] }[];
};

async function enAttente(tx: Tx, i: Instance) {
  const rows = await tx
    .select({ sujet: sujets, contactNom: contacts.nom, entrepriseNom: entreprises.nom })
    .from(sujets)
    .leftJoin(
      contacts,
      and(eq(contacts.id, sujets.contactId), eq(contacts.instanceId, currentInstance)),
    )
    .leftJoin(
      entreprises,
      and(eq(entreprises.id, sujets.entrepriseId), eq(entreprises.instanceId, currentInstance)),
    )
    .where(
      and(
        eq(sujets.instanceId, currentInstance),
        eq(sujets.statut, 'a_traiter'),
        sql`${sujets.tri}->>'etat' = 'propose'`,
      ),
    )
    .orderBy(desc(sujets.createdAt));
  const doubles = rows.flatMap((r) => {
    const cible = propose(r.sujet.tri)?.doublonDe;
    return cible ? [cible] : [];
  });
  const titres = doubles.length
    ? await tx
        .select({ id: sujets.id, titre: sujets.titre })
        .from(sujets)
        .where(and(eq(sujets.instanceId, currentInstance), inArray(sujets.id, doubles)))
    : [];
  const [ouverte] = await tx
    .select({ id: executions.id })
    .from(executions)
    .where(
      and(
        eq(executions.instanceId, currentInstance),
        eq(executions.routine, 'tri'),
        inArray(executions.statut, ['demandee', 'en_cours']),
      ),
    )
    .limit(1);
  const lignes = rows.flatMap(({ sujet: s, contactNom, entrepriseNom }): LigneTri[] => {
    const t = propose(s.tri);
    if (!t) return [];
    return [
      {
        id: s.id,
        decision: t.decision,
        titre: s.titre,
        raison: t.raison,
        echeance: t.echeance,
        doublonDe: titres.find((x) => x.id === t.doublonDe) ?? null,
        qui: contactNom ?? entrepriseNom ?? null,
        reponsePrete: s.reponsePreparee !== null,
        instance: { slug: i.slug, nom: i.nom, couleur: i.config.couleur ?? null },
      },
    ];
  });
  const dates = rows.flatMap((r) => propose(r.sujet.tri)?.proposeLe ?? []);
  return {
    lignes,
    proposeLe: dates.sort().at(-1) ?? null,
    aTrier: await compterATrier(tx),
    enCours: ouverte !== undefined,
  };
}

// The packets waiting for the pilot. Mon activité gathers those of its mandates.
export async function triEnAttente(db: Executor, instance: Instance): Promise<TriEnAttente> {
  const parEspace = await Promise.all(
    (await perimetre(db, instance)).map((i) => withInstance(db, i.id, (tx) => enAttente(tx, i))),
  );
  const lignes = parEspace.flatMap((e) => e.lignes);
  return {
    proposeLe:
      parEspace
        .flatMap((e) => e.proposeLe ?? [])
        .sort()
        .at(-1) ?? null,
    total: lignes.length,
    aTrier: parEspace.reduce((n, e) => n + e.aTrier, 0),
    enCours: parEspace.some((e) => e.enCours),
    paquets: DECISIONS_TRI.map((decision) => ({
      decision,
      lignes: lignes.filter((l) => l.decision === decision),
    })).filter((p) => p.lignes.length > 0),
  };
}

export type ResultatTri = { faits: string[]; refuses: { id: string; raison: string }[] };

// Runs `fn` in each instance of the scope on the entries it holds; what no instance holds is refused.
export async function parEspace(
  db: Executor,
  instance: Instance,
  ids: string[],
  fn: (tx: Tx, i: Instance, lignes: Sujet[], r: ResultatTri) => Promise<void>,
): Promise<ResultatTri> {
  const restants = new Set(ids);
  const resultat: ResultatTri = { faits: [], refuses: [] };
  for (const i of await perimetre(db, instance)) {
    if (restants.size === 0) break;
    await withInstance(db, i.id, async (tx) => {
      const lignes = await tx
        .select()
        .from(sujets)
        .where(and(eq(sujets.instanceId, currentInstance), inArray(sujets.id, [...restants])))
        .for('update');
      for (const s of lignes) restants.delete(s.id);
      if (lignes.length) await fn(tx, i, lignes, resultat);
    });
  }
  for (const id of restants) resultat.refuses.push({ id, raison: 'Entrée introuvable.' });
  return resultat;
}

export const acquitte = (t: Propose): TriSujet => ({ ...t, etat: 'acquitte' });

// Crée la tâche, puis marque l'entrée. Rend la raison d'un refus, ou null.
export async function enTache(
  db: Executor,
  i: Instance,
  s: Sujet,
  tache: { titre: string; echeance: string | null },
  deps: ConnexionDeps,
  marque: Partial<Pick<Sujet, 'tri' | 'lot'>>,
): Promise<string | null> {
  try {
    const liens = { contactId: s.contactId, entrepriseId: s.entrepriseId };
    const r = await transformerEnTache(db, i, s.id, { ...tache, ...liens }, deps);
    if (!r) return 'Entrée introuvable.';
    if ('simulation' in r) return r.message;
    await withInstance(db, i.id, (tx) =>
      tx
        .update(sujets)
        .set(marque)
        .where(and(eq(sujets.instanceId, currentInstance), eq(sujets.id, s.id))),
    );
    return null;
  } catch (error) {
    if (
      error instanceof SujetRefuse ||
      error instanceof CrmIndisponible ||
      error instanceof TacheInvalide
    )
      return error.message;
    throw error;
  }
}

// Applies the proposal of each entry: filed away, or turned into a task. Entries the sort leaves to
// the pilot (`repondre`, `a_voir`) have nothing to acknowledge.
export async function acquitterTri(
  db: Executor,
  instance: Instance,
  ids: string[],
  deps: ConnexionDeps,
): Promise<ResultatTri> {
  const aCreer: { i: Instance; s: Sujet; t: Propose }[] = [];
  const resultat = await parEspace(db, instance, ids, async (tx, i, lignes, r) => {
    const classes: Sujet[] = [];
    for (const s of lignes) {
      const t = propose(s.tri);
      if (s.statut !== 'a_traiter') r.refuses.push({ id: s.id, raison: 'Entrée déjà traitée.' });
      else if (!t) r.refuses.push({ id: s.id, raison: 'Aucune proposition de tri à acquitter.' });
      else if (t.decision === 'tache') aCreer.push({ i, s, t });
      else if (t.decision === 'classer' || t.decision === 'doublon') classes.push(s);
      else r.refuses.push({ id: s.id, raison: 'Rien à acquitter : cette entrée vous revient.' });
    }
    const now = new Date();
    for (const s of classes) {
      const t = propose(s.tri);
      if (!t) continue;
      await tx
        .update(sujets)
        .set({
          statut: 'sans_suite',
          traiteAt: now,
          traitePar: 'pilote',
          updatedAt: now,
          tri: acquitte(t),
        })
        .where(eq(sujets.id, s.id));
      r.faits.push(s.id);
    }
    if (classes.length)
      await logEvent(tx, {
        acteur: 'pilote',
        action: `Tri acquitté : ${classes.length} entrée(s) classées sans suite`,
        details: { sujets: classes.map((s) => s.id) },
      });
  });
  // Each task in its own transaction: one refused by the CRM does not undo the others.
  for (const { i, s, t } of aCreer) {
    const raison = await enTache(db, i, s, { titre: s.titre, echeance: t.echeance }, deps, {
      tri: acquitte(t),
    });
    if (raison) resultat.refuses.push({ id: s.id, raison });
    else resultat.faits.push(s.id);
  }
  return resultat;
}

// The pilot takes entries out of the sort: they stay to handle, and are never proposed again.
export function ecarterTri(db: Executor, instance: Instance, ids: string[]): Promise<ResultatTri> {
  return parEspace(db, instance, ids, async (tx, _i, lignes, r) => {
    const ouverts = lignes.filter((s) => s.statut === 'a_traiter').map((s) => s.id);
    for (const s of lignes)
      if (s.statut !== 'a_traiter') r.refuses.push({ id: s.id, raison: 'Entrée déjà traitée.' });
    if (!ouverts.length) return;
    await tx
      .update(sujets)
      .set({ tri: { etat: 'ecarte', le: new Date().toISOString() } })
      .where(inArray(sujets.id, ouverts));
    r.faits.push(...ouverts);
  });
}

// A task nobody touched since the acknowledgement created it, and that lives in the OS only.
const TOUCHEE_MS = 2000;

// Retire la tâche si elle est encore telle que créée. Vrai quand elle reste.
export async function tacheGardee(tx: Tx, id: string): Promise<boolean> {
  const [tache] = await tx
    .select()
    .from(taches)
    .where(and(eq(taches.instanceId, currentInstance), eq(taches.id, id)));
  if (!tache) return false;
  const intacte =
    tache.source === 'natif' &&
    !tache.faitAt &&
    tache.updatedAt.getTime() - tache.createdAt.getTime() < TOUCHEE_MS;
  if (intacte) await tx.delete(taches).where(eq(taches.id, id));
  return !intacte;
}

export type ResultatAnnulation = ResultatTri & { tachesGardees: number };

// Undoes an acknowledgement: the entries come back to handle with their proposal. The task goes
// away only when it is still as created, in the OS; a task written to the CRM stays there.
export async function annulerTri(
  db: Executor,
  instance: Instance,
  ids: string[],
): Promise<ResultatAnnulation> {
  let tachesGardees = 0;
  const resultat = await parEspace(db, instance, ids, async (tx, _i, lignes, r) => {
    const revenues: string[] = [];
    const now = new Date();
    for (const s of lignes) {
      const t = s.tri;
      if (t?.etat !== 'acquitte' || (s.statut !== 'sans_suite' && s.statut !== 'tache')) {
        r.refuses.push({ id: s.id, raison: 'Rien à annuler pour cette entrée.' });
        continue;
      }
      await tx
        .update(sujets)
        .set({
          statut: 'a_traiter',
          tacheId: null,
          traiteAt: null,
          traitePar: null,
          reporteAt: null,
          // Même instant des deux côtés : l'entrée garde sa proposition sans passer pour modifiée
          // depuis, donc le tri ne la relit pas.
          updatedAt: now,
          tri: { ...t, etat: 'propose', proposeLe: now.toISOString() },
        })
        .where(eq(sujets.id, s.id));
      if (s.tacheId) {
        if (await tacheGardee(tx, s.tacheId)) tachesGardees += 1;
      }
      revenues.push(s.id);
    }
    r.faits.push(...revenues);
    if (revenues.length)
      await logEvent(tx, {
        acteur: 'pilote',
        action: `Tri : acquittement annulé pour ${revenues.length} entrée(s)`,
        details: { sujets: revenues },
      });
  });
  return { ...resultat, tachesGardees };
}

export type LancementTri = { lances: number; refus: string | null };

// « Trier maintenant » : asks for a run in each instance of the scope that has something to sort.
export async function lancerTri(db: Executor, instance: Instance): Promise<LancementTri> {
  let lances = 0;
  let refus: string | null = null;
  for (const i of await perimetre(db, instance)) {
    await withInstance(db, i.id, async (tx) => {
      if ((await compterATrier(tx)) === 0) return;
      try {
        // Savepoint : un refus ne doit pas défaire le reste de la transaction.
        await tx.transaction((sp) => demanderExecution(sp, 'tri', 'pilote'));
        lances += 1;
      } catch (error) {
        if (!(error instanceof DejaEnCours)) throw error;
        refus = error.message;
      }
    });
  }
  return { lances, refus };
}
