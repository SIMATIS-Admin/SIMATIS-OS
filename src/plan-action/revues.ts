import { and, desc, eq, gt, sql } from 'drizzle-orm';
import type { Executor, Tx } from '../db.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { ajouterQuestion } from './conversation.js';
import { indicateursDuPlan } from './indicateurs.js';
import { planHistorique, planJalons, planRevues, plansAction, type PlanRevue } from './schema.js';
import { chargerPlan, PlanIntrouvable, PlanInvalide, verifier } from './service.js';
import { aujourdhuiParis, calculerSuivi } from './suivi.js';
import { jourFr, tracer } from './trace.js';

export class RevueIntrouvable extends Error {
  constructor() {
    super('Revue introuvable dans ce plan');
  }
}

const MAX_CHANGEMENTS = 30;
// Le compte rendu part dans la conversation, dont la question est plafonnée à 8 000 caractères.
const MAX_COMPTE_RENDU = 6000;

async function exigerPlan(tx: Tx, instance: Instance, planId: string) {
  const [plan] = await tx
    .select({ nature: plansAction.nature, statut: plansAction.statut })
    .from(plansAction)
    .where(and(eq(plansAction.id, planId), eq(plansAction.instanceId, instance.id)));
  if (!plan) throw new PlanIntrouvable();
  return plan;
}

async function lireRevue(tx: Tx, planId: string, revueId: string): Promise<PlanRevue> {
  const [revue] = await tx
    .select()
    .from(planRevues)
    .where(and(eq(planRevues.id, revueId), eq(planRevues.planId, planId)));
  if (!revue) throw new RevueIntrouvable();
  return revue;
}

// Les revues du plan, la plus récente d'abord.
export async function listerRevues(
  db: Executor,
  instance: Instance,
  planId: string,
): Promise<PlanRevue[]> {
  verifier(instance);
  return withInstance(db, instance.id, async (tx) => {
    await exigerPlan(tx, instance, planId);
    return tx
      .select()
      .from(planRevues)
      .where(eq(planRevues.planId, planId))
      .orderBy(desc(planRevues.date), desc(planRevues.createdAt));
  });
}

// Prépare une revue : l'état du plan tel qu'il est maintenant (retards, jalons) et ce qui a changé
// depuis la revue précédente, lu dans l'historique, et la valeur de chaque indicateur. « Propositions
// en attente » s'y ajoutera avec le lot 6.
export async function preparerRevue(
  db: Executor,
  instance: Instance,
  planId: string,
  entree: { jalonId?: string | null | undefined; date?: string | null | undefined },
): Promise<PlanRevue> {
  verifier(instance);
  return withInstance(db, instance.id, async (tx) => {
    const plan = await exigerPlan(tx, instance, planId);
    if (plan.nature === 'commercial')
      throw new PlanInvalide('Un plan commercial n’a pas de revue.');
    if (plan.statut === 'clos') throw new PlanInvalide('Le plan est clos : plus de revue.');
    if (plan.statut === 'brouillon')
      throw new PlanInvalide('Validez le plan avant de préparer une revue.');

    let jalon: { id: string; date: string } | undefined;
    if (entree.jalonId) {
      [jalon] = await tx
        .select({ id: planJalons.id, date: planJalons.date })
        .from(planJalons)
        .where(and(eq(planJalons.id, entree.jalonId), eq(planJalons.planId, planId)));
      if (!jalon) throw new PlanInvalide('Jalon introuvable dans ce plan.');
    }
    // La comparaison se fait en base : relue en JavaScript, la date de la revue précédente perdrait
    // ses microsecondes et un changement tout juste antérieur serait recompté.
    const depuisLaPrecedente = sql`coalesce((select max(${planRevues.createdAt}) from ${planRevues} where ${planRevues.planId} = ${planId}), '-infinity'::timestamptz)`;
    const changements = await tx
      .select({ resume: planHistorique.resume })
      .from(planHistorique)
      .where(
        and(eq(planHistorique.planId, planId), gt(planHistorique.createdAt, depuisLaPrecedente)),
      )
      .orderBy(desc(planHistorique.createdAt), desc(planHistorique.id))
      .limit(MAX_CHANGEMENTS);
    const suivi = calculerSuivi(await chargerPlan(tx, instance.id, planId), aujourdhuiParis());
    const indicateurs = (await indicateursDuPlan(tx, planId, aujourdhuiParis())).map((i) => ({
      libelle: i.libelle,
      unite: i.unite,
      valeur: i.derniere?.valeur ?? null,
      cible: i.cible,
      tendance: i.tendance,
      favorable: i.favorable,
      progression: i.progression,
    }));

    const [revue] = await tx
      .insert(planRevues)
      .values({
        instanceId: instance.id,
        planId,
        jalonId: jalon?.id ?? null,
        date: entree.date ?? jalon?.date ?? aujourdhuiParis(),
        preparation: { suivi, changements: changements.map((c) => c.resume), indicateurs },
      })
      .returning();
    return revue!;
  });
}

