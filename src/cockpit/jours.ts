import { and, eq } from 'drizzle-orm';
import type { Executor } from '../db.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { cockpitJours } from './schema.js';

export type JourCockpit = typeof cockpitJours.$inferSelect;

export async function lireJour(
  db: Executor,
  instance: Instance,
  jour: string,
): Promise<JourCockpit | null> {
  return withInstance(db, instance.id, async (tx) => {
    const [ligne] = await tx
      .select()
      .from(cockpitJours)
      .where(and(eq(cockpitJours.instanceId, instance.id), eq(cockpitJours.jour, jour)));
    return ligne ?? null;
  });
}

// Upsert sur (instance, jour) : les champs absents du `patch` gardent leur valeur.
export async function ecrireJour(
  db: Executor,
  instance: Instance,
  jour: string,
  patch: Partial<
    Pick<
      JourCockpit,
      'mandatChoisi' | 'programme' | 'seancesFaites' | 'seancesFaitesAt' | 'enCours'
    >
  >,
): Promise<JourCockpit> {
  return withInstance(db, instance.id, async (tx) => {
    // `genereAt` suit le programme : il date le calcul, pas la dernière écriture de la ligne.
    const valeurs = {
      ...patch,
      ...(patch.programme !== undefined && {
        genereAt: patch.programme ? new Date(patch.programme.genereAt) : null,
      }),
    };
    const [ligne] = await tx
      .insert(cockpitJours)
      .values({ instanceId: instance.id, jour, ...valeurs })
      .onConflictDoUpdate({
        target: [cockpitJours.instanceId, cockpitJours.jour],
        set: { ...valeurs, updatedAt: new Date() },
      })
      .returning();
    if (!ligne) throw new Error('Écriture du jour du cockpit sans retour');
    return ligne;
  });
}
