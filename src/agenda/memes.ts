import { and, eq, sql } from 'drizzle-orm';
import type { Executor } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { agendaEvenements } from './schema.js';

// Lu chez Google dans un espace et par un lien d'abonnement dans un autre, un même rendez-vous porte
// deux identifiants : seul celui du fichier les réunit. Rend, pour chacun, tous ceux qu'il porte, le
// sien compris.
export async function memesRendezVous(
  db: Executor,
  espaces: Instance[],
  ids: string[],
): Promise<Map<string, string[]>> {
  const e = agendaEvenements;
  const lire = async (colonne: typeof e.eventId | typeof e.uid, valeurs: string[]) => {
    if (valeurs.length === 0) return [];
    const lignes = [];
    for (const { id } of espaces)
      lignes.push(
        ...(await withInstance(db, id, (tx) =>
          tx
            .select({ eventId: e.eventId, uid: e.uid, occurrence: e.occurrence })
            .from(e)
            .where(
              and(
                eq(e.instanceId, currentInstance),
                sql`${colonne} = any(${sql.param(valeurs)}::text[])`,
              ),
            ),
        )),
      );
    return lignes.map((l) => ({ ...l, cle: `${l.uid}\n${l.occurrence}` }));
  };
  const siens = await lire(e.eventId, ids);
  const parCle = Map.groupBy(
    await lire(e.uid, [...new Set(siens.map((l) => l.uid))]),
    (l) => l.cle,
  );
  const memes = new Map(ids.map((id) => [id, new Set([id])]));
  for (const { eventId, cle } of siens)
    for (const autre of parCle.get(cle) ?? []) memes.get(eventId)!.add(autre.eventId);
  return new Map([...memes].map(([id, tous]) => [id, [...tous]]));
}
