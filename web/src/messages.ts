import { request } from './api.js';

// Copie de la boîte mail (src/messages). Mêmes formes que côté serveur.
export type Adresse = { nom: string | null; adresse: string };
export type VueMails =
  | 'boite'
  | 'suivis'
  | 'attente'
  | 'envoyes'
  | 'brouillons'
  | 'tous'
  | 'spam'
  | 'corbeille'
  | `l:${string}`;
export type FiltreMails = 'tous' | 'nonlus' | 'pj';
export type LigneMail = {
  id: string;
  // L'espace dont la boîte a reçu la conversation : tout ce qu'on en fait s'adresse à lui.
  boite: string;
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
  spam: boolean;
  corbeille: boolean;
  // Date de retour d'une conversation mise en attente. Passée : elle est revenue.
  attente: string | null;
  // De quand date le brouillon qu'elle contient.
  brouillonLe: string | null;
  // L'heure qu'un client a confirmée, tant que le rendez-vous n'est pas dans l'agenda.
  aCreer: string | null;
  pieces: boolean;
  libelles: string[];
};
export type PageMails = {
  revenues: LigneMail[];
  aRepondre: LigneMail[];
  lignes: LigneMail[];
  suite: string | null;
};
export type GesteMail =
  | {
      geste:
        | 'archiver'
        | 'boite'
        | 'corbeille'
        | 'restaurer'
        | 'spam'
        | 'pas_spam'
        | 'lu'
        | 'non_lu'
        | 'suivre'
        | 'ne_plus_suivre';
    }
  // `horsBoite` : rangée dans le libellé, la conversation quitte la boîte.
  | { geste: 'libeller'; ajouter: string[]; retirer: string[]; horsBoite?: boolean }
  // null : la ramène tout de suite.
  | { geste: 'attente'; jusqua: string | null };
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
// Un client a donné son heure (src/messages/rdv-confirme.ts).
export type RdvConfirme = {
  debut: string;
  qui: string;
  // Ce que Marc a déjà à cette heure-là ; `libre` : rien, d'après son agenda.
  pris: string | null;
  libre: boolean;
  cree: { debut: string; visio: boolean; lien: 'envoye' | 'part' | 'non' } | null;
};
export type ConversationMail = {
  ligne: LigneMail;
  messages: MessageMail[];
  attendReponse: boolean;
  confirme: RdvConfirme | null;
  // Vers Gmail, tant que la boîte y est.
  lien: string | null;
  contact: ContactConversation;
  // Ses derniers échanges, hors celui-ci.
  autres: LigneMail[];
  // Écrits dans l'OS : en cours, en train de partir, ou partis et pas encore dans la copie.
  redactions: RedactionMail[];
  claude: ClaudeMail | null;
};
// Le dernier échange avec Claude au sujet de la conversation.
export type ClaudeMail = {
  enCours: boolean;
  consigne: string;
  // Ce qu'il dit au pilote.
  mot: string | null;
  erreur: string | null;
  // Le texte que le sien a remplacé.
  avant: string | null;
};
export type ModeRedaction = 'nouveau' | 'repondre' | 'tous' | 'transferer';
export type RedactionMail = {
  id: string;
  mode: ModeRedaction;
  conversation: string | null;
  // Mail auquel il répond, ou qu'il transfère.
  source: string | null;
  a: Adresse[];
  cc: Adresse[];
  cci: Adresse[];
  objet: string;
  corps: string;
  citation: string;
  signature: string | null;
  etat: 'brouillon' | 'a_envoyer' | 'envoi' | 'envoye' | 'echec' | 'a_verifier';
  envoyerLe: string | null;
  erreur: string | null;
  // Écrit par Claude, et pas encore retouché.
  claude: boolean;
  modifieLe: string;
  pieces: { id: string; nom: string; type: string; taille: number }[];
  // L'espace d'où il part.
  boite: string;
};
export type RetoucheMail = Partial<
  Pick<RedactionMail, 'a' | 'cc' | 'cci' | 'objet' | 'corps' | 'citation' | 'signature'>
>;
export type PersonneMail = Adresse & { entreprise: string | null };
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
  // Le groupe de la colonne où il se range.
  sectionId: string;
  nonLus: number;
  conversations: number;
};
// `role` : ce que l'OS y range de lui-même. « autres » ne se supprime pas.
export type SectionMail = {
  id: string;
  nom: string;
  pliee: boolean;
  role: 'clients' | 'autres' | 'archives' | null;
};
export type ColonneMails = {
  nonLus: number;
  suivis: number;
  attente: number;
  // Ceux de la boîte et ceux de l'OS.
  brouillons: number;
  sections: SectionMail[];
  libelles: LibelleMail[];
};
// Le passage de la copie, de Gmail à Infomaniak. null : rien à en dire.
export type EtatBascule =
  | null
  | { etat: 'possible' }
  | { etat: 'autre_adresse'; adresse: string }
  | { etat: 'en_cours'; vus: number }
  | { etat: 'finie'; retrouves: number; gardes: number; ranges: number; le: string };
