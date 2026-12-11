import { and, asc, eq } from 'drizzle-orm';
import { taches } from '../crm/schema.js';
import type { Executor, Tx } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { logEvent } from '../journal/service.js';
import { estFige, MESSAGE_FIGE } from './cycle.js';
import { decrireModification, nomElement, tracer } from './trace.js';
import { planActions, plansAction } from './schema.js';
import { PlanInvalide, toucherPlan, verifier } from './service.js';

// Le lien entre une tâche de Marc et une action du plan. Décision de Marc : seul le découpage du
// cockpit crée des tâches pour lui ; le module du plan ne fait que les relier et faire avancer
// l'action quand elles sont cochées.

export type TacheDeAction = {
  id: string;
  titre: string;
  echeance: string | null;
  dureeMinutes: number | null;
  fait: boolean;
};

const vue = (r: {
  id: string;
  titre: string;
  echeance: Date | null;
  dureeMinutes: number | null;
  faitAt: Date | null;
}): TacheDeAction => ({
  id: r.id,
  titre: r.titre,
  echeance: r.echeance?.toISOString() ?? null,
  dureeMinutes: r.dureeMinutes,
  fait: r.faitAt !== null,
});

// L'action doit être de cet espace ; le plan commercial envoyé est figé, on n'y rattache rien.
async function exigerAction(tx: Tx, actionId: string) {
  const [ligne] = await tx
    .select({ planId: plansAction.id, nature: plansAction.nature, statut: plansAction.statut })
    .from(planActions)
    .innerJoin(plansAction, eq(plansAction.id, planActions.planId))
    .where(and(eq(planActions.instanceId, currentInstance), eq(planActions.id, actionId)));
  if (!ligne) throw new PlanInvalide("Cette action n'existe pas dans cet espace");
  if (estFige(ligne)) throw new PlanInvalide(MESSAGE_FIGE);
  return ligne;
}

// Recalcule l'avancement d'une action d'après ses tâches liées. Ne lève jamais d'erreur : cocher une
// tâche ne doit pas échouer parce que son plan est figé ou que l'action a disparu.
//   - toutes faites : « faite », 100 % (sauf abandonnée, qu'on ne touche pas) ;
//   - quelques-unes : pourcentage de tâches faites ; « à venir » ou « faite » passent à « en cours »,
//     « bloquée » reste bloquée ;
//   - aucune tâche liée : l'action reste telle qu'elle est (saisie à la main).
export async function avancerAction(tx: Tx, actionId: string): Promise<void> {
  const [action] = await tx
    .select({
      ref: planActions.ref,
      titre: planActions.titre,
      statut: planActions.statut,
      avancement: planActions.avancement,
      planId: planActions.planId,
      nature: plansAction.nature,
      statutPlan: plansAction.statut,
    })
    .from(planActions)
    .innerJoin(plansAction, eq(plansAction.id, planActions.planId))
    .where(and(eq(planActions.instanceId, currentInstance), eq(planActions.id, actionId)));
  if (!action) return;
  if (estFige({ nature: action.nature, statut: action.statutPlan })) return;
  if (action.statut === 'abandonnee') return;
  const liees = await tx
    .select({ faitAt: taches.faitAt })
    .from(taches)
    .where(and(eq(taches.instanceId, currentInstance), eq(taches.planActionId, actionId)));
  if (liees.length === 0) return;
  const faites = liees.filter((l) => l.faitAt !== null).length;
  const avancement = Math.round((faites / liees.length) * 100);
  const statut =
    faites === liees.length
      ? 'faite'
      : action.statut === 'bloquee'
        ? 'bloquee'
        : faites > 0 || action.statut === 'faite'
          ? 'en_cours'
          : action.statut;
  await tx
    .update(planActions)
    .set({ statut, avancement })
    .where(and(eq(planActions.instanceId, currentInstance), eq(planActions.id, actionId)));
  await toucherPlan(tx, action.planId);
  // Seule la progression d'une action est tracée (et seulement si le plan est validé ou actif).
  if (statut !== action.statut || avancement !== action.avancement)
    await tracer(
      tx,
      action.planId,
      async () =>
        decrireModification(
          'actions',
          await nomElement(tx, 'actions', action),
          { statut: action.statut, avancement: action.avancement },
          { statut, avancement },
        ),
      { raison: 'Tâches cochées ou décochées' },
    );
}

