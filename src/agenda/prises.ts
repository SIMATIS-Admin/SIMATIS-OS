import { and, asc, eq, gt, isNull, lt, ne, or } from 'drizzle-orm';
import type { Tx } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { agendaEvenements, agendas } from './schema.js';

// Le même calcul d'heures prises que l'agenda, avec le nom de ce qui gêne. `sauf` : le rendez-vous dont
// on parle ne se gêne pas lui-même.
export async function prisDe(
  tx: Tx,
  { debut, fin }: { debut: Date; fin: Date },
  sauf?: string,
): Promise<string | null> {
  const e = agendaEvenements;
  const [autre] = await tx
    .select({ titre: e.titre })
    .from(e)
    .innerJoin(agendas, eq(agendas.id, e.agendaId))
    .where(
      and(
        eq(e.instanceId, currentInstance),
        eq(agendas.suivi, true),
        isNull(agendas.supprimeLe),
        isNull(e.supprimeLe),
        eq(e.occupe, true),
        or(isNull(e.maReponse), ne(e.maReponse, 'non')),
        sauf === undefined ? undefined : ne(e.uid, sauf),
        gt(e.fin, debut),
        lt(e.debut, fin),
      ),
    )
    .orderBy(asc(e.debut))
    .limit(1);
  return autre ? autre.titre || 'un rendez-vous' : null;
}