export type EtatBoite =
  | { etat: 'indisponible'; raison: 'espace' | 'connexion' }
  // Une boîte est branchée, mais son fournisseur refuse l'accès.
  | { etat: 'indisponible'; raison: 'refus'; detail: string }
  // `accord` : la boîte est celle d'un client, qui doit être d'accord.
  | { etat: 'a_copier'; adresse: string | null; accord: boolean }
  | {
      etat: 'copie' | 'a_jour';
      adresse: string;
      copies: number;
      nonCopies: number;
      // Mails dont les pièces ne sont pas encore gardées dans l'OS ; null : il ne les garde pas.
      sansOriginal: number | null;
      // Mails restés chez Gmail au moment de la bascule.
      seulIci: number;
      total: number;
      releveLe: string | null;
      erreur: string | null;
      aReconnecter: boolean;
      // Archiver, jeter, libeller. `raison` : pourquoi non, ou pourquoi pas encore chez le
      // fournisseur ; `enAttente` : les mails qu'il n'a pas encore reçus.
      classement: { possible: boolean; raison: string | null; enAttente: number };
      // Un mail écrit ici peut vraiment partir.
      envoisReels: boolean;
      bascule: EtatBascule;
    };
export type BoiteCopiee = Extract<EtatBoite, { copies: number }>;
// Celle d'un client, montrée dans Mon activité.
export type AutreBoite = {
  slug: string;
  nom: string;
  couleur: string | null;
  etat: BoiteCopiee;
  colonne: ColonneMails;
};

const mails = (slug: string, suite = '') => `/api/i/${encodeURIComponent(slug)}/mails${suite}`;

export const fetchEtatBoite = (slug: string) => request<EtatBoite>(mails(slug, '/etat'));
export const copierBoite = (slug: string, accord: boolean) =>
  request<EtatBoite>(mails(slug, '/boite'), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ accord }),
  });
// `quandMeme` : même si les nouveaux mails n'arrivent pas encore chez Infomaniak.
export const basculerBoite = (slug: string, quandMeme: boolean) =>
  request<EtatBoite>(mails(slug, '/bascule'), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ quandMeme }),
  });
// Relève la boîte tout de suite, sans attendre le passage de la minute.
export const actualiserBoite = (slug: string) =>
  request<EtatBoite>(mails(slug, '/actualiser'), { method: 'POST' });
// Efface la copie de l'OS, jamais la boîte.
export const effacerBoite = (slug: string) =>
  request<object>(mails(slug, '/boite'), { method: 'DELETE' });
export const fetchColonneMails = (slug: string) => request<ColonneMails>(mails(slug, '/colonne'));
export const fetchAutresBoites = (slug: string) =>
  request<AutreBoite[]>(mails(slug, '/autres-boites'));
// Toutes les boîtes que cet espace montre, ou une seule.
export const fetchPageMails = (
  slug: string,
  o: {
    vue: VueMails;
    filtre?: FiltreMails;
    q?: string;
    suite?: string;
    boite?: string | undefined;
  },
) => {
  const params = new URLSearchParams();
  for (const [cle, valeur] of Object.entries(o)) if (valeur) params.set(cle, valeur);
  return request<PageMails>(mails(slug, `?${params.toString()}`));
};

// Classe des conversations entières, 200 à la fois. `lot` : de quoi annuler, pendant dix minutes.
export const GESTES_MAX = 200;
export const classerMails = (slug: string, ids: string[], geste: GesteMail) =>
  request<{ lot: string; faits: number }>(mails(slug, '/gestes'), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ids, ...geste }),
  });
export const annulerGeste = (slug: string, lot: string) =>
  request<object>(mails(slug, '/gestes/annuler'), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ lot }),
  });