// Appelé par tout endroit qui coche ou décoche une tâche.
export async function avancerActionDeTache(
  tx: Tx,
  tache: { planActionId: string | null },
): Promise<void> {
  if (tache.planActionId) await avancerAction(tx, tache.planActionId);
}

export async function creerTacheLiee(
  db: Executor,
  instance: Instance,
  actionId: string,
  input: {
    titre: string;
    notes?: string | null;
    echeance?: string | null;
    dureeMinutes?: number | null;
  },
): Promise<TacheDeAction> {
  verifier(instance);
  const titre = input.titre.trim();
  if (!titre) throw new PlanInvalide('Une tâche a besoin d’un titre');
  return withInstance(db, instance.id, async (tx) => {
    await exigerAction(tx, actionId);
    const [ligne] = await tx
      .insert(taches)
      .values({
        instanceId: currentInstance,
        titre,
        canal: 'tache',
        type: 'tache',
        notes: input.notes ?? null,
        echeance: input.echeance ? new Date(input.echeance) : null,
        dureeMinutes: input.dureeMinutes ?? null,
        interne: true,
        planActionId: actionId,
      })
      .returning();
    if (!ligne) throw new Error('Tâche non créée');
    await logEvent(tx, { acteur: 'pilote', action: `Tâche créée : ${titre}`, niveau: 'L2' });
    // Une tâche en plus fait baisser le pourcentage d'une action qui était terminée.
    await avancerAction(tx, actionId);
    return vue(ligne);
  });
}

// Relie une tâche qui existe déjà (elle garde son caractère interne ou non).
export async function lierTache(
  db: Executor,
  instance: Instance,
  tacheId: string,
  actionId: string,
): Promise<void> {
  verifier(instance);
  await withInstance(db, instance.id, async (tx) => {
    await exigerAction(tx, actionId);
    const [tache] = await tx
      .select({ id: taches.id, planActionId: taches.planActionId })
      .from(taches)
      .where(and(eq(taches.instanceId, currentInstance), eq(taches.id, tacheId)));
    if (!tache) throw new PlanInvalide("Cette tâche n'existe pas dans cet espace");
    await tx
      .update(taches)
      .set({ planActionId: actionId, updatedAt: new Date() })
      .where(and(eq(taches.instanceId, currentInstance), eq(taches.id, tacheId)));
    await avancerAction(tx, actionId);
    if (tache.planActionId && tache.planActionId !== actionId)
      await avancerAction(tx, tache.planActionId);
  });
}

export async function delierTache(
  db: Executor,
  instance: Instance,
  tacheId: string,
): Promise<void> {
  verifier(instance);
  await withInstance(db, instance.id, async (tx) => {
    const [tache] = await tx
      .select({ planActionId: taches.planActionId })
      .from(taches)
      .where(and(eq(taches.instanceId, currentInstance), eq(taches.id, tacheId)));
    if (!tache) throw new PlanInvalide("Cette tâche n'existe pas dans cet espace");
    await tx
      .update(taches)
      .set({ planActionId: null, updatedAt: new Date() })
      .where(and(eq(taches.instanceId, currentInstance), eq(taches.id, tacheId)));
    await avancerActionDeTache(tx, tache);
  });
}

export async function tachesDeAction(
  db: Executor,
  instance: Instance,
  actionId: string,
): Promise<TacheDeAction[]> {
  verifier(instance);
  return withInstance(db, instance.id, async (tx) =>
    (
      await tx
        .select()
        .from(taches)
        .where(and(eq(taches.instanceId, currentInstance), eq(taches.planActionId, actionId)))
        .orderBy(asc(taches.echeance), asc(taches.createdAt))
    ).map(vue),
  );
}

// Les tâches liées à toutes les actions d'un plan, regroupées par action : une seule requête pour
// l'écran du plan. Une action sans tâche n'apparaît pas.
export async function tachesDuPlan(
  db: Executor,
  instance: Instance,
  planId: string,
): Promise<Record<string, TacheDeAction[]>> {
  verifier(instance);
  return withInstance(db, instance.id, async (tx) => {
    const lignes = await tx
      .select({ tache: taches, actionId: planActions.id })
      .from(taches)
      .innerJoin(planActions, eq(planActions.id, taches.planActionId))
      .where(and(eq(taches.instanceId, currentInstance), eq(planActions.planId, planId)))
      .orderBy(asc(taches.echeance), asc(taches.createdAt));
    const parAction: Record<string, TacheDeAction[]> = {};
    for (const { tache, actionId } of lignes) (parAction[actionId] ??= []).push(vue(tache));
    return parAction;
  });
}