// Le compte rendu s'écrit tant que la revue n'est pas tenue. La tenir coche son jalon (atteint ce
// jour-là) et l'inscrit à l'historique.
export async function modifierRevue(
  db: Executor,
  instance: Instance,
  planId: string,
  revueId: string,
  patch: { compteRendu?: string | null | undefined; statut?: 'tenue' | undefined },
): Promise<PlanRevue> {
  verifier(instance);
  return withInstance(db, instance.id, async (tx) => {
    await exigerPlan(tx, instance, planId);
    const revue = await lireRevue(tx, planId, revueId);
    if (patch.compteRendu !== undefined && revue.statut === 'tenue')
      throw new PlanInvalide('Cette revue est tenue : son compte rendu ne change plus.');
    const valeurs: Partial<PlanRevue> = { updatedAt: new Date() };
    if (patch.compteRendu !== undefined)
      valeurs.compteRendu = patch.compteRendu?.trim().slice(0, MAX_COMPTE_RENDU) || null;
    const tient = patch.statut === 'tenue' && revue.statut !== 'tenue';
    if (tient) {
      valeurs.statut = 'tenue';
      valeurs.tenueLe = aujourdhuiParis();
    }
    const [ligne] = await tx
      .update(planRevues)
      .set(valeurs)
      .where(eq(planRevues.id, revueId))
      .returning();
    if (tient) {
      if (revue.jalonId)
        await tx
          .update(planJalons)
          .set({ atteintLe: valeurs.tenueLe!, updatedAt: new Date() })
          .where(eq(planJalons.id, revue.jalonId));
      await tracer(tx, planId, () => `Revue du ${jourFr(revue.date)} tenue`);
    }
    return ligne!;
  });
}

export async function supprimerRevue(
  db: Executor,
  instance: Instance,
  planId: string,
  revueId: string,
): Promise<void> {
  verifier(instance);
  await withInstance(db, instance.id, async (tx) => {
    await exigerPlan(tx, instance, planId);
    const revue = await lireRevue(tx, planId, revueId);
    if (revue.statut === 'tenue') throw new PlanInvalide('Une revue tenue ne se supprime pas.');
    await tx.delete(planRevues).where(eq(planRevues.id, revueId));
  });
}

// Les décisions de la revue : le compte rendu part dans la conversation de modification, Claude
// propose les changements, Marc relit et applique (la demande reste la raison dans l'historique).
export async function demanderDecisions(
  db: Executor,
  instance: Instance,
  planId: string,
  revueId: string,
) {
  verifier(instance);
  return withInstance(db, instance.id, async (tx) => {
    await exigerPlan(tx, instance, planId);
    const revue = await lireRevue(tx, planId, revueId);
    if (!revue.compteRendu) throw new PlanInvalide('Écrivez d’abord le compte rendu de la revue.');
    return ajouterQuestion(
      tx,
      instance,
      planId,
      `Compte rendu de la revue du ${jourFr(revue.date)} : ${revue.compteRendu}\n\nPropose les changements du plan qui découlent des décisions de cette revue.`,
    );
  });
}
