import { and, asc, eq, exists, gt, inArray, isNotNull, isNull, not, or, sql } from 'drizzle-orm';
import { alias, type PgColumn } from 'drizzle-orm/pg-core';
import { connexions } from '../connexions/schema.js';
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

// Passé depuis plus longtemps, un rendez-vous n'a plus de compte rendu à attendre.
const UN_MOIS = 30 * 86_400_000;
const [nouveau, ancien, compte, celuiDuCompte] = [
  alias(agendaEvenements, 'nouveau'),
  alias(agendaEvenements, 'ancien'),
  alias(agendaEvenements, 'compte'),
  alias(agendas, 'celui_du_compte'),
];
// Le même rendez-vous, dans un agenda coché qui existe toujours.
const compteDeja = (tx: Tx, eventId: PgColumn) =>
  exists(
    tx
      .select({ un: sql`1` })
      .from(compte)
      .innerJoin(celuiDuCompte, eq(celuiDuCompte.id, compte.agendaId))
      .where(
        and(
          eq(compte.instanceId, currentInstance),
          eq(compte.eventId, eventId),
          eq(celuiDuCompte.suivi, true),
          isNull(celuiDuCompte.supprimeLe),
        ),
      ),
  );

// Un agenda à Marc qui porte les rendez-vous d'un agenda coché disparu compte à sa place. Seulement
// à sa première lecture, ou quand l'autre disparaît : ensuite, le choix de Marc reste.
export async function prendreLaSuite(
  tx: Tx,
  fournisseur: Fournisseur,
  { premiers, disparus }: { premiers: string[]; disparus: string[] },
  maintenant: Date,
): Promise<void> {
  if (premiers.length === 0 && disparus.length === 0) return;
  const parti = alias(agendas, 'parti');
  await tx
    .update(agendas)
    .set({ suivi: true })
    .where(
      and(
        vivants(fournisseur),
        eq(agendas.suivi, false),
        eq(agendas.sorte, 'moi'),
        inArray(
          agendas.id,
          tx
            .select({ id: nouveau.agendaId })
            .from(nouveau)
            .innerJoin(ancien, eq(ancien.eventId, nouveau.eventId))
            .innerJoin(parti, eq(parti.id, ancien.agendaId))
            .where(
              and(
                eq(nouveau.instanceId, currentInstance),
                eq(ancien.instanceId, currentInstance),
                eq(parti.suivi, true),
                isNotNull(parti.supprimeLe),
                isNull(nouveau.supprimeLe),
                gt(nouveau.fin, new Date(maintenant.getTime() - UN_MOIS)),
                or(inArray(nouveau.agendaId, premiers), inArray(ancien.agendaId, disparus)),
                not(compteDeja(tx, nouveau.eventId)),
              ),
            ),
        ),
      ),
    );
}

export type Passage = {
  vers: Fournisseur;
  // Les agendas cochés du nouveau fournisseur qui n'ont jamais pu être lus.
  restants: string[];
  // Les rendez-vous à venir de l'ancien, et combien le nouveau en a.
  total: number;
  repris: number;
};

// Tant que les agendas des deux fournisseurs sont là, l'ancien sert encore.
export async function passageEnCours(tx: Tx, maintenant: Date): Promise<Passage | null> {
  const [c] = await tx
    .select({ fournisseur: connexions.fournisseur })
    .from(connexions)
    .where(and(eq(connexions.instanceId, currentInstance), eq(connexions.kind, 'agenda')));
  return c
    ? passageVers(tx, c.fournisseur === 'infomaniak-agenda' ? 'infomaniak' : 'google', maintenant)
    : null;
}

