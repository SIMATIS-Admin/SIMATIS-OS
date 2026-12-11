import { and, eq, inArray, isNull, notInArray, or, sql } from 'drizzle-orm';
import type { Executor } from '../db.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import {
  planActions,
  planJalons,
  planPhases,
  planResponsabilites,
  plansAction,
  type PlanAction,
} from './schema.js';
import { estFige, MESSAGE_FIGE } from './cycle.js';
import { PlanIntrouvable, PlanInvalide, verifier } from './service.js';
import { decrireDecalage, tracer } from './trace.js';

const JOUR = 864e5;
const TERMINEES = ['faite', 'abandonnee'] as const;
const enJours = (date: string) => Math.floor(Date.parse(`${date}T00:00:00Z`) / JOUR);

// Un jour décalé de l'écart entre deux démarrages ; sans ancien démarrage, rien à décaler.
export function jourDecale(jour: string, ancien: string | null, nouveau: string | null): string {
  if (!ancien || !nouveau) return jour;
  return new Date((enJours(jour) + enJours(nouveau) - enJours(ancien)) * JOUR)
    .toISOString()
    .slice(0, 10);
}

// Change le démarrage du plan et décale d'autant tout ce qui reste à faire : une action faite ou
// abandonnée est un fait, elle garde ses dates (et ses responsabilités, et les jalons qui lui sont
// liés). Tout se passe dans une seule transaction : un décalage n'est jamais à moitié appliqué.
export async function decalerPlan(
  db: Executor,
  instance: Instance,
  planId: string,
  demarrage: string,
): Promise<{ jours: number; plan: PlanAction }> {
  verifier(instance);
  return withInstance(db, instance.id, async (tx) => {
    const [plan] = await tx
      .select()
      .from(plansAction)
      .where(and(eq(plansAction.id, planId), eq(plansAction.instanceId, instance.id)));
    if (!plan) throw new PlanIntrouvable();
    if (estFige(plan)) throw new PlanInvalide(MESSAGE_FIGE);
    if (!plan.demarrage) throw new PlanInvalide("Le plan n'a pas de date de démarrage");
    const jours = enJours(demarrage) - enJours(plan.demarrage);
    if (jours === 0) return { jours, plan };

    const termineesDuPlan = tx
      .select({ id: planActions.id })
      .from(planActions)
      .where(and(eq(planActions.planId, planId), inArray(planActions.statut, [...TERMINEES])));
    const aFaire = tx
      .select({ id: planActions.id })
      .from(planActions)
      .where(and(eq(planActions.planId, planId), notInArray(planActions.statut, [...TERMINEES])));

    await tx
      .update(planPhases)
      .set({
        debut: sql`${planPhases.debut} + ${jours}::int`,
        fin: sql`${planPhases.fin} + ${jours}::int`,
      })
      .where(eq(planPhases.planId, planId));
    await tx
      .update(planActions)
      .set({
        debut: sql`${planActions.debut} + ${jours}::int`,
        fin: sql`${planActions.fin} + ${jours}::int`,
      })
      .where(and(eq(planActions.planId, planId), notInArray(planActions.statut, [...TERMINEES])));
    await tx
      .update(planResponsabilites)
      .set({
        du: sql`${planResponsabilites.du} + ${jours}::int`,
        au: sql`${planResponsabilites.au} + ${jours}::int`,
      })
      .where(inArray(planResponsabilites.actionId, aFaire));
    await tx
      .update(planJalons)
      .set({ date: sql`${planJalons.date} + ${jours}::int` })
      .where(
        and(
          eq(planJalons.planId, planId),
          or(isNull(planJalons.actionId), notInArray(planJalons.actionId, termineesDuPlan)),
        ),
      );
    const [misAJour] = await tx
      .update(plansAction)
      .set({ demarrage, updatedAt: new Date() })
      .where(eq(plansAction.id, planId))
      .returning();
    await tracer(tx, planId, () => decrireDecalage(jours, plan.demarrage!, demarrage));
    return { jours, plan: misAJour! };
  });
}
