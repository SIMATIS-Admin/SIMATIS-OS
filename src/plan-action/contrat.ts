import { and, asc, eq } from 'drizzle-orm';
import { z } from 'zod';
import type { Executor, Tx } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { planActions, planDatesContrat, plansAction, type PlanDateContrat } from './schema.js';
import { PlanIntrouvable, PlanInvalide, toucherPlan, verifier } from './service.js';
import { jourFr, tracer } from './trace.js';

export class DateContratIntrouvable extends Error {
  constructor() {
    super('Date du contrat introuvable dans ce plan');
  }
}

export const dateContratCreation = z.object({
  libelle: z.string().trim().min(1, 'Le libellé est obligatoire').max(200),
  date: z.iso.date('Date invalide'),
  actionId: z.uuid().nullish(),
});
export const dateContratPatch = dateContratCreation.partial();

const lire = <T>(schema: z.ZodType<T>, valeurs: unknown): T => {
  const r = schema.safeParse(valeurs);
  if (!r.success) throw new PlanInvalide(r.error.issues[0]?.message ?? 'Date du contrat invalide');
  return r.data;
};

async function exigerPlan(tx: Tx, instance: Instance, planId: string): Promise<void> {
  const [plan] = await tx
    .select({ id: plansAction.id })
    .from(plansAction)
    .where(and(eq(plansAction.id, planId), eq(plansAction.instanceId, instance.id)));
  if (!plan) throw new PlanIntrouvable();
}

// L'action liée doit être une action de ce plan : sinon la date en désignerait une d'un autre.
async function exigerAction(tx: Tx, planId: string, actionId: string): Promise<void> {
  const [action] = await tx
    .select({ id: planActions.id })
    .from(planActions)
    .where(and(eq(planActions.id, actionId), eq(planActions.planId, planId)));
  if (!action) throw new PlanInvalide('Cette action n’appartient pas à ce plan.');
}

async function lireDate(tx: Tx, planId: string, dateId: string): Promise<PlanDateContrat> {
  const [d] = await tx
    .select()
    .from(planDatesContrat)
    .where(and(eq(planDatesContrat.id, dateId), eq(planDatesContrat.planId, planId)));
  if (!d) throw new DateContratIntrouvable();
  return d;
}

// Les dates du contrat, de la plus proche à la plus lointaine.
export async function listerDatesContrat(
  db: Executor,
  instance: Instance,
  planId: string,
): Promise<PlanDateContrat[]> {
  verifier(instance);
  return withInstance(db, instance.id, async (tx) => {
    await exigerPlan(tx, instance, planId);
    return tx
      .select()
      .from(planDatesContrat)
      .where(eq(planDatesContrat.planId, planId))
      .orderBy(asc(planDatesContrat.date), asc(planDatesContrat.createdAt));
  });
}

export async function ajouterDateContrat(
  db: Executor,
  instance: Instance,
  planId: string,
  valeurs: unknown,
): Promise<PlanDateContrat> {
  verifier(instance);
  const v = lire(dateContratCreation, valeurs);
  return withInstance(db, instance.id, async (tx) => {
    await exigerPlan(tx, instance, planId);
    if (v.actionId) await exigerAction(tx, planId, v.actionId);
    const [ligne] = await tx
      .insert(planDatesContrat)
      .values({
        instanceId: currentInstance,
        planId,
        libelle: v.libelle,
        date: v.date,
        actionId: v.actionId ?? null,
      })
      .returning();
    await toucherPlan(tx, planId);
    await tracer(
      tx,
      planId,
      () => `Date du contrat ajoutée : « ${v.libelle} » (${jourFr(v.date)})`,
    );
    return ligne!;
  });
}

export async function modifierDateContrat(
  db: Executor,
  instance: Instance,
  planId: string,
  dateId: string,
  valeurs: unknown,
): Promise<PlanDateContrat> {
  verifier(instance);
  const v = lire(dateContratPatch, valeurs);
  return withInstance(db, instance.id, async (tx) => {
    await exigerPlan(tx, instance, planId);
    const avant = await lireDate(tx, planId, dateId);
    if (v.actionId) await exigerAction(tx, planId, v.actionId);
    const patch: Partial<PlanDateContrat> = {};
    if (v.libelle !== undefined) patch.libelle = v.libelle;
    if (v.date !== undefined) patch.date = v.date;
    if (v.actionId !== undefined) patch.actionId = v.actionId;
    if (Object.keys(patch).length === 0) return avant;
    const [ligne] = await tx
      .update(planDatesContrat)
      .set({ ...patch, updatedAt: new Date() })
      .where(eq(planDatesContrat.id, dateId))
      .returning();
    await toucherPlan(tx, planId);
    await tracer(tx, planId, () => {
      const parties: string[] = [];
      if (patch.libelle !== undefined && patch.libelle !== avant.libelle)
        parties.push(`libellé « ${avant.libelle} » → « ${patch.libelle} »`);
      if (patch.date !== undefined && patch.date !== avant.date)
        parties.push(`date ${jourFr(avant.date)} → ${jourFr(patch.date)}`);
      if (patch.actionId !== undefined && patch.actionId !== avant.actionId)
        parties.push(patch.actionId ? 'action liée modifiée' : 'plus d’action liée');
      return parties.length
        ? `Date du contrat « ${avant.libelle} » : ${parties.join(' ; ')}`
        : null;
    });
    return ligne!;
  });
}

export async function supprimerDateContrat(
  db: Executor,
  instance: Instance,
  planId: string,
  dateId: string,
): Promise<void> {
  verifier(instance);
  await withInstance(db, instance.id, async (tx) => {
    await exigerPlan(tx, instance, planId);
    const d = await lireDate(tx, planId, dateId);
    await tx.delete(planDatesContrat).where(eq(planDatesContrat.id, dateId));
    await toucherPlan(tx, planId);
    await tracer(
      tx,
      planId,
      () => `Date du contrat supprimée : « ${d.libelle} » (${jourFr(d.date)})`,
    );
  });
}