export type FiltreMail = {
  id: string;
  // Une adresse, ou toute une société : « @acme.example ».
  de: string | null;
  objet: string | null;
  libelle: { id: string; nom: string } | null;
  horsBoite: boolean;
};
export type NouveauFiltreMail = {
  de: string | null;
  objet: string | null;
  libelleId: string | null;
  horsBoite: boolean;
  // Classe aussi les mails que la boîte a déjà.
  dejaRecus: boolean;
};
type ReglagesLibelle = {
  nom: string;
  fond: string | null;
  entrepriseId: string | null;
  sectionId: string;
};
const envoi = (method: string, corps: unknown): RequestInit => ({
  method,
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(corps),
});
const libelle = (slug: string, id: string) => mails(slug, `/libelles/${encodeURIComponent(id)}`);
export const creerLibelle = (
  slug: string,
  l: Pick<ReglagesLibelle, 'nom' | 'fond'> & Partial<ReglagesLibelle>,
) => request<{ id: string }>(mails(slug, '/libelles'), envoi('POST', l));
export const modifierLibelle = (slug: string, id: string, l: Partial<ReglagesLibelle>) =>
  request<object>(libelle(slug, id), envoi('PATCH', l));
// Ses mails restent, ici comme dans leur dossier au téléphone.
export const supprimerLibelle = (slug: string, id: string) =>
  request<object>(libelle(slug, id), { method: 'DELETE' });
const section = (slug: string, id: string) => mails(slug, `/sections/${encodeURIComponent(id)}`);
// `apres` : la section sous laquelle la placer.
export const creerSection = (slug: string, s: { nom: string; apres: string }) =>
  request<{ id: string }>(mails(slug, '/sections'), envoi('POST', s));
export const modifierSection = (
  slug: string,
  id: string,
  s: Partial<Pick<SectionMail, 'nom' | 'pliee'>>,
) => request<object>(section(slug, id), envoi('PATCH', s));
export const ordonnerSections = (slug: string, ids: string[]) =>
  request<object>(mails(slug, '/sections/ordre'), envoi('PUT', { ids }));
// Ses libellés passent sous « Autres ».
export const supprimerSection = (slug: string, id: string) =>
  request<object>(section(slug, id), { method: 'DELETE' });
export const fetchFiltres = (slug: string) => request<FiltreMail[]>(mails(slug, '/filtres'));
// D'après les libellés que les mails portent déjà.
export type FiltrePropose = {
  de: string;
  libelle: { id: string; nom: string };
  horsBoite: boolean;
  mails: number;
};
export const fetchFiltresProposes = (slug: string) =>
  request<FiltrePropose[]>(mails(slug, '/filtres/proposes'));
// Combien de conversations déjà reçues répondent à ce critère.
export const essayerFiltre = (slug: string, f: Pick<NouveauFiltreMail, 'de' | 'objet'>) =>
  request<{ conversations: number }>(mails(slug, '/filtres/essai'), envoi('POST', f));
// `lot` annule le filtre et ce qu'il a classé, comme pour un geste.
export const creerFiltre = (slug: string, f: NouveauFiltreMail) =>
  request<{ id: string; lot: string; faits: number }>(mails(slug, '/filtres'), envoi('POST', f));
export const supprimerFiltre = (slug: string, id: string) =>
  request<object>(mails(slug, `/filtres/${encodeURIComponent(id)}`), { method: 'DELETE' });

// La conversation d'un fil, tel que le reste de l'OS le connaît.
export const fetchFilMail = (slug: string, cle: string) =>
  request<{ id: string }>(mails(slug, `/fil?cle=${encodeURIComponent(cle)}`));
const conversation = (slug: string, id: string) =>
  mails(slug, `/conversations/${encodeURIComponent(id)}`);
type SansBoite<T> = Omit<T, 'boite'>;
const dans =
  (boite: string) =>
  <T extends object>(x: T): T & { boite: string } => ({ ...x, boite });
type ConversationLue = Omit<ConversationMail, 'ligne' | 'autres' | 'redactions'> & {
  ligne: SansBoite<LigneMail>;
  autres: SansBoite<LigneMail>[];
  redactions: SansBoite<RedactionMail>[];
};
export const fetchConversation = async (slug: string, id: string): Promise<ConversationMail> => {
  const c = await request<ConversationLue>(conversation(slug, id));
  return {
    ...c,
    ligne: dans(slug)(c.ligne),
    autres: c.autres.map(dans(slug)),
    redactions: c.redactions.map(dans(slug)),
  };
};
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

const redaction = (slug: string, id: string, suite = '') =>
  mails(slug, `/redactions/${encodeURIComponent(id)}${suite}`);
