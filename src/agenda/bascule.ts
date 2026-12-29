import { and, asc, eq, gt, inArray, isNotNull, isNull, ne, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { Tx } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { agendaEvenements, agendas, type Agenda, type LigneEvenement } from './schema.js';
import type { AgendaLu, EvenementLu, SourceAgenda } from './types.js';

// Changer de fournisseur. Les agendas de l'ancien restent en place, et servent, jusqu'au premier
// relevé complet du nouveau ; leurs lignes sont gardées ensuite, pour pouvoir y revenir.
type Fournisseur = SourceAgenda['fournisseur'];
const autre = (f: Fournisseur): Fournisseur => (f === 'google' ? 'infomaniak' : 'google');
const vivants = (f: Fournisseur) =>
  and(
    eq(agendas.instanceId, currentInstance),
    eq(agendas.fournisseur, f),
    isNull(agendas.supprimeLe),
  );

export const anciens = (tx: Tx, fournisseur: Fournisseur): Promise<Agenda[]> =>
  tx
    .select()
    .from(agendas)
    .where(vivants(autre(fournisseur)));

// Ce qu'un agenda rencontré pour la première fois reprend de celui du même nom.
export function heritage(
  a: AgendaLu,
  avant: Agenda[],
): Partial<Pick<Agenda, 'suivi' | 'affiche' | 'nomChoisi' | 'couleurChoisie'>> {
  if (avant.length === 0) return {};
  const nom = a.nom.trim().toLowerCase();
  const meme = avant.find((x) => x.nom.trim().toLowerCase() === nom);
  return {
    // Les prochains rendez-vous iront dans l'agenda principal : il compte toujours.
    suivi: a.principal || (meme?.suivi ?? false),
    ...(meme
      ? { affiche: meme.affiche, nomChoisi: meme.nomChoisi, couleurChoisie: meme.couleurChoisie }
      : {}),
  };
}

type Connu = Pick<LigneEvenement, 'eventId' | 'organisateur' | 'invites' | 'maReponse'>;
export type Reprise = (e: EvenementLu) => Connu | undefined;
const parHeures = (e: { titre: string; debut: Date; fin: Date }) =>
  `${e.titre.trim()}\n${e.debut.getTime()}\n${e.fin.getTime()}`;

// Pour un événement dont l'identifiant universel a changé à l'import : le même titre aux mêmes
// heures. Chaque ancien événement ne sert qu'une fois.
export async function reprendre(tx: Tx, avant: Agenda[]): Promise<Reprise> {
  if (avant.length === 0) return () => undefined;
  const lignes = await tx
    .select()
    .from(agendaEvenements)
    .where(
      and(
        eq(agendaEvenements.instanceId, currentInstance),
        isNull(agendaEvenements.supprimeLe),
        inArray(
          agendaEvenements.agendaId,
          avant.map((a) => a.id),
        ),
      ),
    )
    .orderBy(asc(agendaEvenements.createdAt), asc(agendaEvenements.eventId));
  const restants = Map.groupBy([...new Map(lignes.map((l) => [l.eventId, l])).values()], parHeures);
  return (e) => restants.get(parHeures(e))?.shift();
}

// Après un relevé complet : l'agenda qui porte les rendez-vous qui comptaient compte à son tour, puis
// ceux de l'ancien fournisseur se retirent.
export async function terminer(
  tx: Tx,
  fournisseur: Fournisseur,
  avant: Agenda[],
  maintenant: Date,
): Promise<void> {
  if (avant.length === 0) return;
  const suivis = avant.filter((a) => a.suivi).map((a) => a.id);
  if (suivis.length > 0) {
    const [nouveau, ancien] = [
      alias(agendaEvenements, 'nouveau'),
      alias(agendaEvenements, 'ancien'),
    ];
    await tx
      .update(agendas)
      .set({ suivi: true })
      .where(
        and(
          vivants(fournisseur),
          eq(agendas.suivi, false),
          inArray(
            agendas.id,
            tx
              .select({ id: nouveau.agendaId })
              .from(nouveau)
              .innerJoin(ancien, eq(ancien.eventId, nouveau.eventId))
              .where(
                and(
                  eq(nouveau.instanceId, currentInstance),
                  eq(ancien.instanceId, currentInstance),
                  isNull(nouveau.supprimeLe),
                  isNull(ancien.supprimeLe),
                  inArray(ancien.agendaId, suivis),
                ),
              ),
          ),
        ),
      );
  }
  await tx
    .update(agendas)
    .set({ supprimeLe: maintenant })
    .where(vivants(autre(fournisseur)));
}

// Les rendez-vous à venir de l'ancien fournisseur que le nouveau n'a jamais donnés.
export async function manquants(
  tx: Tx,
  maintenant: Date,
): Promise<{ n: number; premiers: { titre: string; debut: Date }[] }> {
  const [actuel] = await tx
    .select({ fournisseur: agendas.fournisseur })
    .from(agendas)
    .where(
      and(
        eq(agendas.instanceId, currentInstance),
        inArray(agendas.fournisseur, ['google', 'infomaniak']),
        isNull(agendas.supprimeLe),
      ),
    )
    .limit(1);
  if (actuel?.fournisseur !== 'infomaniak') return { n: 0, premiers: [] };
  const [e, ailleurs, sien] = [
    agendaEvenements,
    alias(agendaEvenements, 'ailleurs'),
    alias(agendas, 'sien'),
  ];
  const lignes = await tx
    .selectDistinctOn([e.debut, e.eventId], { titre: e.titre, debut: e.debut })
    .from(e)
    .innerJoin(agendas, eq(agendas.id, e.agendaId))
    .where(
      and(
        eq(e.instanceId, currentInstance),
        eq(agendas.fournisseur, 'google'),
        isNotNull(agendas.supprimeLe),
        eq(agendas.suivi, true),
        isNull(e.supprimeLe),
        gt(e.fin, maintenant),
        sql`${e.maReponse} is distinct from 'non'`,
        sql`not exists (${tx
          .select({ un: sql`1` })
          .from(ailleurs)
          .innerJoin(sien, eq(sien.id, ailleurs.agendaId))
          .where(
            and(
              eq(ailleurs.instanceId, currentInstance),
              eq(ailleurs.eventId, e.eventId),
              ne(sien.fournisseur, 'google'),
            ),
          )})`,
      ),
    )
    .orderBy(asc(e.debut), asc(e.eventId));
  return { n: lignes.length, premiers: lignes.slice(0, 5) };
}
