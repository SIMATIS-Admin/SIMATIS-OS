import { and, desc, eq } from 'drizzle-orm';
import type { Executor } from '../db.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { planHistorique, plansAction } from './schema.js';
import { PlanIntrouvable, verifier } from './service.js';

export type EntreeHistorique = {
  id: string;
  quand: Date;
  acteur: string;
  resume: string;
  raison: string | null;
};

// Du plus récent au plus ancien.
export async function listerHistorique(
  db: Executor,
  instance: Instance,
  planId: string,
): Promise<EntreeHistorique[]> {
  verifier(instance);
  return withInstance(db, instance.id, async (tx) => {
    const [plan] = await tx
      .select({ id: plansAction.id })
      .from(plansAction)
      .where(and(eq(plansAction.id, planId), eq(plansAction.instanceId, instance.id)));
    if (!plan) throw new PlanIntrouvable();
    const lignes = await tx
      .select()
      .from(planHistorique)
      .where(and(eq(planHistorique.planId, planId), eq(planHistorique.instanceId, instance.id)))
      .orderBy(desc(planHistorique.createdAt), desc(planHistorique.id))
      .limit(500);
    return lignes.map((l) => ({
      id: l.id,
      quand: l.createdAt,
      acteur: l.acteur,
      resume: l.resume,
      raison: l.raison,
    }));
  });
}