// Cet onglet, et la version du mail qu'il montre (`vu`) : le serveur refuse (409, `ailleurs`) d'écraser
// ce qu'un autre onglet ou le téléphone a écrit depuis. Pas de `randomUUID` : il manque en http.
const ECRAN = Array.from({ length: 3 }, () => Math.random().toString(36).slice(2, 10)).join('');
const depuis = (vu = '') => ({ 'x-ecran': ECRAN, 'x-vu': vu });
const json = (method: string, corps: unknown, vu?: string): RequestInit => ({
  method,
  headers: { 'content-type': 'application/json', ...depuis(vu) },
  body: JSON.stringify(corps),
});
// Au-delà, le navigateur refuse de finir un envoi après la fermeture de la page.
const LIMITE_KEEPALIVE = 60_000;

type EchangeClaude = { claude: ClaudeMail | null };
const claude = (slug: string, id: string) => `${conversation(slug, id)}/claude`;
export const fetchClaude = (slug: string, id: string) => request<EchangeClaude>(claude(slug, id));
export const demanderClaude = (slug: string, id: string, consigne: string) =>
  request<EchangeClaude>(claude(slug, id), json('POST', { consigne }));
// `attente` : le pilote n'attend plus. Une réponse déjà arrivée est alors rendue, pas effacée.
export const fermerClaude = (slug: string, id: string, attente = false) =>
  request<EchangeClaude>(`${claude(slug, id)}${attente ? '?attente=1' : ''}`, { method: 'DELETE' });
export const revenirAvantClaude = (slug: string, id: string) =>
  request<EchangeClaude>(`${claude(slug, id)}/avant`, { method: 'POST' });

const enRedaction = async (slug: string, suite: string, init?: RequestInit) =>
  dans(slug)(await request<SansBoite<RedactionMail>>(suite, init));
export const fetchRedactions = async (slug: string): Promise<RedactionMail[]> =>
  (await request<SansBoite<RedactionMail>[]>(mails(slug, '/redactions'))).map(dans(slug));
export const fetchRedaction = (slug: string, id: string) => enRedaction(slug, redaction(slug, id));
export const creerRedaction = (slug: string, mode: ModeRedaction, messageId?: string) =>
  enRedaction(slug, mails(slug, '/redactions'), json('POST', { mode, messageId }));
export const modifierRedaction = (slug: string, id: string, retouche: RetoucheMail, vu: string) => {
  const init = json('PATCH', retouche, vu);
  const keepalive = new Blob([init.body as string]).size < LIMITE_KEEPALIVE;
  return enRedaction(slug, redaction(slug, id), { ...init, keepalive });
};
// Un nouveau mail partira d'une autre boîte : elle le rend, sous un nouvel identifiant.
export const deplacerRedaction = (
  slug: string,
  id: string,
  { de, vers }: { de: string; vers: string },
  vu: string,
) =>
  enRedaction(
    vers,
    mails(slug, `/redactions/${encodeURIComponent(id)}/boite`),
    json('POST', { de, vers }, vu),
  );
export const supprimerRedaction = (slug: string, id: string) =>
  request<object>(redaction(slug, id), { method: 'DELETE', keepalive: true });
// Refusé si un autre écran y a écrit entre-temps.
export const retirerSiVide = (slug: string, id: string) =>
  request<object>(redaction(slug, id, '?vide=1'), { method: 'DELETE', keepalive: true });
// Refus 409 avec `aConfirmer` : un oubli probable, à redemander avec `malgre`.
export const envoyerRedaction = (
  slug: string,
  id: string,
  o: { le?: string; malgre?: boolean },
  vu: string,
) => enRedaction(slug, redaction(slug, id, '/envoi'), json('POST', o, vu));
export const annulerEnvoi = (slug: string, id: string) =>
  enRedaction(slug, redaction(slug, id, '/envoi'), { method: 'DELETE' });
// Après une coupure : le pilote a regardé dans sa boîte si le mail est parti.
export const trancherEnvoi = (slug: string, id: string, parti: boolean) =>
  enRedaction(slug, redaction(slug, id, '/parti'), json('POST', { parti }));
export const joindrePiece = (slug: string, id: string, fichier: File, vu: string) =>
  enRedaction(slug, redaction(slug, id, `/pieces?nom=${encodeURIComponent(fichier.name)}`), {
    method: 'POST',
    headers: {
      'content-type': 'application/octet-stream',
      'x-type': fichier.type,
      ...depuis(vu),
    },
    body: fichier,
  });
export const retirerPiece = (slug: string, id: string, piece: string, vu: string) =>
  enRedaction(slug, redaction(slug, id, `/pieces/${encodeURIComponent(piece)}`), {
    method: 'DELETE',
    headers: depuis(vu),
  });
export const chercherPersonnes = (slug: string, q: string) =>
  request<PersonneMail[]>(mails(slug, `/personnes?q=${encodeURIComponent(q)}`));
