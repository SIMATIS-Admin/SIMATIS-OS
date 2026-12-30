import { and, eq, inArray } from 'drizzle-orm';
import { memesRendezVous } from '../agenda/memes.js';
import type { Executor } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { listInstances } from '../instances/service.js';
import { sujets } from './schema.js';

// Les autres espaces du pilote. Une démo reste à part : elle n'a ni voisin ni lecture.
export const autresEspaces = async (db: Executor, instance: Instance): Promise<Instance[]> =>
  instance.type === 'prospect'
    ? []
    : (await listInstances(db)).filter((i) => i.id !== instance.id && i.type !== 'prospect');

// Un même événement d'agenda ou un même fil de messagerie est vu depuis Mon activité et depuis chaque
// mandat : la clé d'un sujet n'est unique que dans son espace. Cette lecture dit si un AUTRE espace
// du pilote (Mon activité ou un mandat) a déjà un sujet avec cette clé, quel que soit son statut,
// pour ne jamais en déposer une seconde.
export async function cleDejaDansUnAutreEspace(
  db: Executor,
  instance: Instance,
  source: string,
  sourceId: string,
): Promise<boolean> {
  const voisins = await autresEspaces(db, instance);
  // Un même rendez-vous peut porter un autre identifiant dans l'espace voisin.
  const evenement = /^agenda:(.+)$/.exec(sourceId)?.[1];
  const cles = evenement
    ? (await memesRendezVous(db, [instance, ...voisins], [evenement]))
        .get(evenement)!
        .map((id) => `agenda:${id}`)
    : [sourceId];
  for (const voisin of voisins) {
    const trouve = await withInstance(db, voisin.id, async (tx) => {
      const [ligne] = await tx
        .select({ id: sujets.id })
        .from(sujets)
        .where(
          and(
            eq(sujets.instanceId, currentInstance),
            eq(sujets.source, source),
            inArray(sujets.sourceId, cles),
          ),
        )
        .limit(1);
      return ligne !== undefined;
    });
    if (trouve) return true;
  }
  return false;
}
