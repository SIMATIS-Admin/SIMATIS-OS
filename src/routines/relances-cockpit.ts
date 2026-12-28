import { and, desc, eq } from 'drizzle-orm';
import type { Tx } from '../db.js';
import { currentInstance } from '../db/columns.js';
import type { Instance } from '../instances/schema.js';
import { relancesDuJour } from './lot-relances.js';
import { paramsOf, ROUTINES } from './params.js';
import { connexionsAbsentes } from './prealable.js';
import { dernierPoste } from './sante.js';
import { executions, routines } from './schema.js';

// Au-delà, une demande que l'exécuteur n'a pas prise attend un Mac éteint, ou son tour s'il travaille.
const PRISE_EN_CHARGE_MS = 15 * 60_000;

export type RelancesEspace = {
  // Tâches dont le mail attend la relecture du pilote, avec le contact à qui il s'adresse.
  pretes: Map<string, string>;
  // Tâches que la routine préparera d'elle-même.
  attendues: Map<string, string>;
  // Absente quand la routine ne prépare rien ici : le pilote écrit ses relances lui-même.
  routine: { max: number; preparation: 'demandee' | 'en_cours' | null } | null;
};

// Une tâche n'est « attendue » que si la routine peut vraiment la préparer : en pause, sans
// messagerie, en échec, devant un Mac éteint ou un Claude déconnecté, elle resterait à l'écart de la journée sans que
// personne ne s'en occupe.
export async function relancesDeLEspace(
  tx: Tx,
  instance: Instance,
  jour: string,
  maintenant = new Date(),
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
  const [derniere] = await tx
    .select({ statut: executions.statut, depuis: executions.updatedAt })
    .from(executions)
    .where(and(eq(executions.instanceId, currentInstance), eq(executions.routine, 'quotidienne')))
    .orderBy(desc(executions.createdAt))
    .limit(1);
  const { poste, enVie } = await dernierPoste(tx, maintenant);
  const bloquee =
    derniere?.statut === 'echouee' ||
    (derniere?.statut === 'demandee' &&
      // Déconnecté ou à sa limite, Claude rend la demande à la file : elle paraît toujours récente.
      ((poste?.etat && poste.etat.claude !== 'ok') ||
        (!enVie && maintenant.getTime() - derniere.depuis.getTime() > PRISE_EN_CHARGE_MS)));
  if (!prepare || bloquee) return { pretes, attendues: new Map(), routine: null };
  const preparation =
    derniere?.statut === 'demandee' || derniere?.statut === 'en_cours' ? derniere.statut : null;
  return { pretes, attendues, routine: { max: p.aRelire, preparation } };
}