export async function passageVers(
  tx: Tx,
  vers: Fournisseur,
  maintenant: Date,
): Promise<Passage | null> {
  const avant = await anciens(tx, vers);
  if (avant.length === 0) return null;
  const restants = await tx
    .select({ nom: agendas.nom, nomChoisi: agendas.nomChoisi })
    .from(agendas)
    .where(and(vivants(vers), eq(agendas.suivi, true), isNull(agendas.releveLe)))
    .orderBy(asc(agendas.nom));
  const chezLui = alias(agendas, 'chez_lui');
  const lignes = await tx
    .selectDistinct({
      eventId: ancien.eventId,
      repris: sql<boolean>`exists (${tx
        .select({ un: sql`1` })
        .from(nouveau)
        .innerJoin(chezLui, eq(chezLui.id, nouveau.agendaId))
        .where(
          and(
            eq(nouveau.instanceId, currentInstance),
            eq(nouveau.eventId, ancien.eventId),
            eq(chezLui.fournisseur, vers),
            isNull(chezLui.supprimeLe),
          ),
        )})`,
    })
    .from(ancien)
    .where(
      and(
        eq(ancien.instanceId, currentInstance),
        inArray(
          ancien.agendaId,
          avant.filter((a) => a.suivi).map((a) => a.id),
        ),
        isNull(ancien.supprimeLe),
        gt(ancien.fin, maintenant),
        sql`${ancien.maReponse} is distinct from 'non'`,
      ),
    );
  return {
    vers,
    restants: restants.map((a) => a.nomChoisi ?? a.nom),
    total: lignes.length,
    repris: lignes.filter((l) => l.repris).length,
  };
}

// Un nouvel agenda presque vide est plus souvent une copie pas encore faite qu'un choix.
export const peutFinir = (p: Passage, confirme: boolean): boolean =>
  p.restants.length === 0 && (confirme || p.repris * 2 >= p.total);

// Les agendas de l'ancien fournisseur se retirent ; ceux qui portent la suite comptent à leur tour.
export async function terminer(
  tx: Tx,
  fournisseur: Fournisseur,
  avant: Agenda[],
  maintenant: Date,
): Promise<void> {
  await tx
    .update(agendas)
    .set({ supprimeLe: maintenant })
    .where(vivants(autre(fournisseur)));
  await prendreLaSuite(
    tx,
    fournisseur,
    { premiers: [], disparus: avant.map((a) => a.id) },
    maintenant,
  );
}

// Les rendez-vous à venir de l'ancien fournisseur qui ne comptent plus nulle part. Un rendez-vous
// supprimé depuis, dans un agenda qui compte, ne manque pas.
export async function manquants(
  tx: Tx,
  maintenant: Date,
): Promise<{ de: Fournisseur; n: number; premiers: { titre: string; debut: Date }[] }> {
  const vivantsIci = await tx
    .selectDistinct({ fournisseur: agendas.fournisseur })
    .from(agendas)
    .where(
      and(
        eq(agendas.instanceId, currentInstance),
        inArray(agendas.fournisseur, ['google', 'infomaniak']),
        isNull(agendas.supprimeLe),
      ),
    );
  const de = vivantsIci.some((a) => a.fournisseur === 'google') ? 'infomaniak' : 'google';
  // Aucun, ou les deux : pas de passage terminé.
  if (vivantsIci.length !== 1) return { de, n: 0, premiers: [] };
  const lignes = await tx
    .selectDistinctOn([ancien.debut, ancien.eventId], { titre: ancien.titre, debut: ancien.debut })
    .from(ancien)
    .innerJoin(agendas, eq(agendas.id, ancien.agendaId))
    .where(
      and(
        eq(ancien.instanceId, currentInstance),
        eq(agendas.fournisseur, de),
        isNotNull(agendas.supprimeLe),
        eq(agendas.suivi, true),
        isNull(ancien.supprimeLe),
        gt(ancien.fin, maintenant),
        sql`${ancien.maReponse} is distinct from 'non'`,
        not(compteDeja(tx, ancien.eventId)),
      ),
    )
    .orderBy(asc(ancien.debut), asc(ancien.eventId));
  return { de, n: lignes.length, premiers: lignes.slice(0, 5) };
}
