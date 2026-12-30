import { request, type AgendaOs, type AgendasReponse } from './api.js';

// L'écran Agenda (src/agenda). Mêmes formes que côté serveur.
export type Reponse = 'oui' | 'non' | 'peut_etre' | 'attente';
export type EvenementVu = {
  id: string;
  // Celui de sa fiche et de sa visio.
  rdvId: string;
  agendaId: string | null;
  // Les autres agendas affichés où figure le même rendez-vous.
  aussi: string[];
  titre: string;
  client: { nom: string; fond: string | null } | null;
  motif: string | null;
  // Instants ISO ; pour une journée entière, des dates, la fin étant exclue.
  debut: string;
  fin: string;
  journee: boolean;
  lieu: string | null;
  lienVisio: string | null;
  serie: boolean;
  // Du temps bloqué pour travailler.
  reserve: boolean;
  // Faux : il laisse Marc libre (un anniversaire, un rappel).
  occupe: boolean;
  statut: 'rdv' | 'a_trier' | 'ignore' | null;
  maReponse: Reponse | null;
  invites: { total: number; oui: number; non: number } | null;
  modifiable: boolean;
  organise: boolean;
  version: string;
};
type Ref = { id: string; nom: string };
export type Rythme = 'semaine' | 'quinzaine' | 'mois';
export type Repetition = { rythme: Rythme; jusquau: string | null };
export type FicheEvenement = EvenementVu & {
  agenda: Pick<AgendaOs, 'id' | 'nom' | 'sorte' | 'fournisseur'> | null;
  description: string | null;
  organisateur: { adresse: string; nom: string | null } | null;
  participants: { adresse: string; nom: string | null; reponse: Reponse; contact: Ref | null }[];
  repetition: Repetition | null;
  rappelMin: number | null;
  lien: string | null;
  liens: { contacts: Ref[]; entreprises: Ref[]; affaires: Ref[] };
  compteRendu: boolean;
  // Venu de l'ancien agenda Google : il peut passer dans l'agenda principal.
  aConvertir: boolean;
  // Rangé par Claude, encore lu par personne.
  aRelire?: boolean;
};
export type SaisieEvenement = {
  titre: string;
  description: string | null;
  lieu: string | null;
  debut: string;
  fin: string;
  journee: boolean;
  repetition: Repetition | null;
  invites: { adresse: string; nom: string | null }[];
  rappelMin: number | null;
  occupe: boolean;
  lienVisio: string | null;
};
export type LiensRdv = { contact?: string; entreprise?: string; affaire?: string };
export type Portee = 'une' | 'tout';
type Vu = { version: string; portee: Portee };
export type ResultatGeste = {
  id: string | null;
  jeton: string;
  // Ceux à qui un mail peut l'annoncer ; null quand il n'y a rien à annoncer.
  prevenir: string[] | null;
  // Rien n'est parti chez le fournisseur.
  dansLOs: boolean;
};
// Un changement que les invités ne connaissent pas encore.
export type QuestionAgenda = {
  jeton: string;
  // Null : supprimé.
  id: string | null;
  qui: string[];
  titre: string;
  debut: string;
  fin: string;
  journee: boolean;
  supprime: boolean;
  dansLOs: boolean;
};
export type PeriodeAgenda = {
  agendas: AgendaOs[];
  evenements: EvenementVu[];
  questions: QuestionAgenda[];
} & (
  | { etat: 'non_configure' }
  | { etat: 'ok'; releveLe: string; erreur?: string }
  | { etat: 'erreur'; releveLe: string | null; erreur: string }
);

const inst = (slug: string, reste: string) => `/api/i/${encodeURIComponent(slug)}/${reste}`;
const envoi = (method: 'POST' | 'PATCH' | 'DELETE', corps: object = {}): RequestInit => ({
  method,
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(corps),
});
const evenement = (slug: string, id: string) =>
  inst(slug, `agenda/evenements/${encodeURIComponent(id)}`);
const agenda = (slug: string, id: string) => inst(slug, `agendas/${encodeURIComponent(id)}`);

export const fetchPeriode = (slug: string, du: string, au: string) =>
  request<PeriodeAgenda>(inst(slug, `agenda?du=${du}&au=${au}`));
export const fetchEvenement = (slug: string, id: string) =>
  request<FicheEvenement>(evenement(slug, id));
export const creerEvenement = (
  slug: string,
  demande: { id: string; agendaId?: string; saisie: SaisieEvenement; liens?: LiensRdv },
) => request<ResultatGeste>(inst(slug, 'agenda/evenements'), envoi('POST', demande));
export const modifierEvenement = (
  slug: string,
  id: string,
  demande: Vu & { saisie: Partial<SaisieEvenement> },
) => request<ResultatGeste>(evenement(slug, id), envoi('PATCH', demande));
export const supprimerEvenement = (slug: string, id: string, demande: Vu) =>
  request<ResultatGeste>(evenement(slug, id), envoi('DELETE', demande));
