import { and, asc, desc, eq, gt, isNotNull, isNull, lt, ne, or, sql } from 'drizzle-orm';
import type { Evenement } from '../connecteurs/google/google.js';
import { connexions } from '../connexions/schema.js';
import type { Tx } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { jourDe } from '../pilotage/realisees.js';
import { seSupprime } from './choix.js';
import { agendaEvenements, agendas, type Agenda, type LigneEvenement } from './schema.js';

// Une journée entière est une date : minuit en heure universelle, comme partout dans l'OS.
const enDate = (d: Date) => new Date(`${jourDe(d)}T00:00:00Z`);

type Ligne = { e: LigneEvenement; cle: string; principal: boolean };
const versEvenement = ({ e: l, cle, principal }: Ligne): Evenement => ({
  id: l.eventId,
  debut: l.journee ? enDate(l.debut) : l.debut,
  fin: l.journee ? enDate(l.fin) : l.fin,
  titre: l.titre || '(sans titre)',
  lieu: l.lieu,
  participants: l.invites.map((i) => i.adresse),
  journee: l.journee,
  agenda: principal ? 'primary' : cle,
  couleur: l.couleur,
  lien: l.lien,
  recurrent: l.occurrence !== '',
  visio: l.lienVisio !== null,
});

// Un événement précis, sans limite de date ni de durée : il a été montré quelque part, il s'ouvre.
export async function lireEvenement(tx: Tx, eventId: string): Promise<Evenement | null> {
  const e = agendaEvenements;
  const [ligne] = await tx
    .select({ e, cle: agendas.cle, principal: agendas.principal })
    .from(e)
    .innerJoin(agendas, eq(agendas.id, e.agendaId))
    .where(
      and(
        eq(e.instanceId, currentInstance),
        eq(e.eventId, eventId),
        isNull(e.supprimeLe),
        isNull(agendas.supprimeLe),
      ),
    )
    .orderBy(desc(agendas.suivi), desc(agendas.principal), asc(sql`lower(${agendas.nom})`))
    .limit(1);
  return ligne ? versEvenement(ligne) : null;
}

// Les événements entre deux instants, au format que l'OS lit depuis toujours.
// `pilote` : son temps. Les copies de rendez-vous créés dans l'OS y sont, les invitations déclinées non.
export async function lireEvenements(
  tx: Tx,
  {
    du,
    au,
    agendas: lesquels,
    pilote = false,
  }: { du: Date; au: Date; agendas: 'suivis' | 'affiches'; pilote?: boolean },
): Promise<Evenement[]> {
  const e = agendaEvenements;
  const lignes = await tx
    .select({ e, cle: agendas.cle, principal: agendas.principal })
    .from(e)
    .innerJoin(agendas, eq(agendas.id, e.agendaId))
    .where(
      and(
        eq(e.instanceId, currentInstance),
        isNull(e.supprimeLe),
        isNull(agendas.supprimeLe),
        eq(lesquels === 'suivis' ? agendas.suivi : agendas.affiche, true),
        gt(e.fin, du),
        lt(e.debut, au),
        pilote ? or(isNull(e.maReponse), ne(e.maReponse, 'non')) : isNull(e.idOs),
      ),
    )
    .orderBy(asc(e.debut), desc(agendas.principal), asc(sql`lower(${agendas.nom})`));
  const vus = new Set<string>();
  return lignes.flatMap((ligne) => {
    const { e: l } = ligne;
    const meme = `${l.uid}\n${l.occurrence}`;
    if (vus.has(meme) || vus.has(l.eventId)) return [];
    vus.add(meme).add(l.eventId);
    return [versEvenement(ligne)];
  });
}

// Les agendas qui comptent et que le dernier relevé n'a pas pu lire.
export async function agendasEnPanne(tx: Tx): Promise<string[]> {
  const lignes = await tx
    .select({ nom: agendas.nom, nomChoisi: agendas.nomChoisi })
    .from(agendas)
    .where(
      and(
        eq(agendas.instanceId, currentInstance),
        eq(agendas.suivi, true),
        isNull(agendas.supprimeLe),
        isNotNull(agendas.erreur),
      ),
    )
    .orderBy(asc(agendas.nom));
  return lignes.map((a) => a.nomChoisi ?? a.nom);
}

// Relevée avec les agendas ; '' tant qu'aucun relevé n'a réussi.
export async function adresseDuPilote(tx: Tx): Promise<string> {
  const [c] = await tx
    .select({ reglages: connexions.reglages })
    .from(connexions)
    .where(and(eq(connexions.instanceId, currentInstance), eq(connexions.kind, 'agenda')));
  const adresses = c?.reglages.adresses;
  return Array.isArray(adresses) ? ((adresses as string[])[0] ?? '') : '';
}

export type AgendaVue = Pick<
  Agenda,
  | 'id'
  | 'fournisseur'
  | 'sorte'
  | 'couleur'
  | 'droits'
  | 'principal'
  | 'affiche'
  | 'suivi'
  | 'genre'
  | 'erreur'
> & {
  nom: string;
  // Le nom chez le fournisseur, quand Marc en a choisi un autre.
  nomOrigine: string | null;
  // Relié par un lien : le site d'où il vient. Le lien lui-même est un secret, il ne ressort pas.
  site: string | null;
  // Relié, mais la personne n'a pas encore donné l'accès.
  attente: boolean;
  // Il se retire d'ici ; les autres se masquent.
  supprimable: boolean;
};
const ORDRE: Agenda['sorte'][] = ['moi', 'relie', 'os'];

export async function listerAgendas(tx: Tx): Promise<AgendaVue[]> {
  const lignes = await tx
    .select()
    .from(agendas)
    .where(and(eq(agendas.instanceId, currentInstance), isNull(agendas.supprimeLe)));
  return lignes
    .map((a) => ({
      id: a.id,
      fournisseur: a.fournisseur,
      sorte: a.sorte,
      nom: a.nomChoisi ?? a.nom,
      nomOrigine: a.nomChoisi ? a.nom : null,
      // L'agenda principal garde la couleur de l'OS tant que Marc n'en choisit pas une.
      couleur: a.couleurChoisie ?? (a.principal ? null : a.couleur),
      droits: a.droits,
      principal: a.principal,
      affiche: a.affiche,
      suivi: a.suivi,
      genre: a.genre,
      erreur: a.erreur,
      site: a.lien ? new URL(a.lien).hostname : null,
      attente: a.sorte === 'relie' && a.releveLe === null && a.erreur !== null,
      supprimable: seSupprime(a),
    }))
    .sort(
      (a, b) =>
        ORDRE.indexOf(a.sorte) - ORDRE.indexOf(b.sorte) ||
        Number(b.principal) - Number(a.principal) ||
        a.nom.localeCompare(b.nom, 'fr'),
    );
}
