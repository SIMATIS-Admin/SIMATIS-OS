import type {
  BoiteCopiee,
  ColonneMails,
  ConversationMail,
  LibelleMail,
  LigneMail,
  MessageMail,
} from '../../messages.js';

// Données fictives des tests de l'écran Mails.
export const ligneMail = (id: string, plus: Partial<LigneMail> = {}): LigneMail => ({
  id,
  objet: `Objet ${id}`,
  extrait: `Extrait ${id}`,
  interlocuteurs: [{ nom: 'Paul Fictif', adresse: 'paul@acme.example' }],
  dernierDeMoi: false,
  moi: false,
  dernierLe: '2026-12-01T09:00:00.000Z',
  nbMessages: 1,
  nonLu: false,
  suivi: false,
  enBoite: true,
  pieces: false,
  libelles: [],
  ...plus,
});
export const libelleMail = (
  id: string,
  nom: string,
  plus: Partial<LibelleMail> = {},
): LibelleMail => ({
  id,
  nom,
  fond: null,
  encre: null,
  entreprise: null,
  nonLus: 0,
  conversations: 0,
  ...plus,
});
export const boiteCopiee = (plus: Partial<BoiteCopiee> = {}): BoiteCopiee => ({
  etat: 'a_jour',
  adresse: 'moi@exemple.example',
  copies: 120,
  nonCopies: 0,
  total: 120,
  releveLe: new Date().toISOString(),
  erreur: null,
  aReconnecter: false,
  ...plus,
});
export const colonneMails = (plus: Partial<ColonneMails> = {}): ColonneMails => ({
  nonLus: 0,
  suivis: 0,
  brouillons: 0,
  libelles: [],
  ...plus,
});
export const messageMail = (id: string, plus: Partial<MessageMail> = {}): MessageMail => ({
  id,
  de: { nom: 'Paul Fictif', adresse: 'paul@acme.example' },
  a: [{ nom: 'Moi', adresse: 'moi@exemple.example' }],
  cc: [],
  recuLe: '2026-12-01T09:00:00.000Z',
  deMoi: false,
  brouillon: false,
  extrait: `Extrait ${id}`,
  texte: `Texte ${id}`,
  html: null,
  tronque: false,
  pieces: [],
  ...plus,
});
export const conversationMail = (plus: Partial<ConversationMail> = {}): ConversationMail => ({
  ligne: ligneMail('b', { objet: 'Étude du site' }),
  messages: [messageMail('m1')],
  attendReponse: false,
  lien: 'https://mail.google.com/mail/#all/f1',
  contact: { etat: 'aucun' },
  autres: [],
  ...plus,
});