// Avec toute sa série. `saisie` : ce que Marc y change au passage.
export const convertirEvenement = (
  slug: string,
  id: string,
  demande: { version: string; saisie: Partial<SaisieEvenement> },
) => request<ResultatGeste>(`${evenement(slug, id)}/convertir`, envoi('POST', demande));
export const renvoyerEvenement = (slug: string, id: string, version: string) =>
  request<ResultatGeste>(`${evenement(slug, id)}/renvoyer`, envoi('POST', { version }));
export const annulerGesteAgenda = (slug: string, jeton: string) =>
  request<object>(inst(slug, `agenda/gestes/${jeton}/annuler`), envoi('POST'));
// Le mail que Marc a relu ; sans lui, l'OS écrit le sien.
export type MailInvitation = {
  objet: string;
  texte: string;
  // Absente : la signature par défaut.
  signatureId?: string | null;
  // Le mail reçu auquel l'invitation répond.
  enReponseA?: string;
};
export const prevenirInvites = (slug: string, jeton: string, mail?: MailInvitation) =>
  request<{ id: string; envoyerLe: string }>(
    inst(slug, `agenda/gestes/${jeton}/prevenir`),
    envoi('POST', mail && { mail }),
  );
export const sansPrevenirInvites = (slug: string, jeton: string) =>
  request<object>(inst(slug, `agenda/gestes/${jeton}/sans-prevenir`), envoi('POST'));

// Ce que l'OS sait des personnes à inviter (src/agenda/invites.ts).
export type InvitesConnus = {
  // L'entreprise de celui qui invite.
  hote: string;
  gens: {
    adresse: string;
    nom: string | null;
    prenom: string | null;
    entreprise: string | null;
  }[];
  // Les sujets en cours avec eux.
  themes: string[];
};
export const fetchInvites = (slug: string, adresses: string[]) =>
  request<InvitesConnus>(inst(slug, 'agenda/invites'), envoi('POST', { adresses }));

// Ce que la fenêtre sait déjà quand on l'ouvre depuis un mail ou une fiche (src/agenda/depart.ts).
export type SourceInvitation = { fil: string } | { contact: string };
export type DepartInvitation = {
  invites: { adresse: string; nom: string | null }[];
  // L'heure donnée dans le dernier mail.
  confirme: string | null;
  reponse: { messageId: string; objet: string } | null;
  // Une fiche où aucun mail ne peut partir, et ce qui s'y rattache.
  fiche: { nom: string; liens: LiensRdv } | null;
};
export const fetchDepart = (slug: string, source: SourceInvitation) =>
  request<DepartInvitation>(inst(slug, `agenda/depart?${new URLSearchParams(source).toString()}`));

// L'invitation reçue dans un mail (src/agenda/invitations.ts).
export type MaReponse = 'oui' | 'peut_etre' | 'non';
export type InvitationMail = {
  methode: 'REQUEST' | 'CANCEL';
  etat: 'ouverte' | 'passee' | 'remplacee' | 'etrangere';
  titre: string;
  debut: string;
  fin: string;
  journee: boolean;
  serie: boolean;
  lieu: string | null;
  lienVisio: string | null;
  organisateur: { adresse: string; nom: string | null } | null;
  // L'expéditeur du mail, si ce n'est pas l'organisateur.
  envoyePar: { adresse: string; nom: string | null } | null;
  maReponse: MaReponse | null;
  agenda:
    ({ id: string; change: 'horaire' | 'lieu' | null; debut: string; fin: string } & Vu) | null;
  conflit: string | null;
  libre: boolean;
};
const invitation = (slug: string, messageId: string) =>
  inst(slug, `agenda/invitations/${encodeURIComponent(messageId)}`);
export const fetchInvitation = (slug: string, messageId: string) =>
  request<{ invitation: InvitationMail | null }>(invitation(slug, messageId));
export const repondreInvitation = (slug: string, messageId: string, reponse: MaReponse) =>
  request<{ jeton: string; envoyerLe: string; dansLOs: boolean }>(
    invitation(slug, messageId),
    envoi('POST', { reponse }),
  );

export type NouvelAgenda =
  | { identifiant: string }
  | { lien: string; nom?: string }
  | { genre: 'simple' | 'salle'; nom: string; couleur?: string }
  | { genre: 'feries'; alsaceMoselle: boolean };
export const ajouterAgenda = (slug: string, demande: NouvelAgenda) =>
  request<AgendasReponse & { id?: string }>(inst(slug, 'agendas'), envoi('POST', demande));
export const reglerAgenda = (
  slug: string,
  id: string,
  choix: { affiche?: boolean; nom?: string; couleur?: string },
) => request<AgendasReponse>(agenda(slug, id), envoi('PATCH', choix));
export const retirerAgenda = (slug: string, id: string) =>
  request<AgendasReponse>(agenda(slug, id), envoi('DELETE'));
export const remettreAgenda = (slug: string, id: string) =>
  request<AgendasReponse>(`${agenda(slug, id)}/retour`, envoi('POST'));

// `crypto.randomUUID` manque quand l'OS est servi en http.
export function nouvelId(): string {
  const o = crypto.getRandomValues(new Uint8Array(16));
  o[6] = (o[6]! & 0x0f) | 0x40;
  o[8] = (o[8]! & 0x3f) | 0x80;
  const hex = [...o].map((n) => n.toString(16).padStart(2, '0')).join('');
  return hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
}
