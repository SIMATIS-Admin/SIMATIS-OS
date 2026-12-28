import { and, eq, inArray } from 'drizzle-orm';
import type { Tx } from '../db.js';
import { currentInstance } from '../db/columns.js';
import type { Instance } from '../instances/schema.js';
import { relancesDuJour } from './lot-relances.js';
import { paramsOf, ROUTINES } from './params.js';
import { connexionsAbsentes } from './prealable.js';
import { executions, routines } from './schema.js';

export type RelancesEspace = {
  // Tâches dont le mail attend la relecture du pilote.
  pretes: Set<string>;
  // Tâches que la routine préparera d'elle-même.
  attendues: Set<string>;
  // Absente quand la routine ne prépare rien ici : le pilote écrit ses relances lui-même.
  routine: { max: number; enCours: boolean } | null;
};

// Une tâche n'est « attendue » que si la routine peut vraiment la préparer : en pause ou sans
// messagerie, elle resterait à l'écart de la journée sans que personne ne s'en occupe.
export async function relancesDeLEspace(
  tx: Tx,
  instance: Instance,
  jour: string,
): Promise<RelancesEspace> {
  const [routine] = await tx
    .select()
    .from(routines)
    .where(and(eq(routines.instanceId, currentInstance), eq(routines.cle, 'quotidienne')));
  const p = paramsOf('quotidienne', routine?.params);
  const { pretes, attendues } = await relancesDuJour(tx, { retardMaxJours: p.retard, jour });
  const prepare =
    routine?.actif &&
    routine.skill === ROUTINES.find((r) => r.cle === 'quotidienne')?.skill &&
    p.canaux.includes('email') &&
    !(await connexionsAbsentes(tx, instance)).includes('messagerie');
  if (!prepare) return { pretes, attendues: new Set(), routine: null };
  const [ouverte] = await tx
    .select({ id: executions.id })
    .from(executions)
    .where(
      and(
        eq(executions.instanceId, currentInstance),
        eq(executions.routine, 'quotidienne'),
        inArray(executions.statut, ['demandee', 'en_cours']),
      ),
    )
    .limit(1);
  return { pretes, attendues, routine: { max: p.aRelire, enCours: !!ouverte } };
}
