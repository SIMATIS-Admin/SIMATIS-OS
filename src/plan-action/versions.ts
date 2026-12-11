import { and, asc, eq } from 'drizzle-orm';
import type { Executor } from '../db.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { planVersions, plansAction } from './schema.js';
import { creerVersion, PlanIntrouvable, PlanInvalide, verifier } from './service.js';
import { tracer } from './trace.js';

export type VersionResume = {
  numero: number;
  libelle: string | null;
  createdAt: Date;
  // La référence est la dernière version figée : c'est à elle que le suivi se compare (lot 4).
  reference: boolean;
};

export async function listerVersions(
  db: Executor,
  instance: Instance,
  planId: string,
): Promise<VersionResume[]> {
  verifier(instance);
  return withInstance(db, instance.id, async (tx) => {
    const [plan] = await tx
      .select({ id: plansAction.id })
      .from(plansAction)
      .where(and(eq(plansAction.id, planId), eq(plansAction.instanceId, instance.id)));
    if (!plan) throw new PlanIntrouvable();
    const lignes = await tx
      .select({
        numero: planVersions.numero,
        libelle: planVersions.libelle,
        createdAt: planVersions.createdAt,
      })
      .from(planVersions)
      .where(eq(planVersions.planId, planId))
      .orderBy(asc(planVersions.numero));
    return lignes.map((l, i) => ({ ...l, reference: i === lignes.length - 1 }));
  });
}

export async function lireVersion(
  db: Executor,
  instance: Instance,
  planId: string,
  numero: number,
): Promise<{ numero: number; libelle: string | null; contenu: Record<string, unknown> }> {
  verifier(instance);
  return withInstance(db, instance.id, async (tx) => {
    const [v] = await tx
      .select({
        numero: planVersions.numero,
        libelle: planVersions.libelle,
        contenu: planVersions.contenu,
      })
      .from(planVersions)
      .innerJoin(plansAction, eq(plansAction.id, planVersions.planId))
      .where(
        and(
          eq(planVersions.planId, planId),
          eq(planVersions.numero, numero),
          eq(plansAction.instanceId, instance.id),
        ),
      );
    if (!v) throw new PlanIntrouvable();
    return v;
  });
}

// Une nouvelle version figée à la main (par exemple après une revue). Le plan commercial, lui,
// n'a que ce qui a été envoyé.
export async function figerVersion(
  db: Executor,
  instance: Instance,
  planId: string,
  libelle?: string | null,
): Promise<{ numero: number }> {
  verifier(instance);
  return withInstance(db, instance.id, async (tx) => {
    const [plan] = await tx
      .select({ nature: plansAction.nature, statut: plansAction.statut })
      .from(plansAction)
      .where(and(eq(plansAction.id, planId), eq(plansAction.instanceId, instance.id)));
    if (!plan) throw new PlanIntrouvable();
    if (plan.nature === 'commercial')
      throw new PlanInvalide('Le plan commercial se fige à l’envoi.');
    if (plan.statut === 'brouillon')
      throw new PlanInvalide('Validez le plan avant de figer une version.');
    if (plan.statut === 'clos')
      throw new PlanInvalide('Le plan est clos : plus de nouvelle version.');
    const numero = await creerVersion(tx, instance.id, planId, libelle);
    await tracer(
      tx,
      planId,
      () => `Version ${numero} figée${libelle?.trim() ? ` : ${libelle.trim()}` : ''}`,
    );
    return { numero };
  });
}
