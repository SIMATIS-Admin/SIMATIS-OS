import { request } from './api.js';

// Copie de la boîte mail (src/messages). Mêmes formes que côté serveur.
export type Adresse = { nom: string | null; adresse: string };
export type VueMails =
  'boite' | 'suivis' | 'envoyes' | 'brouillons' | 'tous' | 'spam' | 'corbeille' | `l:${string}`;
export type FiltreMails = 'tous' | 'nonlus' | 'pj';
export type LigneMail = {
  id: string;
  objet: string | null;
  extrait: string;
  interlocuteurs: Adresse[];
  dernierDeMoi: boolean;
  moi: boolean;
  dernierLe: string;
  nbMessages: number;
  nonLu: boolean;
  suivi: boolean;
  enBoite: boolean;
  pieces: boolean;
  libelles: string[];
};
export type PageMails = { aRepondre: LigneMail[]; lignes: LigneMail[]; suite: string | null };
export type MessageMail = {
  id: string;
  de: Adresse | null;
  a: Adresse[];
  cc: Adresse[];
  recuLe: string;
  deMoi: boolean;
  brouillon: boolean;
  extrait: string;
  texte: string | null;
  html: string | null;
  tronque: boolean;
  pieces: { id: string; nom: string; type: string; taille: number; integree: boolean }[];
};
export type ConversationMail = {
  ligne: LigneMail;
  messages: MessageMail[];
  attendReponse: boolean;
  lien: string;
  contact: ContactConversation;
  // Ses derniers échanges, hors celui-ci.
  autres: LigneMail[];
};
export type ContactConversation =
  // `choisi` : à la main, plutôt que par son adresse.
  | { etat: 'connu'; id: string; nom: string; choisi: boolean }
  // Plusieurs fiches ont cette adresse.
  | { etat: 'plusieurs'; candidats: { id: string; nom: string; entreprise: string | null }[] }
  | { etat: 'inconnu'; nom: string | null; adresse: string; prenom: string; nomFamille: string }
  // Mail automatique, ou échange avec soi-même.
  | { etat: 'aucun' };
export type LibelleMail = {
  id: string;
  nom: string;
  fond: string | null;
  encre: string | null;
  entreprise: { id: string; nom: string } | null;
  nonLus: number;
  conversations: number;
};
export type ColonneMails = {
  nonLus: number;
  suivis: number;
  brouillons: number;
  libelles: LibelleMail[];
};
export type EtatBoite =
  | { etat: 'indisponible'; raison: 'espace' | 'connexion' }
  | { etat: 'a_copier'; adresse: string | null }
  | {
      etat: 'copie' | 'a_jour';
      adresse: string;
      copies: number;
      nonCopies: number;
      total: number;
      releveLe: string | null;
      erreur: string | null;
      aReconnecter: boolean;
    };
export type BoiteCopiee = Extract<EtatBoite, { copies: number }>;

const mails = (slug: string, suite = '') => `/api/i/${encodeURIComponent(slug)}/mails${suite}`;

export const fetchEtatBoite = (slug: string) => request<EtatBoite>(mails(slug, '/etat'));
export const copierBoite = (slug: string) =>
  request<EtatBoite>(mails(slug, '/boite'), { method: 'POST' });
// Relève la boîte tout de suite, sans attendre le passage de la minute.
export const actualiserBoite = (slug: string) =>
  request<EtatBoite>(mails(slug, '/actualiser'), { method: 'POST' });
// Efface la copie de l'OS, jamais la boîte.
export const effacerBoite = (slug: string) =>
  request<object>(mails(slug, '/boite'), { method: 'DELETE' });
export const fetchColonneMails = (slug: string) => request<ColonneMails>(mails(slug, '/colonne'));
export const fetchPageMails = (
  slug: string,
  o: { vue: VueMails; filtre?: FiltreMails; q?: string; suite?: string },
) => {
  const params = new URLSearchParams();
  for (const [cle, valeur] of Object.entries(o)) if (valeur) params.set(cle, valeur);
  return request<PageMails>(mails(slug, `?${params.toString()}`));
};

const conversation = (slug: string, id: string) =>
  mails(slug, `/conversations/${encodeURIComponent(id)}`);
export const fetchConversation = (slug: string, id: string) =>
  request<ConversationMail>(conversation(slug, id));
// `vuJusqua` : date du dernier mail vu, ou null pour annuler.
export const marquerSansReponse = (slug: string, id: string, vuJusqua: string | null) =>
  request<object>(`${conversation(slug, id)}/sans-reponse`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ vuJusqua }),
  });
// null : retour au choix automatique.
export const choisirContact = (slug: string, id: string, contactId: string | null) =>
  request<object>(`${conversation(slug, id)}/contact`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ contactId }),
  });
// Images placées dans le texte, par identifiant.
export const fetchImagesMail = (slug: string, id: string) =>
  request<Record<string, string>>(mails(slug, `/messages/${encodeURIComponent(id)}/images`));
export const adressePiece = (slug: string, id: string) =>
  mails(slug, `/pieces/${encodeURIComponent(id)}`);
