import type { LigneARanger } from './inbox.js';
import type { InstanceSummary } from './nav.js';

export type StatutCommercial = 'suspect' | 'prospect' | 'client';

export type Entreprise = {
  id: string;
  statut: StatutCommercial;
  nom: string;
  secteur: string | null;
  ville: string | null;
  taille: number | null;
  domaine: string | null;
  nbContacts: number;
  oppsOuvertes: number;
  montantOuvert: number;
  montantMensuelOuvert: number;
  prochaineActivite: string | null;
};

export type OppLigne = {
  id: string;
  titre: string;
  etape: string;
  montant: number | null;
  echeance: string | null;
  clos: 'gagne' | 'perdu' | null;
  motif: string | null;
};

export type FicheEntreprise = Omit<Entreprise, 'nbContacts'> & {
  contacts: { id: string; nom: string; fonction: string | null; role: string | null }[];
  opportunites: OppLigne[];
};

export type FicheContact = {
  id: string;
  nom: string;
  fonction: string | null;
  email: string | null;
  telephone: string | null;
  role: string | null;
  entreprise: { id: string; nom: string } | null;
  opportunites: OppLigne[];
  taches: { id: string; titre: string; canal: string; echeance: string | null }[];
};

export type Contact = {
  id: string;
  statut: StatutCommercial;
  nom: string;
  prenom?: string | null;
  nomFamille?: string | null;
  fonction: string | null;
  email: string | null;
  telephone: string | null;
  role: string | null;
  entreprise: string | null;
  entrepriseId: string | null;
  oppsOuvertes: number;
  prochaineActivite: string | null;
};

export type JournalEntry = {
  id: number;
  at: string;
  acteur: string;
  action: string;
  niveau: string | null;
};

export type LigneConsole = {
  id: string;
  at: string;
  source: 'journal' | 'routine' | 'conso';
  acteur: string;
  niveau: 'ok' | 'info' | 'attention' | 'erreur';
  texte: string;
  etiquette?: string;
};
export type ConsoleOS = { lignes: LigneConsole[]; enCours: boolean };

export type LimiteIA = { restant: number; reinitialiseLe: string };
export type FournisseurIA = {
  id: 'claude' | 'chatgpt';
  nom: string;
  etat: 'ok' | 'indisponible' | 'erreur';
  plan: string | null;
  fenetre5h: LimiteIA | null;
  hebdomadaire: LimiteIA | null;
};
export type LimitesIA = { actualiseLe: string | null; fournisseurs: FournisseurIA[] };

export type InstanceFiche = InstanceSummary & {
  statut: 'actif' | 'archive';
  ecrituresReelles: boolean;
  creeeLe: string;
};

export type PortefeuilleLigne = {
  slug: string;
  nom: string;
  type: InstanceSummary['type'];
  phase: InstanceSummary['phase'];
  aValider: number;
  tachesEnRetard: number | null;
  rdv7j: number | null;
  routinesActives: number | null;
};

// Erreur d'API : garde le statut et le corps, pour les refus qui appellent une réponse de l'écran
// (par exemple l'alerte du semestre du Test de VMA, code « semestre »).
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly corps: Record<string, unknown>,
  ) {
    super(message);
  }
}

export async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  const body = (await response.json().catch(() => ({}))) as { error?: string } & Record<
    string,
    unknown
  >;
  if (!response.ok) {
    throw new ApiError(body.error ?? `Erreur ${response.status} sur ${url}`, response.status, body);
  }
  return body as T;
}
const getJson = <T>(url: string) => request<T>(url);
const sendJson = <T>(method: 'PUT' | 'PATCH' | 'POST' | 'DELETE', url: string, payload: unknown) =>
  request<T>(url, {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  });

const inst = (slug: string, path: string) => `/api/i/${encodeURIComponent(slug)}/${path}`;

// Marketing : plan de communication et publications de la semaine.
export type ThemeMarketing = { nom: string; message: string; jour: number; mois: string[] };
export type PlanMarketing = {
  cible: string;
  objectif: string;
  debut: string;
  fin: string;
  themes: ThemeMarketing[];
};
export type GenreRetouche = 'raccourcir' | 'direct' | 'autre';
export type PublicationMarketing = {
  id: string;
  jour: string;
  theme: string;
  texte: string;
  sources: string[];
  aVerifier: string[];
  origine: 'claude' | 'importee';
  retouche: {
    statut: 'demandee' | 'prete' | 'echec';
    genre: GenreRetouche;
    base: string;
    propose?: string;
    erreur?: string;
  } | null;
  visuel: {
    format: 'phrase' | 'chiffre' | 'carrousel' | 'photo';
    titre: string;
    sousTitre?: string;
    pages?: string[];
  } | null;
  // Version de la photo du pilote, pour son adresse ; absente sans photo.
  photo: string | null;
  etat: 'publiee' | 'passee' | 'validee' | 'a_relire';
};
export type VueMarketing = {
  aujourdhui: string;
  semaine: string;
  plan: PlanMarketing | null;
  brouillon: PlanMarketing | null;
  planEchu: boolean;
  planARelire: boolean;
  enPreparation: boolean;
  publications: PublicationMarketing[];
};
const mkt = (slug: string, chemin = '') => inst(slug, `marketing${chemin}`);
export const fetchMarketing = (slug: string, semaine?: string) =>
  getJson<VueMarketing>(mkt(slug, semaine ? `?semaine=${semaine}` : ''));
export const sauverPlanMarketing = (slug: string, plan: PlanMarketing) =>
  sendJson('PUT', mkt(slug, '/plan'), plan);
export const adopterPlanMarketing = (slug: string) =>
  sendJson('POST', mkt(slug, '/plan/adopter'), {});
export const ecarterPlanMarketing = (slug: string) =>
  sendJson('DELETE', mkt(slug, '/plan/brouillon'), {});
export const preparerMarketing = (
  slug: string,
  demande: { semaine?: string; plan?: boolean; auto?: boolean },
) => sendJson('POST', mkt(slug, '/preparer'), demande);
export const modifierPublication = (
  slug: string,
  id: string,
  change: {
    texte?: string;
    publiee?: boolean;
    validee?: boolean;
    visuel?: NonNullable<PublicationMarketing['visuel']>;
  },
) => sendJson('PATCH', mkt(slug, `/publications/${id}`), change);
export const urlPhotoMarketing = (slug: string, id: string, version: string) =>
  mkt(slug, `/publications/${id}/photo?v=${version}`);
export const envoyerPhotoMarketing = (
  slug: string,
  id: string,
  photo: { typeMime: string; imageBase64: string },
) => sendJson('PUT', mkt(slug, `/publications/${id}/photo`), photo);
export const importerPublication = (
  slug: string,
  jour: string,
  corps: { texte: string; remplacer?: boolean },
) => sendJson('PUT', mkt(slug, `/publications/${jour}/import`), corps);
export const demanderRetouche = (slug: string, id: string, genre: GenreRetouche) =>
  sendJson('POST', mkt(slug, `/publications/${id}/retouche`), { genre });
export const appliquerRetouche = (slug: string, id: string) =>
  sendJson('POST', mkt(slug, `/publications/${id}/retouche/appliquer`), {});
export const ecarterRetouche = (slug: string, id: string) =>
  sendJson('DELETE', mkt(slug, `/publications/${id}/retouche`), {});

export type TypeReaction = 'aime' | 'commentaire' | 'message' | 'autre';
export type PublicationCitee = { id: string; jour: string; theme: string; extrait: string };
export type VueRetombees = {
  compteurs: { publications: number; personnes: number; auRadar: number; rdv: number };
  themes: { theme: string; publications: number; reactions: number; rdv: number }[];
  reactions: {
    id: string;
    prenom: string;
    nom: string;
    entreprise: string;
    type: TypeReaction;
    reagiLe: string;
    opportuniteId: string | null;
    rdv: boolean;
    publication: PublicationCitee;
  }[];
  publications: PublicationCitee[];
};
export type ReactionNotee = {
  publicationId: string;
  type: TypeReaction;
  prenom: string;
  nom: string;
  fonction: string;
  entreprise: string;
  lienLinkedin: string;
  note: string;
  contactId?: string;
};
export const fetchRetombees = (slug: string) => getJson<VueRetombees>(mkt(slug, '/retombees'));
export const noterReaction = (slug: string, reaction: ReactionNotee) =>
  sendJson('POST', mkt(slug, '/reactions'), reaction);
export const retirerReaction = (slug: string, id: string) =>
  sendJson('DELETE', mkt(slug, `/reactions/${id}`), {});
export const envoyerReactionAuRadar = (slug: string, id: string) =>
  sendJson('POST', mkt(slug, `/reactions/${id}/radar`), {});

// Supports : fichiers texte d'un dossier hors du dépôt, lus par le lecteur de l'OS.
export type DeckCours = {
  id: string;
  titre: string;
  soustitre: string;
  // Présentation permanente (SIMATIS, Diagnostic, Test VMA) : rangée à part, jamais supprimée.
  permanent: boolean;
  slides: number | null;
  duree: number | null;
};
export const fetchDecksCours = (slug: string) => getJson<DeckCours[]>(inst(slug, 'cours'));
export const urlFichierCours = (slug: string, deck: string, fichier: string) =>
  inst(slug, `cours/${encodeURIComponent(deck)}/${fichier}`);
export const supprimerSupportCours = async (slug: string, deck: string) => {
  const r = await fetch(inst(slug, `cours/${encodeURIComponent(deck)}`), { method: 'DELETE' });
  if (!r.ok) throw new Error('Suppression impossible');
};
export const fetchTexteCours = async (slug: string, deck: string, fichier: string) => {
  const r = await fetch(urlFichierCours(slug, deck, fichier));
  if (!r.ok) throw new Error(`${fichier} : fichier introuvable`);
  return r.text();
};

// Édition d'un fichier du support : la version lue accompagne l'enregistrement, qui échoue
// (409) si le fichier a changé entre-temps.
export const lireSourceCours = async (slug: string, deck: string, fichier: string) => {
  const r = await fetch(urlFichierCours(slug, deck, fichier));
  if (!r.ok) throw new Error(`${fichier} : fichier introuvable`);
  return { contenu: await r.text(), version: r.headers.get('x-version') ?? '' };
};
export const enregistrerSourceCours = async (
  slug: string,
  deck: string,
  fichier: string,
  contenu: string,
  version: string,
) => {
  const r = await fetch(urlFichierCours(slug, deck, fichier), {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ contenu, version }),
  });
  if (r.status === 409)
    throw new Error('Ce fichier a changé depuis son ouverture. Fermez l’édition et rouvrez-la.');
  if (!r.ok) throw new Error('Enregistrement impossible');
  return ((await r.json()) as { version: string }).version;
};

// Test de VMA : invitations envoyées par le site, résultats relevés (voir src/vma).
export type TestVmaType = 'premier' | 'essai';
export type TestVmaStatut = 'envoyee' | 'utilisee' | 'revoquee';
export type FreinVma = {
  n: number;
  titre: string;
  phrase: string;
  // v2.1 : estimation moyenne, réponse du dirigeant, pratique la plus avancée, par où commencer.
  // Méthode 3.0 : null quand l'enjeu n'est pas chiffré ; `nature` dit s'il s'agit d'un gain, d'une perte évitée ou d'un revenu sécurisé.
  enjeu?: number | null;
  nature?: string;
  reponse?: string;
  cible?: string;
  debut?: string[];
  signe?: string;
};
// Méthode 3.3 : le résultat en trois questions, préparé par le site (mêmes phrases que la page et le mail).
export type FreinSyntheseVma = {
  k: string;
  n: number;
  label: string;
  titre: string;
  phrase: string;
  nature: string;
  enjeu: number | null;
  hypothese: string;
  reponse?: string;
  cible?: string;
  debut?: string[];
  signe?: string;
};
export type SyntheseVma = {
  questions: string[];
  verdict: { cle: string; titre: string; phrase: string; points: string[]; remarques: string[] };
  vmaLigne: string | null;
  pratiques: { auMax: number; total: number; titre: string; forces: string[] };
  freins: FreinSyntheseVma[];
  autres: FreinSyntheseVma[];
  gainMensuel: number;
  texteFreins: string;
  texteAutres: string | null;
  noteMontants: string;
  action: { titre: string; label: string; debut: string[]; signe?: string; sous: string } | null;
  appel: string;
  libelles: Record<string, string>;
};
// Réponses saisies (méthode 3) : chiffres, chiffres estimés, notes des pratiques, ambition, profil.
export type ReponsesVma = {
  periode?: number;
  profil?: {
    anciennete?: number | null;
    effectif?: number | null;
    vendeurs?: number | string | null;
    parcours?: string | null;
  } | null;
  ambition?: {
    caActuel?: number;
    caVise?: number;
    echeance?: number;
    partEngageeVisee?: number | null;
  };
  chiffres?: Record<string, number | null>;
  estimes?: Record<string, boolean>;
  freins?: Record<string, number>;
  freinsEcartes?: string[];
  ecartes?: string[];
};
export type TestVma = {
  reponses?: ReponsesVma | null;
  contactId?: string | null;
  opportuniteId?: string | null;
  id: string;
  entrepriseId: string | null;
  entrepriseNom: string;
  contactNom: string | null;
  contactEmail: string | null;
  // Registre des mails (vouvoiement par défaut) et suivi des envois.
  tutoiement: boolean;
  envoyeeLe: string | null;
  relances: { le: string; origine: 'manuelle' | 'auto' }[];
  echecEnvoi: string | null;
  // Relevés du site : première ouverture du mail (indicatif) et du lien.
  mailOuvertLe: string | null;
  lienOuvertLe: string | null;
  type: TestVmaType;
  statut: TestVmaStatut;
  lien: string;
  expireLe: string;
  creeLe: string;
  recueLe: string | null;
  // Durée du test en secondes (chrono du site) ; null avant le test pas à pas.
  dureeS: number | null;
  version: string | null;
  // Écran du dirigeant (ce qu'il a vu) : seulement après l'envoi.
  resultat: {
    entreprise: string;
    // Méthode 3.0 : trois catégories de revenus, flux séparés, deux conclusions (voir le cadrage du site).
    methode?: string;
    periode?: number;
    caMensuel?: { total: number; regulier: number; engage: number; ponctuel: number };
    tauxObserve?: number | null;
    objectif?: {
      caMensuel: number;
      echeance: number;
      partEngageeVisee: number | null;
      montantEngageMensuel: number | null;
    };
    projection?: {
      ca: number;
      caAvecReconduction: number | null;
      engage: number;
      engageAvecReconduction: number | null;
      echu: number;
    };
    conclusionCa?: {
      statut: string;
      manque: string[];
      ecart: number;
      ecartAvecReconduction: number | null;
      ecartPct: number | null;
    };
    composition?: { statut: string; partVisee?: number; cible?: number; partActuelle?: number };
    alertes?: ({ code: string } & Record<string, unknown>)[];
    synthese?: SyntheseVma;
    vma: number | null;
    mesurable: boolean;
    statut: string;
    tenue: string;
    allureVisee: number;
    echeance: number;
    niveau: { cle: string; label: string; phrase: string };
    ecart: number | null;
    // Socle récurrent par mois (null sans récurrent) et allure actuelle = VMA + récurrent (v0.2).
    recurrent?: number | null;
    allureActuelle?: number;
    // v2.0 (module Portefeuille) : allure et socle à l'échéance si rien ne change ; l'écart se lit alors sur elle.
    trajectoire?: number | null;
    socleEcheance?: number | null;
    pastille?: string;
    // v2.3 (parcours Lancement) : VMA prévue faute de devis, résultat sur peu de devis, parcours suivi.
    previsionnel?: boolean;
    indicatif?: boolean;
    parcours?: string;
    ecartPct?: number | null;
    freins: FreinVma[];
    // v2.2 (mode portefeuille) : le dirigeant lit deux listes, conquête et portefeuille, avec l'écart de chacune.
    modePortefeuille?: boolean;
    freinsConquete?: FreinVma[];
    freinsPortefeuille?: FreinVma[];
    spotCible?: number | null;
    spotEcheance?: number | null;
    ecartSpot?: number | null;
    recurrentCible?: number | null;
    ecartRecurrent?: number | null;
    partRecActuelle?: number | null;
    partRecVisee?: number | null;
    // Libellés et définitions tels que le dirigeant les a lus (absents des résultats anciens).
    textes?: Record<string, string>;
  } | null;
  // Calcul complet, pour la fiche de Marc (gains et blocs inclus) : jamais montré au dirigeant.
  calcul: {
    vma?: number;
    statut?: string;
    recurrent?: number;
    recurrentEstime?: boolean;
    allureActuelle?: number;
    partRecurrent?: number | null;
    ratioAllure?: number | null;
    potentiel?: number;
    // v2.0 : potentiel de la seule VMA, et dynamique du portefeuille (taux annuels).
    potentielVma?: number;
    // Méthode 3.0 : CA mensuel par catégorie, ce qui manque pour conclure, rapport des montants.
    caMensuel?: number;
    regulier?: number;
    engage?: number;
    ponctuel?: number;
    manque?: string[];
    tauxObserve?: number | null;
    ecartReference?: number | null;
    trajectoire?: number;
    socleEcheance?: number;
    partRec?: number;
    attrition?: number;
    developpement?: number;
    niveau?: { cle: string; part?: number; parAn?: number };
    freins?: {
      n: number;
      label: string;
      note: number;
      // Absents (méthode 3.0) pour les freins sur les clients réguliers et les contrats : aucun coefficient.
      gainMax?: number | null;
      gainRestant?: number | null;
      bloc: string;
      moteur?: string;
      effet?: string;
      nature?: string;
      // Gain d'allure à l'échéance si ce frein seul était levé (v2.0) ; null en méthode 3.0 quand il n'est pas chiffré.
      impact?: number | null;
    }[];
  } | null;
};
export type NouveauTestVma = {
  entrepriseId?: string | null;
  entrepriseNom: string;
  type: TestVmaType;
  contactNom?: string | null;
  contactEmail?: string | null;
  tutoiement?: boolean;
  // Confirmation de Marc à l'alerte du semestre.
  confirmerSemestre?: boolean;
};

export type ContactVma = TestVma & {
  contactId: string | null;
  contactPrenom: string | null;
  contactNomFamille: string | null;
  contactPoste: string | null;
  contactTelephone: string | null;
  origine: 'inscription' | 'invitation';
  consentement: { accepteLe: string; version: string; texte: string; retireLe?: string } | null;
  contactLie: {
    id: string;
    nom: string;
    email: string | null;
    fonction: string | null;
    telephone: string | null;
    source: string;
  } | null;
  entrepriseLiee: { id: string; nom: string; source: string } | null;
};
export const fetchContactsVma = (slug: string) => getJson<ContactVma[]>(inst(slug, 'vma/contacts'));
export const creerLienProspectionVma = (slug: string) =>
  sendJson<{ lien: string; expireLe: string }>('POST', inst(slug, 'vma/liens-prospection'), {});
export const rattacherVma = (
  slug: string,
  id: string,
  choix: { entrepriseId?: string | null; contactId?: string | null; opportuniteId?: string | null },
) => sendJson<{ ok: true }>('PATCH', inst(slug, `vma/tests/${encodeURIComponent(id)}/crm`), choix);
export const retirerAccordVma = (slug: string, id: string) =>
  sendJson<{ ok: true }>(
    'POST',
    inst(slug, `vma/tests/${encodeURIComponent(id)}/retirer-accord`),
    {},
  );

export const fetchTestsVma = (slug: string) => getJson<TestVma[]>(inst(slug, 'vma/tests'));
// Le mail d'invitation part à la création quand une adresse est donnée : null sans adresse.
export type EnvoiInvitation = { statut: 'envoye' | 'simule' | 'echec'; raison?: string };
export type TestVmaCree = TestVma & { envoi: EnvoiInvitation | null };
export const creerTestVma = (slug: string, nouveau: NouveauTestVma) =>
  sendJson<TestVmaCree>('POST', inst(slug, 'vma/tests'), nouveau);
export const relancerTestVma = (slug: string, id: string, tutoiement: boolean) =>
  sendJson<TestVmaCree>('POST', inst(slug, `vma/tests/${encodeURIComponent(id)}/relancer`), {
    tutoiement,
  });
export const revoquerTestVma = (slug: string, id: string) =>
  sendJson<TestVma>('POST', inst(slug, `vma/tests/${encodeURIComponent(id)}/revoquer`), {});

// Espace testeur du Test de VMA : le site ouvre une session de 12 h, rien n'est gardé dans l'OS.
export const ouvrirEspaceTesteurVma = (slug: string) =>
  sendJson<{ lien: string; expireLe: string }>('POST', inst(slug, 'vma/testeur'), {});

export const supprimerTestVma = (slug: string, id: string) =>
  sendJson<{ ok: true }>('DELETE', inst(slug, `vma/tests/${encodeURIComponent(id)}`), {});

export const fetchJournal = (slug: string) => getJson<JournalEntry[]>(inst(slug, 'journal'));
export type EspaceCerveau = 'simatis' | 'partage';
export const fetchCarteCerveau = (slug: string, espace: EspaceCerveau = 'simatis') =>
  getJson<import('./cerveau.js').CarteCerveau | null>(
    `${inst(slug, 'cerveau/carte')}?espace=${espace}`,
  );
export type OperationCerveau =
  | { espace?: EspaceCerveau; type: 'lire'; chemin: string }
  | { espace?: EspaceCerveau; type: 'ecrire'; chemin: string; contenu: string; empreinte: string }
  | { espace?: EspaceCerveau; type: 'ajouter'; titre: string; texte: string; concerne?: 'os' }
  | {
      espace: 'partage';
      type: 'message';
      genre: 'question' | 'reponse' | 'info';
      sujet: string;
      corps: string;
      enReponseA?: string;
    }
  | { espace: 'partage'; type: 'actualiser' }
  | { espace: 'partage'; type: 'chercher'; requete: string }
  | { espace: 'partage'; type: 'lire_messages'; chemins: string[] }
  | { espace: 'partage'; type: 'telecharger'; chemin: string };
// Lire, enregistrer une note, ajouter une idée, déposer un message : exécuté sur le dossier du Drive
// (SIMATIS) ou dans l'espace partagé kDrive (Alpes IA).
export const operationCerveau = (slug: string, operation: OperationCerveau) =>
  sendJson<{
    chemin?: string;
    contenu?: string;
    empreinte?: string;
    lectureSeule?: string | null;
    resultats?: { chemin: string; extraits: string[] }[];
    textes?: Record<string, string>;
    base64?: string;
  }>('POST', inst(slug, 'cerveau/operations'), operation);
export const fetchConsole = (slug: string) => getJson<ConsoleOS>(inst(slug, 'console'));
export const fetchLimitesIA = () => getJson<LimitesIA>('/api/limites-ia');
export const fetchInstanceFiche = (slug: string) => getJson<InstanceFiche>(inst(slug, 'instance'));
export const renameInstance = (slug: string, nom: string) =>
  sendJson<InstanceSummary>('PATCH', inst(slug, 'instance'), { nom });
export const changerPhase = (slug: string, phase: 'closing' | 'en_cours') =>
  sendJson<InstanceSummary>('PUT', inst(slug, 'phase'), { phase });
export const creerProspect = (nom: string) =>
  sendJson<InstanceSummary>('POST', '/api/prospects', { nom });
export const reinitialiserDemo = (slug: string) =>
  sendJson<{ ok: true }>('POST', inst(slug, 'demo/reinitialiser'), {});
export const convertirProspect = (slug: string, crm: 'hubspot' | null) =>
  sendJson<InstanceSummary>('POST', inst(slug, 'convertir'), { crm });
export const creerMandatDepuisAffaire = (slug: string, id: string, crm: 'hubspot' | null) =>
  sendJson<InstanceSummary>('POST', inst(slug, `opportunites/${id}/mandat`), { crm });
export const lierMandat = (slug: string, id: string, mandat: string) =>
  sendJson<InstanceSummary>('POST', inst(slug, `opportunites/${id}/mandat/lier`), {
    slug: mandat,
  });
export const fetchPortefeuille = () => getJson<PortefeuilleLigne[]>('/api/portefeuille');
export const fetchFavoris = async () =>
  (await getJson<{ favoris: string[] }>('/api/preferences')).favoris;
export const saveFavoris = async (favoris: string[]) =>
  (await sendJson<{ favoris: string[] }>('PUT', '/api/preferences', { favoris })).favoris;

export const fetchInstances = () => getJson<InstanceSummary[]>('/api/instances');

export const fetchEntreprises = (slug: string, q: string) =>
  getJson<Entreprise[]>(
    `/api/i/${encodeURIComponent(slug)}/entreprises?q=${encodeURIComponent(q)}`,
  );

export type SuspectBase = {
  id: string;
  nom: string;
  entreprise: string;
  fonction: string | null;
  email: string | null;
  telephone: string | null;
};
export const fetchSuspectsBase = (slug: string, q: string) =>
  getJson<SuspectBase[]>(
    `/api/i/${encodeURIComponent(slug)}/base/suspects?q=${encodeURIComponent(q)}`,
  );

export type FicheRadar = {
  id: string;
  entreprise: string;
  nom: string;
  fonction: string | null;
  nbContacts: number;
  dernierContactLe: string | null;
  // Étiquettes de la fiche, dont celle de l'ICP d'où elle vient.
  tags: string[];
  // Date à partir de laquelle la touche suivante de la séquence peut partir ; null si aucune.
  prochaineRelanceLe: string | null;
};
export type ColonneRadar = { total: number; fiches: FicheRadar[] };
export type AffaireRadar = {
  id: string;
  titre: string;
  entreprise: string | null;
  contact: string | null;
};
export type EtatRadar = {
  aEnrichir: ColonneRadar;
  prets: ColonneRadar;
  contactes: ColonneRadar;
  ontRepondu: ColonneRadar;
  // Affaires ouvertes sans rendez-vous que la messagerie range au Radar : écrites sans réponse
  // (« Contactés ») ou qui ont répondu (« Ont répondu »).
  reprise: Record<'contactes' | 'ontRepondu', { total: number; fiches: AffaireRadar[] }>;
  rdvAccepte: {
    total: number;
    fiches: {
      id: string;
      nom: string;
      entreprise: string | null;
      fonction: string | null;
      oppsOuvertes: number;
    }[];
  };
};
export type ChampCiblage = { cle: string; valeur: string };
// Un ICP de l'Atelier avec son persona et la demande de recherche composée à partir d'eux.
export type CiblageAtelier = {
  atelierId: string;
  atelierTitre: string;
  entreprise: string | null;
  code: string;
  nom: string;
  offre: string;
  icp: ChampCiblage[];
  persona: ChampCiblage[];
  demande: string;
};
export const fetchCiblages = (slug: string) =>
  getJson<CiblageAtelier[]>(inst(slug, 'ateliers-strategie/ciblages'));
export type SequenceFroid = { delais: number[]; cumul: number[] };
export const fetchSequence = (slug: string) =>
  getJson<SequenceFroid>(inst(slug, 'prospection/sequence'));
export const enregistrerSequence = (slug: string, delais: number[]) =>
  sendJson<SequenceFroid>('PUT', inst(slug, 'prospection/sequence'), { delais });
export type ModeFacturation = 'spot' | 'recurrent';
export const creerAffaireContact = (
  slug: string,
  contactId: string,
  saisie: { montant: number; modeFacturation?: ModeFacturation },
) =>
  sendJson<{ id?: string; simulation?: boolean; message?: string }>(
    'POST',
    inst(slug, `contacts/${encodeURIComponent(contactId)}/affaire`),
    saisie,
  );
// Montant proposé pour une nouvelle affaire (panier ou abonnement moyen) ; null sans historique.
export const fetchMontantPropose = (slug: string, mode: ModeFacturation) =>
  getJson<{ montant: number | null }>(inst(slug, `pipeline/montant-propose?mode=${mode}`)).then(
    (r) => (typeof r.montant === 'number' ? r.montant : null),
  );
export type EntreeRadarInput = {
  prenom?: string;
  nom: string;
  entreprise?: string;
  email?: string;
  fonction?: string;
  lienLinkedin?: string;
  origine?: string;
  canal: 'Téléphone' | 'LinkedIn' | 'E-mail' | 'À préciser' | 'SalesNav';
  etape?: 0 | 1 | 2 | 3;
  note?: string;
  contactId?: string;
  montant: number;
};
export const ajouterAuRadar = (slug: string, input: EntreeRadarInput) =>
  sendJson<{ id?: string; contactId?: string; simulation?: boolean; message?: string }>(
    'POST',
    inst(slug, 'radar/entrees'),
    input,
  );
export const fetchRadar = (slug: string) => getJson<EtatRadar>(inst(slug, 'radar'));

export const fetchContacts = (slug: string, q: string) =>
  getJson<Contact[]>(`/api/i/${encodeURIComponent(slug)}/contacts?q=${encodeURIComponent(q)}`);

export type NoteAutisLiee = { id: string; titre: string; creeLe: string; synthese: boolean };
export const fetchNotesAutis = (kind: 'entreprise' | 'contact', id: string) =>
  getJson<NoteAutisLiee[]>(`/api/autis/fiches/${kind}/${encodeURIComponent(id)}/notes`);

export const fetchEntreprise = (slug: string, id: string) =>
  getJson<FicheEntreprise>(inst(slug, `entreprises/${encodeURIComponent(id)}`));
export const fetchContact = (slug: string, id: string) =>
  getJson<FicheContact>(inst(slug, `contacts/${encodeURIComponent(id)}`));
export const createEntreprise = (
  slug: string,
  input: { nom: string; secteur?: string; ville?: string; lierA?: RefFiche },
) =>
  sendJson<{ id: string; avertissement?: string; message?: string }>(
    'POST',
    inst(slug, 'entreprises'),
    input,
  );
export const createContact = (
  slug: string,
  input: {
    // Au moins un des trois ; un seul champ reste accepté.
    nom?: string;
    prenom?: string;
    nomFamille?: string;
    fonction?: string;
    email?: string;
    telephone?: string;
    entrepriseId?: string | null;
    lierA?: RefFiche;
  },
) =>
  sendJson<{ id: string; avertissement?: string; message?: string }>(
    'POST',
    inst(slug, 'contacts'),
    input,
  );

export type ReglagesCrm = {
  frequence?: '5min' | '15min' | '1h' | '3h' | '1j' | 'manuel';
  sens?: 'deux_sens' | 'lecture';
  objets?: string[];
  champsExclus?: string[];
  domainesExclus?: string[];
};

export type ConnexionInfo = {
  kind: 'crm' | 'messagerie' | 'agenda';
  fournisseur: string;
  etat: 'ok' | 'non_configuree' | 'erreur';
  reglages: ReglagesCrm & Record<string, unknown>;
  derniereSynchro: string | null;
  derniereErreur: string | null;
  secret: { nom: string; present: boolean } | null;
  degrade?: boolean;
};

export type ConnexionsReponse = {
  connexions: ConnexionInfo[];
  options: { objets: string[]; champs: { cle: string; libelle: string }[] };
  googleClientDisponible: boolean;
  googleDriveManquant: boolean;
  secondeBoite: boolean;
  // Infomaniak est branché, et l'on peut encore reprendre Gmail.
  retourGmail: boolean;
  ecrituresReelles: boolean;
};

export const fetchConnexions = (slug: string) =>
  getJson<ConnexionsReponse>(inst(slug, 'connexions'));
export const saveReglagesCrm = (slug: string, reglages: ReglagesCrm) =>
  sendJson<{ reglages: ReglagesCrm }>('PATCH', inst(slug, 'connexions/crm'), reglages);
export const saveReglages = (
  slug: string,
  kind: 'messagerie' | 'agenda',
  reglages: Record<string, unknown>,
) =>
  sendJson<{ reglages: Record<string, unknown> }>(
    'PATCH',
    inst(slug, `connexions/${kind}`),
    reglages,
  );
// Paramètres > Partenaires : OS partenaires reliés par le relais d'agents (src/partenaires).
export type ObjetCrm = 'entreprise' | 'contact' | 'affaire' | 'tache' | 'rendez_vous' | 'activite';
export type Voit = { objets: ObjetCrm[]; champsExclus: string[]; qualification: boolean };
export type ModeConnexion = 'partenaire' | 'client';
export type PartenaireVue = {
  id: string;
  nom: string;
  connecteDepuis: string;
  niveau: 'L0' | 'L1' | 'L2' | 'L3';
  voit: Voit;
  statut: 'active' | 'coupee';
  coupeeAt: string | null;
  synchroAt: string | null;
  mode: ModeConnexion;
  // Client connection: the pilot agreed that the records already here may leave.
  envoiConfirme: boolean;
  // Records of the instance that would leave once the pilot agrees, by object.
  fichesLocales: Partial<Record<ObjetCrm, number>>;
};
export type MissionVue = {
  id: string;
  sens: 'envoyee' | 'recue';
  titre: string;
  partenaire: string;
  etat: string;
  dernierMessage: string | null;
  creeeLe: string;
  majLe: string;
};
export type InvitationVue = {
  id: string;
  lien: string;
  email: string | null;
  mode: ModeConnexion;
  creeeLe: string;
  expireLe: string;
};
export type PartenairesReponse = {
  actif: boolean;
  porteuse: boolean;
  ecrituresReelles: boolean;
  inscrit: boolean;
  peutInviter: boolean;
  objets: ObjetCrm[];
  champsExcluables: { cle: string; libelle: string }[];
  niveaux: { id: PartenaireVue['niveau']; libelle: string }[];
  gardeFous: string[];
  partenaires: PartenaireVue[];
  invitations: InvitationVue[];
  missions: MissionVue[];
};
export const fetchPartenaires = (slug: string) =>
  getJson<PartenairesReponse>(inst(slug, 'partenaires'));
export const inviterPartenaire = (slug: string, email: string, mode: ModeConnexion) =>
  sendJson<{ invitation: InvitationVue }>('POST', inst(slug, 'partenaires/invitations'), {
    email,
    mode,
  });
export const confirmerEnvoiPartenaire = (slug: string, id: string) =>
  sendJson<{ ok: true }>('POST', inst(slug, `partenaires/${id}/confirmer-envoi`), {});
export const rejoindrePartenaire = (slug: string, lien: string) =>
  sendJson<{ partenaire: PartenaireVue }>('POST', inst(slug, 'partenaires/rejoindre'), { lien });
export const reglerPartenaire = (
  slug: string,
  id: string,
  reglages: { niveau?: PartenaireVue['niveau']; voit?: Voit },
) =>
  sendJson<{ partenaire: PartenaireVue }>(
    'PATCH',
    inst(slug, `partenaires/${encodeURIComponent(id)}`),
    reglages,
  );
export const couperPartenaire = (slug: string, id: string) =>
  sendJson<{ partenaire: PartenaireVue }>(
    'DELETE',
    inst(slug, `partenaires/${encodeURIComponent(id)}`),
    {},
  );
export const brancherHubspot = (
  slug: string,
  token: string,
  mode: 'standard' | 'degrade' = 'standard',
) => sendJson<{ ok: true }>('POST', inst(slug, 'connexions/hubspot'), { token, mode });
export const brancherInfomaniak = (slug: string, email: string, motDePasse: string) =>
  sendJson<{ ok: true }>('POST', inst(slug, 'connexions/infomaniak'), { email, motDePasse });
export const revenirGmail = (slug: string) =>
  sendJson<{ ok: true }>('POST', inst(slug, 'connexions/messagerie/gmail'), {});
export const brancherAgendaInfomaniak = (slug: string, identifiant: string, motDePasse: string) =>
  sendJson<{ ok: true }>('POST', inst(slug, 'connexions/infomaniak-agenda'), {
    identifiant,
    motDePasse,
  });
export const revenirAgendaGoogle = (slug: string) =>
  sendJson<{ ok: true }>('POST', inst(slug, 'connexions/agenda/google'), {});
export type ApercuMessagerie = {
  compte: string;
  jours: number;
  fils: number;
  brouillons: number;
  derniers: { de: string | null; objet: string | null; date: string | null }[];
};
export const testerMessagerie = (slug: string) =>
  sendJson<ApercuMessagerie>('POST', inst(slug, 'connexions/messagerie/apercu'), {});
export const enregistrerSecretGoogle = (secret: string) =>
  sendJson<{ ok: true }>('PUT', '/api/google/secret', { secret });
export const demarrerGoogle = (slug: string) =>
  sendJson<{ url: string }>('POST', inst(slug, 'connexions/google/start'), {});
export const demarrerGoogleLecture = (slug: string) =>
  sendJson<{ url: string }>('POST', inst(slug, 'connexions/google/start-lecture'), {});
export const syncConnexion = (slug: string, kind: string) =>
  sendJson<{ lus: number; crees: number; maj: number }>(
    'POST',
    inst(slug, `connexions/${encodeURIComponent(kind)}/sync`),
    {},
  );

export type Qualification = {
  besoin: number;
  decideur: number;
  budget: number;
  timing: number;
  engagement: number;
};

export type PipelineOpp = {
  id: string;
  titre: string;
  etape: string;
  clos: 'gagne' | 'perdu' | null;
  motif: string | null;
  montant: number | null;
  modeFacturation: 'spot' | 'recurrent';
  dureeEngagementMois: number;
  taciteReconduction: boolean;
  debutEngagement: string | null;
  probabiliteManuelle: number | null;
  echeance: string | null;
  qualification: Qualification | null;
  potentiel: string | null;
  faisabilite: string | null;
  prochaineEtape: string | null;
  entreprise: string | null;
  contact: string | null;
  derniereActivite: string | null;
  prochaine: { echeance: string; enRetard: boolean } | null;
  joursInactif: number | null;
  // Ouverte sans aucun rendez-vous : une personne encore en prospection, suivie aussi dans le Radar.
  sansRdv: boolean;
  // Sans rendez-vous ni diagnostic, et déjà approchée (mail, tâche faite) : suivie dans le Radar
  // (sans réponse, ou a répondu), plus au Pipeline. null : aucune activité, rendez-vous ou diagnostic.
  // Diagnostic réalisé : l'affaire est affichée au moins en Qualification ; etapeCrm garde alors
  // l'étape du CRM quand elle est plus basse.
  diagnostic: boolean;
  etapeCrm: string | null;
  radar: 'a_contacter' | 'sans_reponse' | 'repondu' | null;
  tentatives?: number;
  canalRadar?: string | null;
  origineCommerciale?: string | null;
  radarEtapeManuelle: number | null;
  radarEtapesDates: Record<string, string>;
  creeLe: string;
  // Prochain rendez-vous commercial lié à l'affaire, à son contact ou à son entreprise.
  prochainRdv: string | null;
};

export type Pipeline = {
  contactsARattacher?: {
    id: string;
    entreprise: string;
    nom: string;
    linkedin: string | null;
    provenance: string;
    statut: string;
  }[];
  source: 'natif' | 'hubspot';
  ecrit: boolean;
  derniereSynchro: string | null;
  etapes: { id: string; label: string; probabilite?: number | null }[];
  conversions: (number | null)[];
  inactiviteJours: number;
  opportunites: PipelineOpp[];
};
export const createOpportunite = (
  slug: string,
  input: {
    titre: string;
    etape: string;
    montant: number;
    modeFacturation: 'spot' | 'recurrent';
    dureeEngagementMois: number;
    taciteReconduction: boolean;
    echeance: string | null;
    entrepriseId: string | null;
    contactId: string | null;
    lierA?: RefFiche;
  },
) => sendJson<PipelineOpp | SimulationTache>('POST', inst(slug, 'opportunites'), input);
export const saveReglagesPipeline = (slug: string, inactiviteJours: number) =>
  sendJson<{ inactiviteJours: number }>('PATCH', inst(slug, 'pipeline/reglages'), {
    inactiviteJours,
  });

export type Changement =
  { etape: string } | { clos: 'gagne' | 'perdu'; motif?: string | null } | { rouvrir: true };

export const fetchPipeline = (slug: string) => getJson<Pipeline>(inst(slug, 'pipeline'));
// Lecture de la messagerie qui range au Radar les affaires sans rendez-vous.
export type LectureEchanges = {
  etat: 'en_cours' | 'termine' | 'echec' | 'jamais';
  derniereLecture: string | null;
  contacts?: number;
  erreur?: string;
  lancee?: boolean;
};
export const fetchLectureEchanges = (slug: string) =>
  getJson<LectureEchanges>(inst(slug, 'pipeline/echanges'));
export const lancerLectureEchanges = (slug: string, force = false) =>
  sendJson<LectureEchanges>('POST', inst(slug, 'pipeline/echanges'), { force });
export const changeOpportunite = (slug: string, id: string, change: Changement) =>
  sendJson<{ opportunite: PipelineOpp; simulation: boolean }>(
    'PATCH',
    inst(slug, `opportunites/${encodeURIComponent(id)}`),
    change,
  );

export type Compte = { email: number; appel: number; autre: number; total: number };
export type Brief = {
  source: 'hubspot' | 'natif';
  aFaire: { retard: number; jour: Compte };
  rdv: { debut: string; fin: string; titre: string; lieu: string | null; journee: boolean }[];
  rdvEtat: 'ok' | 'non_configure' | 'erreur';
  rdvErreur?: string;
  realisees: {
    veille: Compte & { jour: string };
    semaine: Compte;
    mois: Compte;
    aujourdhui: Compte;
  };
  // Meetings held over the same periods; null when the agenda could not be read.
  rdvTenus: { veille: number; semaine: number; mois: number } | null;
};

export type PropositionItem = {
  id: string;
  // email.brouillon, crm.tache, note.second_cerveau, or a type added later.
  type: string;
  contenu: Record<string, unknown>;
  auteur: string;
  statut: 'proposee' | 'validee' | 'modifiee' | 'ecartee' | 'appliquee' | 'echec';
  niveau: string;
  decidePar: string | null;
  resultat: unknown;
  createdAt: string;
  action: string | null;
  contact: { id: string; nom: string; entreprise: string | null } | null;
};

export type TypeSujet =
  | 'mail_a_repondre'
  | 'devis'
  | 'diagnostic'
  | 'compte_rendu'
  | 'brouillon_non_envoye'
  | 'a_valider'
  | 'autre';
export type SujetVue = {
  id: string;
  type: TypeSujet;
  titre: string;
  resume: string | null;
  contenu?: string | null;
  origine:
    | 'messagerie'
    | 'agenda'
    | 'cerveau'
    | 'os'
    | 'site'
    | 'test-vma'
    | 'wispr'
    | 'partenaire'
    | 'linkedin';
  // LinkedIn : l'aperçu du mail seul est connu, le texte complet reste à lire sur LinkedIn.
  messageALire: boolean;
  lien: string | null;
  echeance: string | null;
  priorite: number;
  statut: 'a_traiter' | 'tache' | 'traite' | 'sans_suite';
  tacheId: string | null;
  createdAt: string;
  // Arrivée du message d'origine quand on la connaît, sinon du dépôt.
  recuLe: string;
  traiteAt: string | null;
  // `pilote`, ou ce qui a décidé sans lui.
  traitePar: string | null;
  issue: 'fait' | 'reponse' | 'livre_blanc' | 'compte_rendu' | 'dans_mails' | null;
  // Entrées rangées du même geste.
  lot: string | null;
  suivi: boolean;
  jamaisOuverte: boolean;
  // Mise en attente ; passée, l'entrée est de retour.
  revientLe: string | null;
  brouillon: string | null;
  reponseCopieeLe: string | null;
  // Conversation de l'onglet Mails d'où vient l'entrée, quand elle y est copiée.
  conversation: string | null;
  tri: {
    decision: DecisionTri;
    raison: string;
    echeance: string | null;
    doublonDe: { id: string; titre: string } | null;
  } | null;
  contact: { id: string; nom: string } | null;
  entreprise: { id: string; nom: string } | null;
  instance: { slug: string; nom: string; couleur: string | null };
  proposition: PropositionItem | null;
  livreBlanc: { email: string; nom: string | null } | null;
  // Message de l'espace partagé (Christophe) auquel l'entrée permet de répondre.
  partage: { chemin: string } | null;
  // Réponse rédigée par la routine, à relire puis à valider dans la messagerie.
  reponsePreparee: {
    objet: string | null;
    texte: string;
    lienBrouillon: string | null;
    prepareeLe: string;
  } | null;
  // Compte rendu rédigé par la routine pour une entrée « compte rendu », à relire.
  compteRenduPrepare: {
    texte: string;
    prepareeLe: string;
    dossier?: DossierRdv;
    // Écrit ou corrigé par Marc.
    deMarc?: boolean;
  } | null;
  // Réunion Wispr Flow ; dejaRelie : elle s'est reliée à un compte rendu déjà à faire.
  reunion: {
    critique: boolean;
    transcriptStocke: boolean;
    participants: string[];
    resume: string | null;
    dejaRelie: boolean;
  } | null;
};

export const fetchBrief = (slug: string) => getJson<Brief>(inst(slug, 'brief'));
export type TacheVue = {
  id: string;
  titre: string;
  notes: string | null;
  canal: 'email' | 'appel' | 'tache';
  type: 'appel' | 'email' | 'tache' | 'reunion' | 'echeance' | 'dejeuner';
  avecHeure: boolean;
  dureeMinutes: number | null;
  occupe: boolean;
  echeance: string | null;
  fait: boolean;
  origine: 'hubspot' | 'os';
  contact: { id: string; nom: string; email?: string | null; telephone?: string | null } | null;
  entreprise?: { id: string; nom: string } | null;
  opportunite: { id: string; titre: string; clos: 'gagne' | 'perdu' | null } | null;
  // Set by the Agenda: Mon activité also lists the tasks of its mandates.
  instance?: { slug: string; nom: string; couleur: string | null };
};
// A Google Agenda event as the Agenda shows it; `couleur` is the event's own Google colour.
export type RdvAgenda = {
  id: string;
  debut: string;
  fin: string;
  titre: string;
  lieu: string | null;
  journee: boolean;
  agenda: string;
  couleur: string | null;
  // Rendez-vous, organisation (ignore) ou à confirmer : l'Agenda atténue l'organisation.
  statut?: StatutRdv;
};
export type SemaineTaches = {
  taches: TacheVue[];
  enRetard: TacheVue[];
  sansEcheance: TacheVue[];
  rdv: RdvAgenda[];
  rdvEtat: 'ok' | 'non_configure' | 'erreur';
  hubspot: boolean;
  ecrit: boolean;
  instances: { slug: string; nom: string; couleur: string | null }[];
};
export type SimulationTache = { simulation: true; message: string };
export type TacheSaisie = {
  titre?: string;
  notes?: string | null;
  echeance?: string | null;
  fait?: boolean;
  type?: TacheVue['type'];
  avecHeure?: boolean;
  dureeMinutes?: number | null;
  occupe?: boolean;
  contactId?: string | null;
  entrepriseId?: string | null;
  opportuniteId?: string | null;
  // Date décalée dans l'OS seul, sans écriture dans le CRM.
  localSeul?: boolean;
};
export type Options = { ensuite: boolean; claudeEngage: boolean; chatgptEngage: boolean };
export const fetchOptions = () =>
  getJson<{ options: Options }>('/api/preferences').then((r) => r.options);
export const saveOptions = (options: Partial<Options>) =>
  sendJson<{ options: Options }>('PUT', '/api/preferences/options', options);
export const fetchTaches = (slug: string, du: string, au: string) =>
  getJson<SemaineTaches>(inst(slug, `taches?du=${du}&au=${au}`));
// Aide à la relance : actions reportées ou écartées (retenues côté serveur) et brouillons de mail
// préparés par la routine, qui attendent la validation de Marc.
export const fetchMasqueesRelance = (slug: string) =>
  getJson<Record<string, number>>(inst(slug, 'aide-relance/masquees'));
export const masquerRelance = (slug: string, id: string, jusqua: number) =>
  sendJson<Record<string, number>>('PUT', inst(slug, 'aide-relance/masquees'), { id, jusqua });
export const masquerRelanceLot = (slug: string, ids: string[], jusqua: number) =>
  sendJson<Record<string, number>>('PUT', inst(slug, 'aide-relance/masquees/lot'), { ids, jusqua });
export const fetchBrouillonsPrepares = (slug: string) =>
  getJson<PropositionItem[]>(inst(slug, 'propositions?filtre=relance'));
export const fetchCompteurRdv = (slug: string) =>
  getJson<{ n: number }>(inst(slug, 'rendez-vous/compteur')).then((r) => r.n);
export const fetchCompteurTaches = (slug: string) =>
  getJson<{ n: number }>(inst(slug, 'taches/compteur')).then((r) => r.n);
export const createTache = (slug: string, input: TacheSaisie & { hubspot: boolean }) =>
  sendJson<TacheVue | SimulationTache>('POST', inst(slug, 'taches'), input);
export const updateTache = (slug: string, id: string, patch: TacheSaisie) =>
  sendJson<TacheVue | SimulationTache>(
    'PATCH',
    inst(slug, `taches/${encodeURIComponent(id)}`),
    patch,
  );
export const fetchInbox = (slug: string, filtre: string) =>
  getJson<SujetVue[]>(inst(slug, `inbox?filtre=${encodeURIComponent(filtre)}`));
export const fetchCompteurInbox = (slug: string) =>
  getJson<{ n: number }>(inst(slug, 'inbox/compteur')).then((r) => r.n);
// Lit les notifications LinkedIn rangées dans Gmail et dépose les nouvelles dans l'Inbox.
export const actualiserLinkedin = (slug: string) =>
  sendJson<{ lues: number; nouveaux: number }>('POST', inst(slug, 'inbox/linkedin'), {});
const sujet = (slug: string, id: string, action: string) =>
  inst(slug, `sujets/${encodeURIComponent(id)}/${action}`);
export const ajouterSujet = (
  slug: string,
  saisie: {
    titre: string;
    resume?: string;
    echeance?: string;
    priorite?: number;
    entrepriseId?: string;
  },
) => sendJson<SujetVue>('POST', inst(slug, 'sujets'), saisie);
export type EchangeAjout = {
  id: string;
  statut: 'attente_claude' | 'en_cours' | 'attente_pilote' | 'ajoute' | 'annule';
  messages: { de: 'pilote' | 'claude'; texte: string; at: string }[];
  brouillon: {
    type: Exclude<TypeSujet, 'a_valider'>;
    titre: string;
    resume: string | null;
    echeance: string | null;
  } | null;
  erreur: string | null;
  demandeAt: string;
};
const echange = (slug: string, id: string, action = '') =>
  inst(slug, `echanges/${encodeURIComponent(id)}${action && `/${action}`}`);
export const ouvrirEchange = (slug: string, texte: string) =>
  sendJson<EchangeAjout>('POST', inst(slug, 'echanges'), { texte });
export const fetchEchange = (slug: string, id: string) => getJson<EchangeAjout>(echange(slug, id));
export const repondreEchange = (slug: string, id: string, texte: string) =>
  sendJson<EchangeAjout>('POST', echange(slug, id, 'messages'), { texte });
// `entrepriseId` : le client de la vue ouverte, repris quand le texte n'en nomme aucun.
export const ajouterDepuisEchange = (slug: string, id: string, entrepriseId?: string) =>
  sendJson<{ echange: EchangeAjout; sujet: SujetVue }>('POST', echange(slug, id, 'ajouter'), {
    entrepriseId,
  });
export const annulerEchange = (slug: string, id: string) =>
  sendJson<EchangeAjout>('POST', echange(slug, id, 'annuler'), {});
export const attribuerReunionSujet = (
  slug: string,
  id: string,
  corps: { contactId: string | null; entrepriseId: string | null; critique: boolean },
) => sendJson<SujetVue>('POST', sujet(slug, id, 'reunion'), corps);
// Ce que l'OS a repéré autour d'une visio enregistrée (rendez-vous probable, personnes du CRM).
export type DossierRdv = {
  sessionVisioId: string;
  sourceRdvEventId: string;
  rdv: { eventId: string; titre: string; debut: string | null } | null;
  rdvCertain: boolean;
  candidats: { eventId: string; titre: string; debut: string | null }[];
  interlocuteurs: {
    contactId: string;
    nom: string;
    entreprise: string | null;
    principal: boolean;
  }[];
  suite?: LigneSuite[];
  // Le compte rendu est déjà sur le rendez-vous : il ne reste que la suite à décider.
  range?: true;
};
// La suite déduite du compte rendu : `coche` est l'état initial de la case.
export type LigneSuite =
  | {
      genre: 'diagnostic';
      nom: string;
      coche: boolean;
      existant: { id: string; nom: string } | null;
    }
  | {
      genre: 'rdv';
      titre: string;
      debut: string;
      coche: boolean;
      dejaAgenda: { eventId: string; titre: string; debut: string | null } | null;
    }
  | { genre: 'relance'; titre: string; echeance: string; coche: boolean };
export type CorpsAcquittement = {
  eventId?: string;
  texte?: string;
  cerveau: boolean;
  contactId: string | null;
  // La date du texte à l'écran : complété depuis, il est à relire.
  vu?: string;
  suite?: {
    diagnostic?: { nom: string };
    rdv?: { titre: string; debut: string };
    relance?: { titre: string; echeance: string };
  };
};
export type CandidatRdv = {
  eventId: string;
  titre: string;
  debut: string | null;
  compteRendu: boolean;
  propose: boolean;
};
export const fetchCandidatsRdv = (slug: string, id: string) =>
  getJson<CandidatRdv[]>(sujet(slug, id, 'rendez-vous'));
export const compteRenduSujet = (slug: string, id: string, corps: Partial<CorpsAcquittement>) =>
  sendJson<SujetVue>('POST', sujet(slug, id, 'compte-rendu'), corps);
export type ResultatLot = { faits: string[]; refuses: { id: string; raison: string }[] };
export type DecisionTri = 'classer' | 'tache' | 'repondre' | 'doublon' | 'a_voir';
export const lancerTri = (slug: string) =>
  sendJson<{ lances: number; refus: string | null }>('POST', `/api/i/${slug}/inbox/tri/lancer`, {});
export type OperationAssistant = { ids: string[] } & (
  | { op: 'sans_suite' | 'a_traiter' }
  | { op: 'tache' | 'echeance'; echeance: string | null }
  | { op: 'attente'; jusqua: string }
  | { op: 'priorite'; priorite: number }
  | { op: 'reponse'; objet: string | null; texte: string }
);
export type ChangementAssistant = {
  resume: string;
  titres: string[];
  operation: OperationAssistant;
};
export type MessageAssistant = {
  id: string;
  de: 'marc' | 'claude';
  texte: string;
  creeLe: string;
  portee?: number;
  entree?: string;
  entreeId?: string;
  changements?: ChangementAssistant[];
  statut?: 'en_attente' | 'appliquee' | 'ecartee';
  appliquees?: number[];
  bilan?: string;
  incompris?: true;
  ordre?: string[];
};
export type ConversationAssistant = {
  messages: MessageAssistant[];
  enCours: { demandeLe: string; ids: string[]; mode?: 'lot' | 'entree' } | null;
  erreur?: string;
};
export type ResultatAssistant = {
  conversation: ConversationAssistant;
  bilan: string;
  annulable: string[];
  faits: number;
  refuses: number;
  lot: string | null;
};
const assistant = (slug: string, suite = '') => `/api/i/${slug}/inbox/assistant${suite}`;
export const fetchAssistant = (slug: string) => getJson<ConversationAssistant>(assistant(slug));
export const demanderAssistant = (
  slug: string,
  texte: string,
  ids: string[],
  mode: 'lot' | 'entree' = 'lot',
) => sendJson<ConversationAssistant>('POST', assistant(slug), { texte, ids, mode });
export const annulerAssistant = (slug: string) =>
  sendJson<ConversationAssistant>('POST', assistant(slug, '/annuler'), {});
export const viderAssistant = (slug: string) =>
  sendJson<ConversationAssistant>('POST', assistant(slug, '/vider'), {});
// `lignes` : relues entrée par entrée ; `indices` : les changements pris tels quels.
export const appliquerAssistant = (
  slug: string,
  messageId: string,
  indices: number[],
  lignes: LigneARanger[] = [],
) =>
  sendJson<ResultatAssistant>(
    'POST',
    assistant(slug, `/${encodeURIComponent(messageId)}/appliquer`),
    { indices, ...(lignes.length ? { lignes } : {}) },
  );
export const marquerSujetTraite = (slug: string, id: string) =>
  sendJson<SujetVue>('POST', sujet(slug, id, 'traite'), {});
export const remettreSujet = (slug: string, id: string) =>
  sendJson<SujetVue>('POST', sujet(slug, id, 'a-traiter'), {});
export const envoyerLivreBlanc = (slug: string, id: string, numero: 1 | 2) =>
  sendJson<SujetVue | SimulationTache>('POST', sujet(slug, id, 'livre-blanc'), { numero });
export const repondreSujet = (
  slug: string,
  id: string,
  reponse: { sujet: string; corps: string },
) => sendJson<SujetVue>('POST', sujet(slug, id, 'repondre'), reponse);
export const decider = (
  slug: string,
  id: string,
  decision: 'valider' | 'ecarter',
  contenu?: Record<string, unknown>,
) =>
  sendJson<PropositionItem>('POST', inst(slug, `propositions/${encodeURIComponent(id)}/decision`), {
    decision,
    ...(contenu ? { contenu } : {}),
  });

export type Funnel = {
  leads: number;
  l2p: number;
  p2d: number;
  d2c: number;
  panier: number;
  objectif: number;
};
export type Simulation = {
  prospects: number;
  devis: number;
  commandes: number;
  caAnnuel: number;
  leadsNecessaires: number;
  objectifTenu: boolean;
};
export type TableauReponse = {
  pipeline: { montant: number; mensuel: number; engage: number; nombre: number };
  chaudes: { montant: number; mensuel: number; engage: number; nombre: number };
  derniereCampagne: { reponses: number; brouillons: number; rdv: number } | null;
  funnel: Funnel;
  simulation: Simulation;
};
export const fetchTableau = (slug: string) => getJson<TableauReponse>(inst(slug, 'tableau'));
export const saveFunnel = (slug: string, patch: Partial<Funnel>) =>
  sendJson<{ funnel: Funnel; simulation: Simulation }>('PATCH', inst(slug, 'funnel'), patch);

export type RendezVous = {
  id: string;
  debut: string;
  fin: string;
  titre: string;
  lieu: string | null;
  contact: { id: string; nom: string; entreprise: string | null } | null;
  // Company chosen by hand, else the contact's.
  entreprise: { id: string; nom: string } | null;
  // Linked by hand in the OS rather than through the guests' emails.
  lienManuel: boolean;
  opportunite: { id: string; titre: string } | null;
  compteRendu: boolean;
  // Rangé par Claude, encore lu par personne.
  aRelire?: boolean;
  // a_trier: not decided yet; rdv: a commercial meeting; ignore: « Pas un RDV ».
  statut: StatutRdv;
  // Classé par l'OS plutôt que par Marc : l'écran le dit et se corrige d'un clic.
  triAuto?: boolean;
  // Réunion Wispr Flow encore dans l'Inbox, à l'heure de ce rendez-vous passé sans compte rendu.
  reunionWispr?: { sujetId: string; titre: string; resume: string } | null;
};
export type StatutRdv = 'a_trier' | 'rdv' | 'ignore';
export type RendezVousReponse = {
  etat: 'ok' | 'non_configure' | 'erreur';
  erreur?: string;
  rdv: RendezVous[];
  // Calendars chosen in Connexions that could not be read (unknown id, access withdrawn).
  agendasIgnores?: string[];
};
export type Preparation = {
  titre: string;
  entreprise: string | null;
  secteur: string | null;
  ville: string | null;
  taille: number | null;
  contact: string | null;
  fonction: string | null;
  role: string | null;
  prochaineEtape: string | null;
  score: number | null;
  aCreuser: { critere: string; note: number | null; question: string | null }[];
};
// Les agendas de l'instance, tels que l'OS les a copiés. `suivi` : il compte dans les rendez-vous.
export type AgendaOs = {
  id: string;
  fournisseur: 'google' | 'infomaniak' | 'lien' | 'os';
  sorte: 'moi' | 'relie' | 'os';
  nom: string;
  nomOrigine: string | null;
  couleur: string | null;
  droits: 'modification' | 'lecture' | 'occupe';
  principal: boolean;
  affiche: boolean;
  suivi: boolean;
  genre: 'simple' | 'salle' | 'feries';
  erreur: string | null;
  // Relié par un lien : le site d'où il vient.
  site?: string | null;
  // Relié, mais la personne n'a pas encore donné l'accès.
  attente?: boolean;
  // Il se retire de l'OS ; les autres se masquent.
  supprimable?: boolean;
};
export type FournisseurAgenda = 'google' | 'infomaniak';
export type AgendasReponse = {
  agendas: AgendaOs[];
  // Rendez-vous à venir de l'agenda quitté, absents du nouveau.
  manquants?: {
    de: FournisseurAgenda;
    n: number;
    premiers: { titre: string; debut: string }[];
  };
  // Changement d'agenda pas encore fait : l'ancien sert toujours.
  passage?: {
    vers: FournisseurAgenda;
    restants: string[];
    total: number;
    repris: number;
  } | null;
} & (
  | { etat: 'non_configure' }
  | { etat: 'ok'; releveLe: string; erreur?: string }
  | { etat: 'erreur'; releveLe: string | null; erreur: string }
);
export const fetchAgendas = (slug: string) => getJson<AgendasReponse>(inst(slug, 'agendas'));
export const suivreAgenda = (slug: string, id: string, suivi: boolean) =>
  sendJson<AgendasReponse>('PATCH', inst(slug, `agendas/${encodeURIComponent(id)}`), { suivi });
export const confirmerPassageAgenda = (slug: string) =>
  sendJson<AgendasReponse>('POST', inst(slug, 'agendas/passage'), {});
export const ajouterAgendaGoogle = (slug: string, identifiant: string) =>
  sendJson<AgendasReponse>('POST', inst(slug, 'agendas'), { identifiant });
// La page de rendez-vous du site. `possible: false` : cet espace n'en a pas.
export type ReservationReponse =
  | { possible: false }
  | {
      possible: true;
      active: boolean;
      publieLe: string | null;
      nombre: number;
      empeche: string | null;
      erreur: string | null;
    };
export const fetchReservation = (slug: string) =>
  getJson<ReservationReponse>(inst(slug, 'reservation'));
export const reglerReservation = (slug: string, active: boolean) =>
  sendJson<ReservationReponse>('PUT', inst(slug, 'reservation'), { active });
export const fetchRendezVous = (slug: string) =>
  getJson<RendezVousReponse>(inst(slug, 'rendez-vous'));
// A meeting created in the OS, without Google: its id starts with `os:`.
export const creerRdvOs = (
  slug: string,
  saisie: { titre: string; debut: string; dureeMinutes: number; lieu: string | null },
) => sendJson<{ id: string }>('POST', inst(slug, 'rendez-vous'), saisie);
// Enregistrement d'une visio : la capture ne parle à l'OS que par ces appels.
export type SessionVisio = {
  relecture?: { etat: 'attente' | 'en_cours' | 'corrige' | 'echec' | 'manuelle' } | null;
  transcriptBrut?: string | null;
  id: string;
  statut: 'en_cours' | 'clos' | 'transcrit' | 'erreur';
  debutAt: string;
  transcript: string | null;
  resume?: string | null;
  // Le compte rendu du rendez-vous contient déjà ce résumé.
  range?: boolean;
  // Trop bref pour être résumé.
  court?: boolean;
  morceaux: number;
  transcrits: number;
  // Présent quand la réponse vient d'un rattachement : l'identifiant du nouveau rendez-vous.
  rdvId?: string;
};
export const supprimerEnregistrement = (slug: string, sessionId: string) =>
  request<unknown>(inst(slug, `visio/sessions/${sessionId}`), { method: 'DELETE' });
export const modifierEnregistrement = (
  slug: string,
  sessionId: string,
  modifs: { transcript?: string; resume?: string },
) => sendJson<SessionVisio>('PATCH', inst(slug, `visio/sessions/${sessionId}`), modifs);
// Rattache l'enregistrement à un autre rendez-vous (le libre d'origine, resté vide, disparaît).
export const rattacherEnregistrement = (slug: string, sessionId: string, rdvId: string) =>
  sendJson<SessionVisio>('PATCH', inst(slug, `visio/sessions/${sessionId}`), { rdvId });
// Fusionne l'enregistrement avec un rendez-vous existant : son contenu y passe, il disparaît de la liste.
export const fusionnerEnregistrement = (slug: string, sessionId: string, rdvId: string) =>
  sendJson<{ rdvId: string; compteRendu: 'repris' | 'conserve' | 'aucun' }>(
    'POST',
    inst(slug, `visio/sessions/${sessionId}/fusion`),
    { rdvId },
  );
// Garde le transcript de l'enregistrement dans son rendez-vous.
export const garderTranscriptDansRdv = (slug: string, sessionId: string) =>
  sendJson<{ ok: true }>('POST', inst(slug, `visio/sessions/${sessionId}/transcript-rdv`), {});
export const fetchSessionVisio = (slug: string, sessionId: string) =>
  getJson<SessionVisio>(inst(slug, `visio/sessions/${sessionId}`));
// Dernière session du rendez-vous, ou null s'il n'en a pas.
export const fetchDerniereSessionVisio = (slug: string, rdvId: string) =>
  getJson<SessionVisio>(inst(slug, `visio/rendez-vous/${encodeURIComponent(rdvId)}/session`)).catch(
    (e: unknown) => {
      if (e instanceof ApiError && e.status === 404) return null;
      throw e;
    },
  );
export type EnregistrementListe = {
  id: string;
  rdvId: string;
  titre: string;
  debutAt: string;
  finAt: string | null;
  statut: SessionVisio['statut'];
  aResume: boolean;
  // Lancé hors agenda : à relier à la visio qui a eu lieu.
  libre?: boolean;
  // À revoir dans le cockpit ; sinon rangé dans l'archive (relié à l'agenda, ou déjà vu).
  aRevoir?: boolean;
  // Enregistrement libre tombé pendant un seul rendez-vous de l'agenda : la fusion est suggérée.
  suggestion?: { rdvId: string; titre: string; debut: string | null } | null;
};
export const fetchEnregistrements = (slug: string) =>
  getJson<EnregistrementListe[]>(inst(slug, 'visio/enregistrements'));
// Marc a vu l'enregistrement : il passe dans l'archive.
export const marquerEnregistrementVu = (slug: string, sessionId: string) =>
  request<unknown>(inst(slug, `visio/sessions/${sessionId}/vu`), { method: 'POST' });
export type VisioCandidate = {
  rdvId: string;
  titre: string;
  debut: string | null;
  aCompteRendu: boolean;
};
// Les visios de l'agenda autour de l'enregistrement, de la plus proche à la plus lointaine.
export const fetchVisiosCandidates = (slug: string, sessionId: string) =>
  getJson<VisioCandidate[]>(inst(slug, `visio/sessions/${sessionId}/candidates`));
export const fetchPreparation = (slug: string, opportuniteId: string) =>
  getJson<Preparation>(inst(slug, `opportunites/${encodeURIComponent(opportuniteId)}/preparation`));
export const lierRendezVous = (
  slug: string,
  id: string,
  lien: { contactId: string | null; entrepriseId: string | null },
) => sendJson<{ ok: true }>('PUT', inst(slug, `rendez-vous/${encodeURIComponent(id)}/lien`), lien);
export type RdvFiche = {
  id: string;
  titre: string;
  debut: string | null;
  fin: string | null;
  lieu: string | null;
  lienVisio?: string | null;
  statut: StatutRdv;
  contacts: { id: string; nom: string; detail: string | null }[];
  entreprises: { id: string; nom: string }[];
  affaires: { id: string; nom: string }[];
  participants: { email: string; contact: { id: string; nom: string } | null }[];
  // `version` change avec le texte : renvoyée, elle dit lequel Marc avait sous les yeux.
  compteRendu: { texte: string; at: string | null; nonRelu?: boolean; version: string } | null;
  // Claude écrit, ou va écrire, le compte rendu d'un enregistrement.
  enRedaction: boolean;
  // Prises pendant la visio.
  notes: string | null;
  transcript: { texte: string; at: string | null } | null;
};
export const fetchRdv = (slug: string, id: string) =>
  getJson<RdvFiche>(inst(slug, `rendez-vous/${encodeURIComponent(id)}`));
export const trierRdv = (slug: string, id: string, statut: StatutRdv) =>
  sendJson<{ ok: true }>('PATCH', inst(slug, `rendez-vous/${encodeURIComponent(id)}`), { statut });
export const trierRdvEnMasse = (slug: string, ids: string[], statut: StatutRdv) =>
  sendJson<{ ok: true; n: number }>('POST', inst(slug, 'rendez-vous/tri'), { ids, statut });
export const lierRdv = (
  slug: string,
  id: string,
  cible: { kind: KindFiche; id: string },
  retirer = false,
) =>
  sendJson<{ ok: true }>(
    retirer ? 'DELETE' : 'POST',
    inst(slug, `rendez-vous/${encodeURIComponent(id)}/liens`),
    cible,
  );
export const enregistrerCompteRenduRdv = (
  slug: string,
  rdv: { id: string; titre: string },
  texte: string,
  options: { proposerTache: boolean; versCerveau: boolean; vu?: string | null },
) =>
  sendJson<unknown>('POST', inst(slug, `rendez-vous/${encodeURIComponent(rdv.id)}/compte-rendu`), {
    titre: rdv.titre,
    texte,
    ...options,
  });
export const marquerCompteRenduRelu = (slug: string, id: string, vu: string) =>
  sendJson<{ ok: true }>(
    'POST',
    inst(slug, `rendez-vous/${encodeURIComponent(id)}/compte-rendu/relu`),
    { vu },
  );
export const envoyerCompteRendu = (slug: string, rdv: RendezVous, texte: string) =>
  sendJson<{ id: string; statut: string }>(
    'POST',
    inst(slug, `rendez-vous/${encodeURIComponent(rdv.id)}/compte-rendu`),
    {
      titre: rdv.titre,
      texte,
      contactId: rdv.contact?.id ?? null,
      opportuniteId: rdv.opportunite?.id ?? null,
      // La liste ne propose d'écrire que là où rien ne l'est.
      vu: null,
    },
  );

export type LigneDevis = {
  libelle: string;
  unite: 'forfait' | 'jour' | 'mois' | 'personne' | 'heure';
  quantite: number;
  prixUnitaire: number | null;
  prixPropose?: number | null;
};
export type Clause = { titre: string; texte: string; active: boolean };
export type ContenuDevis = {
  titre: string;
  adresse: string;
  attention: string;
  contexte: string;
  objectifs: string;
  inclus: string;
  exclu: string;
  livrables: string;
  debut: string | null;
  duree: string;
  lignes: LigneDevis[];
  remisePct: number;
  acomptePct: number;
  frais: 'refactures' | 'inclus' | 'plafonnes';
  fraisPlafond: number | null;
  fraisTexte: string;
  modePrix: 'forfait' | 'abonnement';
  sortieMois: number | null;
  texteSortie: string;
  conditionsParticulieres: string;
  validiteJours: number;
  clauses: Clause[];
};
export type TotauxDevis = {
  brut: number;
  remise: number;
  ht: number;
  tva: number;
  ttc: number;
  acompte: number;
  prixManquant: boolean;
};
export type DevisDetail = ContenuDevis & {
  id: string;
  opportuniteId: string;
  numero: string;
  version: number;
  statut: 'brouillon' | 'valide' | 'transmis' | 'accepte' | 'refuse';
  createdAt: string;
  envoyeLe: string | null;
  opportunite: string;
  entreprise: string | null;
  contact: string | null;
  totaux: TotauxDevis;
  tvaPct: number;
  mentions: string;
  preparation: PreparationDevis | null;
};
export type PreparationDevis = {
  statut: 'demandee' | 'prete' | 'echec';
  demandeLe: string;
  propose?: { contexte: string; objectifs: string; inclus: string; exclu: string };
  erreur?: string;
};
export const preparerDevis = (slug: string, id: string) =>
  sendJson<PreparationDevis>('POST', inst(slug, `devis/${encodeURIComponent(id)}/preparation`), {});
export const classerPreparationDevis = (slug: string, id: string) =>
  sendJson<{ ok: boolean }>(
    'DELETE',
    inst(slug, `devis/${encodeURIComponent(id)}/preparation`),
    {},
  );
export type DevisItem = DevisDetail & { versions: number };
export const fetchDevis = (slug: string) => getJson<DevisItem[]>(inst(slug, 'devis'));
export const fetchDevisDetail = (slug: string, id: string) =>
  getJson<DevisDetail>(inst(slug, `devis/${encodeURIComponent(id)}`));
export const creerDevis = (slug: string, opportuniteId: string, modeleId?: string) =>
  sendJson<DevisDetail & { existant: boolean }>('POST', inst(slug, 'devis'), {
    opportuniteId,
    ...(modeleId ? { modeleId } : {}),
  });

export type ReglagesDevis = {
  numerotation: string;
  mentions: string;
  tvaPct: number;
  validiteJours: number;
  acomptePct: number;
};
export type ClauseBibliotheque = {
  titre: string;
  texte: string;
  parDefaut: boolean;
  ordre: number;
};
export type ModeleMission = {
  nom: string;
  contexte: string;
  objectifs: string;
  inclus: string;
  exclu: string;
  livrables: string;
  duree: string;
  lignes: { libelle: string; unite: LigneDevis['unite']; quantite: number }[];
};
export type ParametresDevis = {
  reglages: ReglagesDevis;
  clauses: (ClauseBibliotheque & { id: string })[];
  modeles: (ModeleMission & { id: string })[];
};
const paramsDevis = (slug: string, suite = '') => inst(slug, `devis/parametres${suite}`);
export const fetchParametresDevis = (slug: string) => getJson<ParametresDevis>(paramsDevis(slug));
export const saveReglagesDevis = (slug: string, r: ReglagesDevis) =>
  sendJson<ReglagesDevis>('PUT', paramsDevis(slug, '/reglages'), r);
export const creerClauseDevis = (slug: string, c: ClauseBibliotheque) =>
  sendJson<{ id: string }>('POST', paramsDevis(slug, '/clauses'), c);
export const modifierClauseDevis = (slug: string, id: string, c: ClauseBibliotheque) =>
  sendJson<{ id: string }>('PUT', paramsDevis(slug, `/clauses/${encodeURIComponent(id)}`), c);
export const supprimerClauseDevis = (slug: string, id: string) =>
  sendJson<{ ok: true }>('DELETE', paramsDevis(slug, `/clauses/${encodeURIComponent(id)}`), {});
export const creerModeleDevis = (slug: string, m: ModeleMission) =>
  sendJson<{ id: string }>('POST', paramsDevis(slug, '/modeles'), m);
export const modifierModeleDevis = (slug: string, id: string, m: ModeleMission) =>
  sendJson<{ id: string }>('PUT', paramsDevis(slug, `/modeles/${encodeURIComponent(id)}`), m);
export const supprimerModeleDevis = (slug: string, id: string) =>
  sendJson<{ ok: true }>('DELETE', paramsDevis(slug, `/modeles/${encodeURIComponent(id)}`), {});
export const enregistrerDevis = (slug: string, id: string, contenu: ContenuDevis) =>
  sendJson<{ id: string }>('PUT', inst(slug, `devis/${encodeURIComponent(id)}`), contenu);
export const validerDevis = (slug: string, id: string) =>
  sendJson<{ id: string }>('POST', inst(slug, `devis/${encodeURIComponent(id)}/valider`), {});
export const nouvelleVersionDevis = (slug: string, id: string) =>
  sendJson<{ id: string }>('POST', inst(slug, `devis/${encodeURIComponent(id)}/version`), {});
export const conclureDevis = (
  slug: string,
  id: string,
  issue: { issue: 'accepte' } | { issue: 'refuse'; motif?: string },
) =>
  sendJson<{ id: string }>('POST', inst(slug, `devis/${encodeURIComponent(id)}/conclure`), issue);
export const transmettreDevis = (slug: string, id: string) =>
  sendJson<{ id: string }>('POST', inst(slug, `devis/${encodeURIComponent(id)}/transmettre`), {});

export type Rapport = { fait: string[]; attente: string[]; echec: string[] };
export type Execution = {
  id: string;
  routine: string;
  statut: 'demandee' | 'en_cours' | 'terminee' | 'echouee';
  demandePar: string;
  debut: string | null;
  fin: string | null;
  createdAt: string;
  etapes: { etape: string; statut: 'en_cours' | 'fait' | 'echec'; at: string }[];
  rapport: Rapport | null;
};
export type RoutineInfo = {
  cle: string;
  nom: string;
  etapes: string[];
  skill: string;
  actif: boolean;
  params: Record<string, unknown>;
  rythme: string;
  derniere: Execution | null;
};
export const fetchRoutines = (slug: string) => getJson<RoutineInfo[]>(inst(slug, 'routines'));
export const saveRoutine = (
  slug: string,
  cle: string,
  change: { actif?: boolean; params?: Record<string, unknown> },
) => sendJson<RoutineInfo>('PATCH', inst(slug, `routines/${encodeURIComponent(cle)}`), change);
export const lancerRoutine = (slug: string, cle: string) =>
  sendJson<Execution>('POST', inst(slug, `routines/${encodeURIComponent(cle)}/executions`), {});

export type EtatControle = 'ok' | 'attention' | 'manque';
export type SanteRoutine = {
  cle: string;
  nom: string;
  skill: string;
  actif: boolean;
  resume: string;
  feu: EtatControle;
  controles: { id: string; libelle: string; etat: EtatControle; detail: string; action?: string }[];
  etapes: { texte: string; besoin: 'messagerie' | 'agenda' | null; bloquee: boolean }[];
  derniere: Execution | null;
};
export type Sante = {
  executeur: { actif: boolean; poste: string | null; vuLe: string | null };
  routines: SanteRoutine[];
};
export const fetchSante = (slug: string) => getJson<Sante>(inst(slug, 'routines/sante'));

// Une préparation du matin dans un espace (src/routines/bilan.ts).
export type CaseRoutine = {
  cle: 'inbox' | 'tri' | 'quotidienne' | 'nettoyage';
  etat:
    | 'fait'
    | 'rien'
    | 'connexion'
    | 'cours'
    | 'attente'
    | 'prevu'
    | 'echec'
    | 'repos'
    | 'pause'
    | 'demande';
  heure: string | null;
  detail: string | null;
};
export type BilanRoutines = {
  jour: string;
  poste: {
    etat: 'eveille' | 'muet' | 'jamais';
    claude: 'ok' | 'deconnecte' | 'limite' | 'reseau';
  };
  blocage: { type: 'deconnecte' | 'limite' | 'reseau' | 'mac'; depuis: string | null } | null;
  // Notes du second cerveau que le Mac n'arrive pas à envoyer depuis plus d'une heure.
  notes: { raison: 'github' | 'conflit' | 'dossier'; nombre: number; depuis: string } | null;
  enAttente: number;
  echecs: { slug: string; espace: string; routine: string; detail: string | null }[];
  espaces: { slug: string; nom: string; cases: CaseRoutine[] }[];
};
export const fetchBilanRoutines = (slug: string) =>
  getJson<BilanRoutines>(inst(slug, 'routines/bilan'));
// Ouvre sur le Mac la page de connexion de Claude.
export const reconnecterClaude = (slug: string) =>
  sendJson<{ ok: true }>('POST', inst(slug, 'routines/reconnecter'), {});

export type KindFiche = 'affaire' | 'contact' | 'entreprise';
export type Evenement = {
  id: string;
  type: 'note' | 'appel' | 'email' | 'reunion' | 'compte_rendu' | 'activite' | 'etape';
  titre: string | null;
  texte: string | null;
  at: string;
  origine: 'hubspot' | 'os';
  // Le rendez-vous dont Claude a rangé le compte rendu, tant que personne ne l'a relu.
  aRelire?: string;
  compte?: string;
  mail?: {
    fil: string;
    objet: string;
    de: string | null;
    a: string | null;
    cc?: string | null;
    sens: 'envoye' | 'recu';
    reponse: boolean;
    lien?: string;
    html?: string;
    corps?: string;
    charge?: boolean;
  };
};
export type RdvLie = { id: string; titre: string; debut: string | null; compteRendu: boolean };
export type LienFiche = { id: string; nom: string; principal: boolean };
export type RefFiche = { kind: KindFiche; id: string };
export type FicheDetail = {
  kind: KindFiche;
  fiche: Record<string, unknown> & { id: string; origine: 'hubspot' | 'os' };
  liens: {
    entreprise?: { id: string; nom: string } | null;
    contact?: { id: string; nom: string } | null;
    affaires?: {
      id: string;
      titre: string;
      etape: string;
      clos: string | null;
      montant: number | null;
      principal?: boolean;
    }[];
    // Every link (HubSpot-like many-to-many); `contact` and `entreprise` are the primary ones.
    contacts?: LienFiche[];
    entreprises?: LienFiche[];
  };
  aVenir: TacheVue[];
  rendezVous: RdvLie[];
  // Espace SIMATIS, organisation ou contact seulement.
  testsVma?: { id: string; nom: string; date: string | null }[];
  diagnostics?: {
    id: string;
    nom: string;
    etape: number;
    statut: string | null;
    date: string | null;
  }[];
  // Espace SIMATIS avec le module atelier : ateliers de l'entreprise (ou de celle du contact).
  ateliers?: { id: string; titre: string; etape: number; date: string }[];
  historique: Evenement[];
  etapes?: { id: string; label: string; probabilite: number | null; jours: number | null }[];
  ecrit: boolean;
  // Deal of the own activity only: the mandate created from (or linked to) it.
  mandat?: { slug: string; nom: string } | null;
};
const fiche = (slug: string, kind: KindFiche, id: string) =>
  inst(slug, `fiches/${kind}/${encodeURIComponent(id)}`);
export const fetchFiche = (slug: string, kind: KindFiche, id: string) =>
  getJson<FicheDetail>(fiche(slug, kind, id));
// Mails exchanged with the record, read from the instance's mailbox (apart from the card: slow).
export type MailsFiche = { mails: Evenement[]; adresses: number; message?: string };
export const fetchMailsFiche = (slug: string, kind: KindFiche, id: string, message?: string) =>
  getJson<MailsFiche>(
    `${fiche(slug, kind, id)}/mails${message ? `?message=${encodeURIComponent(message)}` : ''}`,
  );
export const patchFiche = (
  slug: string,
  kind: KindFiche,
  id: string,
  patch: Record<string, unknown>,
) => sendJson<FicheDetail | SimulationTache>('PATCH', fiche(slug, kind, id), patch);
export const noteFiche = (
  slug: string,
  kind: KindFiche,
  id: string,
  note: { corps: string; hubspot: boolean },
) => sendJson<FicheDetail | SimulationTache>('POST', `${fiche(slug, kind, id)}/notes`, note);
export const modifierNoteFiche = (
  slug: string,
  kind: KindFiche,
  id: string,
  noteId: string,
  corps: string,
) =>
  sendJson<FicheDetail | SimulationTache>(
    'PATCH',
    `${fiche(slug, kind, id)}/notes/${encodeURIComponent(noteId)}`,
    { corps },
  );
export type EmailContact = { email: string; principal: boolean };
const emailsDe = (slug: string, id: string) => `${fiche(slug, 'contact', id)}/emails`;
export const ajouterEmailContact = (slug: string, id: string, email: string) =>
  sendJson<{ emails: EmailContact[] }>('POST', emailsDe(slug, id), { email });
export const retirerEmailContact = (slug: string, id: string, email: string) =>
  sendJson<{ emails: EmailContact[] }>('DELETE', emailsDe(slug, id), { email });
export const definirEmailPrincipal = (slug: string, id: string, email: string) =>
  sendJson<{ emails: EmailContact[] }>('PUT', `${emailsDe(slug, id)}/principal`, { email });
const liensDe = (slug: string, de: RefFiche) => `${fiche(slug, de.kind, de.id)}/liens`;
type ResultatLien = { ok: true } | SimulationTache;
export const lierFiche = (slug: string, de: RefFiche, avec: RefFiche) =>
  sendJson<ResultatLien>('POST', liensDe(slug, de), { avec });
export const delierFiche = (slug: string, de: RefFiche, avec: RefFiche) =>
  sendJson<ResultatLien>('DELETE', liensDe(slug, de), { avec });
export const definirPrincipal = (slug: string, de: RefFiche, avec: RefFiche) =>
  sendJson<ResultatLien>('PUT', `${liensDe(slug, de)}/principal`, { avec });
export type ResultatSuppression = {
  id: string;
  ok: boolean;
  simulation?: boolean;
  erreur?: string;
};
export const supprimerFiche = (slug: string, de: RefFiche) =>
  sendJson<ResultatLien>('DELETE', fiche(slug, de.kind, de.id), {});
export const supprimerFiches = (slug: string, kind: KindFiche, ids: string[]) =>
  sendJson<{ resultats: ResultatSuppression[] }>('POST', inst(slug, `fiches/${kind}/supprimer`), {
    ids,
  });
export const fusionnerFiches = (
  slug: string,
  kind: KindFiche,
  gardeId: string,
  absorbeId: string,
) => sendJson<ResultatLien>('POST', `${fiche(slug, kind, gardeId)}/fusion`, { absorbeId });
export const fetchOpportunitesRecherche = (slug: string, q: string) =>
  getJson<{ id: string; titre: string; entreprise: string | null; clos: string | null }[]>(
    inst(slug, `opportunites/recherche?q=${encodeURIComponent(q)}`),
  );
export type Recherche = {
  affaires: { id: string; titre: string; entreprise: string | null; clos: string | null }[];
  personnes: { id: string; nom: string; entreprise: string | null }[];
  organisations: { id: string; nom: string; ville: string | null }[];
};
// Seen from the own instance with « Inclure les mandats »: the mandates' results, read only.
export type RechercheMandat = Omit<Recherche, 'mandats'> & {
  instance: { slug: string; nom: string; couleur: string | null };
};
export const fetchRecherche = (slug: string, q: string) =>
  getJson<Recherche>(inst(slug, `recherche?q=${encodeURIComponent(q)}`));
export const fetchRechercheMandats = (slug: string, q: string) =>
  getJson<{ mandats: RechercheMandat[]; echecs?: string[] }>(
    inst(slug, `recherche?q=${encodeURIComponent(q)}&portee=mandats`),
  );

// Site web (module site-web): the website's audience, read from Google Analytics or Cloudflare.
export type EtatSiteWeb = {
  googleClientDisponible: boolean;
  connecte: boolean;
  propriete: { proprieteId: string; proprieteNom: string } | null;
  // Set when Cloudflare counts instead of Google.
  cloudflare: { compte: string; hote: string } | null;
};
export type ProprieteAnalytics = { id: string; nom: string; compte: string };
export type IndicateursSite = {
  visiteurs: number;
  nouveaux: number;
  sessions: number;
  engagement: number;
  dureeMoyenne: number;
  pagesVues: number;
};
export type RapportSite = {
  periode: { du: string; au: string };
  precedente: { du: string; au: string };
  actuel: IndicateursSite;
  precedent: IndicateursSite;
  demandes: { actuel: number; precedent: number };
  mois: { mois: string; visiteurs: number; sessions: number }[];
  canaux: { canal: string; sessions: number; engagement: number }[];
  pages: { chemin: string; titre: string; vues: number; visiteurs: number }[];
  sources: { source: string; sessions: number }[];
  genereLe: string;
};
export type VisitesSite = { visites: number; pagesVues: number };
export type RapportVisites = Pick<
  RapportSite,
  'periode' | 'precedente' | 'demandes' | 'genereLe'
> & {
  source: 'cloudflare';
  hote: string;
  actuel: VisitesSite;
  precedent: VisitesSite | null;
  mois: { mois: string; visites: number }[];
  sources: { source: string; visites: number }[];
  pages: { chemin: string; vues: number; visites: number }[];
};
export type TempsReelSite = {
  visiteurs: number;
  parMinute: number[];
  pages: { titre: string; visiteurs: number }[];
  genereLe: string;
};
export const fetchSiteWeb = (slug: string) => getJson<EtatSiteWeb>(inst(slug, 'site-web'));
export const fetchProprietes = (slug: string) =>
  getJson<ProprieteAnalytics[]>(inst(slug, 'site-web/proprietes'));
export const choisirPropriete = (slug: string, id: string, nom: string) =>
  sendJson<EtatSiteWeb['propriete']>('PUT', inst(slug, 'site-web/propriete'), { id, nom });
export const fetchRapportSite = (slug: string, frais = false) =>
  getJson<RapportSite | RapportVisites>(inst(slug, `site-web/rapport${frais ? '?frais=1' : ''}`));
export const relierCloudflare = (
  slug: string,
  acces: { hote: string; compte: string; cle: string },
) => sendJson<EtatSiteWeb['cloudflare']>('PUT', inst(slug, 'site-web/cloudflare'), acces);
export const fetchTempsReelSite = (slug: string) =>
  getJson<TempsReelSite>(inst(slug, 'site-web/temps-reel'));
export const connecterAnalytics = (slug: string) =>
  sendJson<{ url: string }>('POST', inst(slug, 'site-web/google/start'), {});

// Diagnostic d'Endurance Commerciale : projets de l'espace SIMATIS (voir src/diagnostic).
export type Dimensions = { outils: number; strategie: number; polyvalence: number };
export type Profil = 'Joggeur' | 'Sprinteur' | 'Marathonien' | 'Ultra-endurant';
export type ChatEtape = { modele: string; effort: string; lien: string };
// Formule d'abonnement et options de la proposition (montants null = sur devis).
export type Proposition = {
  formule: {
    libelle: string;
    mensualite: number | null;
    engagementMois: number;
    tacite: boolean;
    prestations: string[];
  };
  options: {
    id: string;
    libelle: string;
    description: string;
    tarif: { mode: 'forfait' | 'mensuel'; montant: number | null };
  }[];
};
export type Diapositive = { titre: string; texte: string; notes: string };
export type LettreReponse = 'A' | 'B' | 'C' | 'D' | 'E' | 'N/A';
export type ProjetDiag = {
  id: string;
  nom: string;
  activite: string;
  // Facultatif tant que le projet n'est pas rattaché (voir diagnostic:rattacher).
  entrepriseId?: string | null;
  contactId?: string | null;
  contexte: string;
  etape: number;
  etapeMax: number;
  dims: Dimensions | null;
  statutDiagnostic: 'Rapport à rédiger' | 'Restitué' | null;
  dateDiagnostic: string | null;
  chats: Record<string, ChatEtape>;
  profil: Profil | null;
  revue: Record<string, unknown> | null;
  conversation: {
    etape: number;
    de: 'pilote' | 'claude';
    texte: string;
    at: string;
    erreur?: boolean;
  }[];
  statutChat: 'repos' | 'attente_claude' | 'en_cours';
  demande:
    | 'preparer_support'
    | 'etape1_preparer'
    | 'questions_adapter'
    | 'support_final'
    | 'rapport'
    | 'restitution'
    | 'restitution_export'
    | 'restitution_support'
    | 'support_envoyer'
    | 'revue_exporter'
    | 'dossier_exporter'
    | 'capitalisation_proposer'
    | 'capitalisation_enregistrer'
    | 'entretien'
    | null;
  aPdfEntretien: boolean;
  // Un PDF de deck est gardé dans l'OS pour la présentation.
  aPdfDeck: boolean;
  // Nom du support du lecteur où la restitution de ce projet s'envoie.
  supportId: string;
  // Idem pour l'introduction (support d'ouverture).
  supportIntroId: string;
  pdfEntretienNom: string | null;
  reponsesEntretien: { section: string; numero: number; reponse: LettreReponse }[];
  // Passation sur le site : toutes les réponses (rubrique#numéro → lettre), commentaires et temps passé.
  passation?: {
    recueLe: string;
    tempsMs: number;
    reponses: Record<string, string>;
    commentaires: Record<string, string>;
  } | null;
  historiqueReponses: { question: string; ancienne: string; nouvelle: string; le: string }[];
  ditParDirigeant: string;
  // Questions adaptées à ce client (null : questionnaire de base).
  questionsAdaptees?: Record<
    string,
    { texte?: string; options?: Partial<Record<'A' | 'B' | 'C' | 'D' | 'E', string>> }
  > | null;
  hypotheses: string;
  aLogo: boolean;
  logoNom: string | null;
  supportStatut: 'aucun' | 'preparation' | 'pret' | 'final';
  supportLien: string | null;
  supportTexte: Diapositive[] | null;
  supportFinalLe: string | null;
  aRapport: boolean;
  rapportNom: string | null;
  rapportLienStatut: 'aucun' | 'en_cours' | 'pret';
  rapportLien: string | null;
  rapportLiens: { lien: string; le: string; version?: number; finale?: boolean }[];
  rapportVersions: { version: number; le: string }[];
  // Export de la revue validée en artifact claude.ai, à rouvrir dans Claude Chat.
  revueExportStatut: 'aucun' | 'en_cours' | 'pret';
  revueExportLien: string | null;
  // Dossier de travail du rapport en artifact claude.ai, à rouvrir dans Claude Chat.
  dossierExportStatut: 'aucun' | 'en_cours' | 'pret';
  dossierExportLien: string | null;
  restitutionStatut: 'aucun' | 'en_cours' | 'pret';
  restitutionLien: string | null;
  restitutionLiens: { lien: string; le: string; finale?: boolean }[];
  restitutionAvecProposition: boolean;
  // PowerPoint exporté depuis le deck : disponible au téléchargement, avec la date de l'export.
  aPptx: boolean;
  restitutionExportLe: string | null;
  // Capitalisation de la restitution : 'propose' quand Claude a répondu dans le chat, 'enregistre'
  // une fois écrite dans le second cerveau.
  capitalisationStatut: 'aucun' | 'en_cours' | 'propose' | 'enregistre';
  capitalisationRdvId: string | null;
  capitalisationCompteRenduAt: string | null;
  opportuniteId?: string | null;
  proposition: Proposition | null;
  updatedAt: string;
};
export type ProjetDiagPatch = Partial<
  Pick<
    ProjetDiag,
    | 'nom'
    | 'activite'
    | 'entrepriseId'
    | 'contactId'
    | 'opportuniteId'
    | 'contexte'
    | 'etape'
    | 'dims'
    | 'statutDiagnostic'
    | 'dateDiagnostic'
    | 'chats'
    | 'revue'
    | 'ditParDirigeant'
    | 'hypotheses'
    | 'questionsAdaptees'
    | 'restitutionAvecProposition'
    | 'proposition'
  >
> & { logo?: { nom: string; base64: string } | null };

export const fetchProjetsDiag = (slug: string) =>
  getJson<ProjetDiag[]>(inst(slug, 'diagnostic/projets'));
export const supprimerProjetDiag = (slug: string, id: string) =>
  sendJson<{ ok: true }>('DELETE', inst(slug, `diagnostic/projets/${encodeURIComponent(id)}`), {});
export const creerProjetDiag = (
  slug: string,
  nom: string,
  activite: string,
  entrepriseId?: string,
  contactId?: string,
) =>
  sendJson<ProjetDiag>('POST', inst(slug, 'diagnostic/projets'), {
    nom,
    activite,
    ...(entrepriseId ? { entrepriseId } : {}),
    ...(contactId ? { contactId } : {}),
  });
export const majProjetDiag = (slug: string, id: string, patch: ProjetDiagPatch) =>
  sendJson<ProjetDiag>('PATCH', inst(slug, `diagnostic/projets/${encodeURIComponent(id)}`), patch);
export const envoyerMessageDiag = (slug: string, id: string, texte: string) =>
  sendJson<ProjetDiag>(
    'POST',
    inst(slug, `diagnostic/projets/${encodeURIComponent(id)}/messages`),
    { texte },
  );
// Baguette magique de l'étape 1 : Claude remplit le formulaire à partir de l'OS et du site du client.
export const preRemplirPreparationDiag = (slug: string, id: string) =>
  sendJson<ProjetDiag>(
    'POST',
    inst(slug, `diagnostic/projets/${encodeURIComponent(id)}/preparation/pre-remplir`),
    {},
  );
// Baguette magique de l'étape 2 : Claude remodèle les questions du diagnostic pour ce client.
export const adapterQuestionsDiag = (slug: string, id: string) =>
  sendJson<ProjetDiag>(
    'POST',
    inst(slug, `diagnostic/projets/${encodeURIComponent(id)}/questions/adapter`),
    {},
  );
export const demandeSupportDiag = (
  slug: string,
  id: string,
  action: 'preparer' | 'final' | 'rouvrir' | 'envoyer',
) =>
  sendJson<ProjetDiag>(
    'POST',
    inst(slug, `diagnostic/projets/${encodeURIComponent(id)}/support/${action}`),
    {},
  );
// Import du PDF de l'outil externe (étape 2) : Claude en lit les réponses.
export const importerEntretienDiag = (
  slug: string,
  id: string,
  pdf: { nom: string; base64: string },
) =>
  sendJson<ProjetDiag>(
    'POST',
    inst(slug, `diagnostic/projets/${encodeURIComponent(id)}/entretien`),
    pdf,
  );
// Console « Mes diagnostics » du site, sans projet : lien de session de 12 h.
export const ouvrirConsoleDiagnostic = (slug: string) =>
  sendJson<{ lien: string; expireLe: string }>('POST', inst(slug, 'diagnostic/console'), {});
// « Lancer le diagnostic » : prépare la fiche sur le site et rend le lien de la console.
export const lancerPassationDiag = (slug: string, id: string) =>
  sendJson<{ lien: string; expireLe: string }>(
    'POST',
    inst(slug, `diagnostic/projets/${encodeURIComponent(id)}/passation`),
    {},
  );
// Word du rapport retravaillé hors de l'OS : il remplace le Word affiché (étape 4).
export const envoyerRapportDriveDiag = (slug: string, id: string) =>
  sendJson<ProjetDiag>(
    'POST',
    inst(slug, `diagnostic/projets/${encodeURIComponent(id)}/rapport/drive`),
    {},
  );
export const importerRapportDiag = (
  slug: string,
  id: string,
  word: { nom: string; base64: string },
) =>
  sendJson<ProjetDiag>(
    'POST',
    inst(slug, `diagnostic/projets/${encodeURIComponent(id)}/rapport/importer`),
    word,
  );
// Version finale du rapport : le Google Doc coché sert de référence pour rédiger les suivants.
export const marquerRapportFinal = (slug: string, id: string, lien: string, finale: boolean) =>
  sendJson<ProjetDiag>(
    'POST',
    inst(slug, `diagnostic/projets/${encodeURIComponent(id)}/rapport/finale`),
    { lien, finale },
  );
// Réglage du module Diagnostic : relire les deux derniers rapports finaux avant de rédiger.
export type ReglagesDiag = {
  relireFinaux: boolean;
  relireSupports: boolean;
  relireRestitutions: boolean;
};
export const reglagesDiagnostic = (slug: string) =>
  getJson<ReglagesDiag>(inst(slug, 'diagnostic/reglages'));
export const majReglagesDiagnostic = (slug: string, reglage: Partial<ReglagesDiag>) =>
  sendJson<ReglagesDiag>('PUT', inst(slug, 'diagnostic/reglages'), reglage);
// Préparation de la revue par Claude (étape 3) : il propose des textes, le pilote garde ses choix.
export const preparerRevueDiag = (slug: string, id: string) =>
  sendJson<ProjetDiag>(
    'POST',
    inst(slug, `diagnostic/projets/${encodeURIComponent(id)}/revue/preparer`),
    {},
  );
// Export de la revue validée en artifact (étape 3) : Claude le crée, le lien s'ouvre dans Claude Chat.
export const exporterRevueDiag = (slug: string, id: string) =>
  sendJson<ProjetDiag>(
    'POST',
    inst(slug, `diagnostic/projets/${encodeURIComponent(id)}/revue/exporter`),
    {},
  );
// Dossier de travail du rapport en artifact (étape 4) : Claude le crée, le lien s'ouvre dans Claude Chat.
export const preparerDossierRapportDiag = (slug: string, id: string) =>
  sendJson<ProjetDiag>(
    'POST',
    inst(slug, `diagnostic/projets/${encodeURIComponent(id)}/rapport/dossier`),
    {},
  );
// Capitalisation des règles à partir de la revue validée (étape 3).
export const capitaliserAnalyseDiag = (slug: string, id: string) =>
  sendJson<ProjetDiag>(
    'POST',
    inst(slug, `diagnostic/projets/${encodeURIComponent(id)}/revue/capitaliser`),
    {},
  );
// Capitalisation des règles à partir du support final archivé (étape 1).
export const capitaliserSupportDiag = (slug: string, id: string) =>
  sendJson<ProjetDiag>(
    'POST',
    inst(slug, `diagnostic/projets/${encodeURIComponent(id)}/support/capitaliser`),
    {},
  );
// Règles de rédaction apprises (journal), capitalisation à la demande et annulation d'une règle.
export type EntreeReglesDiag = {
  id: string;
  le: string;
  projetId: string;
  fiche: 'rapport' | 'communes' | 'support' | 'analyse';
  action: 'ajoutée' | 'durcie' | 'modifiée' | 'signalée' | 'annulée';
  libelle: string;
  avant: string | null;
  apres: string | null;
  origine: string;
  statut: 'actif' | 'annule';
  motifRefus: string | null;
};
export const journalReglesDiag = (slug: string) =>
  getJson<EntreeReglesDiag[]>(inst(slug, 'diagnostic/regles-journal'));
export const capitaliserRapportDiag = (slug: string, id: string) =>
  sendJson<ProjetDiag>(
    'POST',
    inst(slug, `diagnostic/projets/${encodeURIComponent(id)}/rapport/capitaliser`),
    {},
  );
export const marquerDeckFinalDiag = (slug: string, id: string, lien: string, finale: boolean) =>
  sendJson<ProjetDiag>(
    'POST',
    inst(slug, `diagnostic/projets/${encodeURIComponent(id)}/restitution/finale`),
    { lien, finale },
  );
export const capitaliserDeckDiag = (slug: string, id: string) =>
  sendJson<ProjetDiag>(
    'POST',
    inst(slug, `diagnostic/projets/${encodeURIComponent(id)}/restitution/regles`),
    {},
  );
export const annulerRegleDiag = (slug: string, id: string, entree: string) =>
  sendJson<ProjetDiag>(
    'POST',
    inst(
      slug,
      `diagnostic/projets/${encodeURIComponent(id)}/regles-journal/${encodeURIComponent(entree)}/annuler`,
    ),
    {},
  );
// Correction d'une réponse lue : le profil se recalcule côté OS.
export const corrigerReponseDiag = (
  slug: string,
  id: string,
  corps: { section: string; numero: number; reponse: LettreReponse },
) =>
  sendJson<ProjetDiag>(
    'POST',
    inst(slug, `diagnostic/projets/${encodeURIComponent(id)}/entretien/reponse`),
    corps,
  );
// Vide les messages de l'assistant pour une étape (refusé pendant que Claude répond).
export const viderConversationDiag = (slug: string, id: string, etape: number) =>
  sendJson<ProjetDiag>(
    'POST',
    inst(slug, `diagnostic/projets/${encodeURIComponent(id)}/messages/vider`),
    { etape },
  );
// Demande la rédaction du rapport par Claude (étape 4) : une nouvelle version à chaque fois.
export const demandeRapportDiag = (slug: string, id: string) =>
  sendJson<ProjetDiag>(
    'POST',
    inst(slug, `diagnostic/projets/${encodeURIComponent(id)}/rapport/produire`),
    {},
  );
// Cadrage du rapport (étape 4) : Claude pose ses questions et propose le plan avant la production.
export const cadrerRapportDiag = (slug: string, id: string) =>
  sendJson<ProjetDiag>(
    'POST',
    inst(slug, `diagnostic/projets/${encodeURIComponent(id)}/rapport/cadrer`),
    {},
  );
// Demande le deck de restitution du rapport (étape 5).
export const demandeRestitutionDiag = (slug: string, id: string) =>
  sendJson<ProjetDiag>(
    'POST',
    inst(slug, `diagnostic/projets/${encodeURIComponent(id)}/restitution/produire`),
    {},
  );
// Rendez-vous de l'entreprise du projet qui ont un compte rendu, le plus récent d'abord.
export type RdvCapitalisation = {
  id: string;
  titre: string;
  debut: string | null;
  compteRenduAt: string;
};
export const rendezVousCapitalisationDiag = (slug: string, id: string) =>
  getJson<RdvCapitalisation[]>(
    inst(slug, `diagnostic/projets/${encodeURIComponent(id)}/capitalisation/rendez-vous`),
  );
// Temps 1 : Claude relit le compte rendu et propose ce qu'il retient (rien n'est écrit).
export const proposerCapitalisationDiag = (slug: string, id: string, rdvId: string) =>
  sendJson<ProjetDiag>(
    'POST',
    inst(slug, `diagnostic/projets/${encodeURIComponent(id)}/capitalisation/proposer`),
    { rdvId },
  );
// Temps 2 : le pilote est d'accord, Claude écrit dans le second cerveau.
export const enregistrerCapitalisationDiag = (slug: string, id: string) =>
  sendJson<ProjetDiag>(
    'POST',
    inst(slug, `diagnostic/projets/${encodeURIComponent(id)}/capitalisation/enregistrer`),
    {},
  );
// Demande l'export PowerPoint du deck de restitution (Claude relit le deck publié).
export const exporterRestitutionDiag = (slug: string, id: string) =>
  sendJson<ProjetDiag>(
    'POST',
    inst(slug, `diagnostic/projets/${encodeURIComponent(id)}/restitution/exporter`),
    {},
  );
// Deck construit hors de l'OS : son lien est enregistré, Claude en relit les diapositives.
export const importerDeckRestitutionDiag = (
  slug: string,
  id: string,
  lien: string,
  mode: 'texte' | 'support' = 'texte',
) =>
  sendJson<ProjetDiag>(
    'POST',
    inst(slug, `diagnostic/projets/${encodeURIComponent(id)}/restitution/importer`),
    mode === 'texte' ? { lien } : { lien, mode },
  );
// Présentation terminée : les diapositives quittent l'OS, le deck publié reste l'archive.
export const purgerPresentationRestitutionDiag = (slug: string, id: string) =>
  sendJson<ProjetDiag>(
    'POST',
    inst(slug, `diagnostic/projets/${encodeURIComponent(id)}/restitution/purger`),
    {},
  );
// PDF du deck exporté de claude.ai : l'OS l'affiche tel quel pour la présentation.
export const importerPdfDeckDiag = (
  slug: string,
  id: string,
  pdf: { nom: string; base64: string },
) =>
  sendJson<ProjetDiag>(
    'POST',
    inst(slug, `diagnostic/projets/${encodeURIComponent(id)}/restitution/pdf`),
    pdf,
  );
export const urlPdfDeckDiag = (slug: string, id: string) =>
  inst(slug, `diagnostic/projets/${encodeURIComponent(id)}/restitution/pdf`);
// Diapositives du dernier export de la restitution, pour les présenter dans l'OS.
export const fetchDiapositivesRestitution = (slug: string, id: string) =>
  getJson<{ nom: string; diapositives: Diapositive[] }>(
    inst(slug, `diagnostic/projets/${encodeURIComponent(id)}/restitution/diapositives`),
  );
export const urlPptxRestitutionDiag = (slug: string, id: string) =>
  inst(slug, `diagnostic/projets/${encodeURIComponent(id)}/restitution/pptx`);
export const urlRapportDiag = (slug: string, id: string, version?: number) =>
  inst(slug, `diagnostic/projets/${encodeURIComponent(id)}/rapport`) +
  (version === undefined ? '' : `?version=${version}`);
// Word exported from the report's Google Doc (carries the edits made in Google Docs).
export const urlExportRapportDiag = (slug: string, id: string, version?: number) =>
  inst(slug, `diagnostic/projets/${encodeURIComponent(id)}/rapport/export`) +
  (version === undefined ? '' : `?version=${version}`);
export const urlLogoDiag = (slug: string, id: string) =>
  inst(slug, `diagnostic/projets/${encodeURIComponent(id)}/logo`);

// Bases vivantes : sas d'import puis base homogène (voir src/base-vivante).
export type ZoneBase = 'a_enrichir' | 'prospectable';
export type StatutLigneBase = 'pret' | 'sous_minimum' | 'doublon_interne' | 'integre';
export type ChampBase =
  | 'entreprise'
  | 'civilite'
  | 'prenom'
  | 'nom'
  | 'nomComplet'
  | 'email'
  | 'telephone'
  | 'portable'
  | 'fonction'
  | 'linkedin';
export type CorrespondanceBase = Partial<Record<ChampBase, number>>;
export type CompteursImportBase = {
  total: number;
  prospectables: number;
  aEnrichir: number;
  sousMinimum: number;
  doublonsInternes: number;
  integrees: number;
};
export type LigneImportBase = {
  numero: number;
  statut: StatutLigneBase;
  zone: ZoneBase | null;
  raison: string | null;
  avertissements: string[];
  alertes: string[];
  brut: string[];
  fiche: {
    entreprise: string | null;
    civilite: 'M.' | 'Mme' | null;
    civiliteDeduite: boolean;
    prenom: string | null;
    nom: string | null;
    email: string | null;
    telephone: string | null;
    fonction: string | null;
  };
};
export type ImportBase = {
  id: string;
  nomFichier: string;
  feuille: string;
  provenance: string;
  mandat: string | null;
  statut: 'apercu' | 'integre';
  creeLe: string;
  entetes: string[];
  correspondance: CorrespondanceBase;
  echantillon: string[][];
  compteurs: CompteursImportBase;
  lignes: LigneImportBase[];
  rapport: { creees: number; fusionnees: number } | null;
};
export type ResumeImportBase = Pick<
  ImportBase,
  'id' | 'nomFichier' | 'feuille' | 'provenance' | 'mandat' | 'statut' | 'creeLe' | 'rapport'
> & { compteurs: CompteursImportBase };
export type FicheBase = {
  linkedin?: string | null;
  id: string;
  zone: ZoneBase;
  entreprise: string;
  civilite: 'M.' | 'Mme' | null;
  prenom: string | null;
  // Empty while the record only knows its company (« à enrichir »).
  nom: string;
  email: string | null;
  emailEntreprise?: string | null;
  telephone: string | null;
  fonction: string | null;
  provenance: string;
  mandat: string | null;
  statutProspection: StatutProspectionBase;
  dernierContactLe: string | null;
  dernierContactCanal: string | null;
  resultat: string | null;
  nbContacts: number;
  mandatContacteur: string | null;
  opposition: boolean;
  exclusion: ExclusionBase | null;
  emailInvalide: boolean;
  crmMandat: string | null;
  entrepriseId?: string | null;
  tags?: string[];
  alertes: { code: string; libelle: string; bloquante: boolean }[];
};
export type StatutProspectionBase = 'jamais_contacte' | 'contacte' | 'a_repondu';
export type ExclusionBase = 'client' | 'partenaire' | 'concurrent';
export type AlerteBase =
  'recontact' | 'opposition' | 'email_invalide' | 'exclusion' | 'deja_en_crm';
export type FiltresBaseWeb = {
  tri?: 'entreprise' | 'tentatives' | 'dernier_contact';
  canal?: 'email' | 'linkedin';
  zone?: ZoneBase;
  statut?: StatutProspectionBase;
  alerte?: AlerteBase;
  provenance?: string;
  liste?: string;
  tag?: string;
  q?: string;
};
export type ResumeListeBase = {
  id: string;
  nom: string;
  type: 'contacts' | 'entreprises';
  mandat: string | null;
  nombre: number;
};
export type EtatBase = {
  fiches: FicheBase[];
  total: number;
  compteurs: { aEnrichir: number; prospectable: number; total?: number };
  provenances: string[];
  listes: ResumeListeBase[];
  tags: string[];
  imports: ResumeImportBase[];
};
const paramsBase = (filtres: FiltresBaseWeb) => {
  const params = new URLSearchParams();
  for (const [cle, valeur] of Object.entries(filtres))
    if (typeof valeur === 'string' && valeur.trim()) params.set(cle, valeur.trim());
  return params;
};
export const fetchBase = (slug: string, filtres: FiltresBaseWeb = {}, page = 0) => {
  const params = paramsBase(filtres);
  if (page > 0) params.set('page', String(page));
  const suite = params.toString();
  return getJson<EtatBase>(inst(slug, `base${suite ? `?${suite}` : ''}`));
};
export const urlExportBase = (slug: string, filtres: FiltresBaseWeb = {}) => {
  const suite = paramsBase(filtres).toString();
  return inst(slug, `base/export.csv${suite ? `?${suite}` : ''}`);
};
export type ApercuWaalaxy = {
  retenues: number;
  parties: number;
  ecartees: { opposition: number; exclusion: number; sansProfil: number; alerte: number };
  nonVerifiees: number;
};
export const fetchApercuWaalaxy = (slug: string, filtres: FiltresBaseWeb = {}) => {
  const suite = paramsBase(filtres).toString();
  return getJson<ApercuWaalaxy>(inst(slug, `base/export-waalaxy${suite ? `?${suite}` : ''}`));
};
export const urlExportWaalaxy = (slug: string, filtres: FiltresBaseWeb, partie: number) => {
  const params = paramsBase(filtres);
  params.set('partie', String(partie));
  return inst(slug, `base/export-waalaxy.csv?${params.toString()}`);
};
export const actualiserHistoriqueBase = (slug: string) =>
  sendJson<{ verifiees: number; trouvees: number }>(
    'POST',
    inst(slug, 'base/historique/actualiser'),
    {},
  );
export const supprimerFichesBase = (slug: string, ids: string[]) =>
  sendJson<{ ok: true }>('DELETE', inst(slug, 'base/fiches'), { ids });
export type SecteurWeb = { code: string; libelle: string };
export type CriteresWeb = {
  q?: string;
  secteurs: SecteurWeb[];
  departements: string[];
  effectifs: string[];
  categories: string[];
  caMin?: number;
  caMax?: number;
};
export type ResultatEntrepriseWeb = EntrepriseAnnuaireWeb & {
  finances: { annee: number; ca: number | null; resultat: number | null }[];
};
export type PageEntreprisesWeb = {
  resultats: ResultatEntrepriseWeb[];
  total: number;
  pages: number;
  page: number;
  dejaDansLaBase: string[];
};
export const interpreterEntreprisesBase = (slug: string, demande: string) =>
  sendJson<{ criteres: CriteresWeb; nonTraites: string[]; resume: string }>(
    'POST',
    inst(slug, 'base/entreprises/interpreter'),
    { demande },
  );
export const rechercherEntreprisesBase = (slug: string, criteres: CriteresWeb, page = 1) =>
  sendJson<PageEntreprisesWeb>('POST', inst(slug, 'base/entreprises/recherche'), {
    criteres,
    page,
  });
export const ajouterEntreprisesBase = (
  slug: string,
  sirens: string[],
  liste?: string,
  etiquette?: string,
) =>
  sendJson<{ ajoutees: number; existantes: number; introuvables: number }>(
    'POST',
    inst(slug, 'base/entreprises/ajouter'),
    { sirens, liste, etiquette },
  );
export const creerListeBase = (
  slug: string,
  nom: string,
  mandat?: string | null,
  type: 'contacts' | 'entreprises' = 'contacts',
) => sendJson<ResumeListeBase>('POST', inst(slug, 'base/listes'), { nom, mandat, type });
export type LigneEntrepriseBase = {
  id: string;
  siren: string;
  nom: string;
  ville: string | null;
  departement: string | null;
  naf: string | null;
  effectif: string | null;
  categorie: string | null;
  ca: number | null;
  nbContacts: number;
  listes: string[];
  signal: { gravite: GraviteSignal; nature: string; date: string } | null;
  signauxLe: string | null;
  siteWeb: string | null;
  standard: string | null;
};
export type GraviteSignal = 'alerte' | 'attention' | 'info';
export type SignalWeb = {
  id: string;
  date: string;
  famille: string;
  nature: string;
  gravite: GraviteSignal;
  detail: string | null;
  url: string | null;
};
export type SignauxWeb = { signaux: SignalWeb[]; verifieLe: string | null };
export const fetchSignauxEntreprise = (slug: string, id: string) =>
  getJson<SignauxWeb>(inst(slug, `base/entreprises/${id}/signaux`));
export const actualiserSignauxEntreprise = (slug: string, id: string) =>
  sendJson<SignauxWeb & { nouveaux: number }>(
    'POST',
    inst(slug, `base/entreprises/${id}/signaux/actualiser`),
    {},
  );
export const actualiserSignauxPlusieurs = (slug: string, ids: string[]) =>
  sendJson<{ verifiees: number; nouveaux: number; echecs: number }>(
    'POST',
    inst(slug, 'base/entreprises/signaux/actualiser'),
    { ids },
  );
export type AlerteSignauxWeb = {
  active: boolean;
  heure: string;
  dernierJour?: string;
  bilan?: string;
};
export const lireAlerteSignaux = (slug: string) =>
  getJson<AlerteSignauxWeb>(inst(slug, 'base/signaux/routine'));
export const enregistrerAlerteSignaux = (
  slug: string,
  reglages: { active: boolean; heure: string },
) => sendJson<AlerteSignauxWeb>('PUT', inst(slug, 'base/signaux/routine'), reglages);
export const lancerAlerteSignaux = (slug: string) =>
  sendJson<{
    verifiees: number;
    nouveaux: number;
    deposes: number;
    echecs: number;
    bilan: string;
  }>('POST', inst(slug, 'base/signaux/routine/lancer'), {});
export const fetchEntreprisesBase = (
  slug: string,
  { q, liste, signal, page }: { q?: string; liste?: string; signal?: string; page?: number },
) => {
  const params = new URLSearchParams();
  if (q?.trim()) params.set('q', q.trim());
  if (liste) params.set('liste', liste);
  if (signal) params.set('signal', signal);
  if (page) params.set('page', String(page));
  const suite = params.toString();
  return getJson<{ entreprises: LigneEntrepriseBase[]; total: number }>(
    inst(slug, `base/entreprises${suite ? `?${suite}` : ''}`),
  );
};
export type PointCarteWeb = {
  id: string;
  siren: string;
  nom: string;
  ville: string | null;
  latitude: number;
  longitude: number;
  nbContacts: number;
};
export const fetchCarteEntreprises = (
  slug: string,
  { q, liste }: { q?: string; liste?: string },
) => {
  const params = new URLSearchParams();
  if (q?.trim()) params.set('q', q.trim());
  if (liste) params.set('liste', liste);
  const suite = params.toString();
  return getJson<{ points: PointCarteWeb[]; sansCoordonnees: number; total: number }>(
    inst(slug, `base/entreprises/carte${suite ? `?${suite}` : ''}`),
  );
};
export type EtapeTourneeWeb = {
  id: string | null;
  nom: string;
  ville: string | null;
  adresse: string | null;
  latitude: number;
  longitude: number;
  distanceM: number;
  dureeS: number;
};
export type TourneeWeb = {
  etapes: EtapeTourneeWeb[];
  distanceM: number;
  dureeS: number;
  trace: [number, number][];
  source: 'routes' | 'estimation';
  ignorees: string[];
};
export const calculerTourneeBase = (slug: string, ids: string[], depart?: string) =>
  sendJson<TourneeWeb>('POST', inst(slug, 'base/tournee'), { ids, depart: depart || undefined });
export const ajouterEntreprisesALaListeBase = (slug: string, id: string, ids: string[]) =>
  sendJson<{ ajoutees: number }>('POST', inst(slug, `base/listes/${id}/entreprises`), { ids });
export const retirerEntreprisesDeLaListeBase = (slug: string, id: string, ids: string[]) =>
  sendJson<{ ok: true }>('DELETE', inst(slug, `base/listes/${id}/entreprises`), { ids });
export const majListeBase = (
  slug: string,
  id: string,
  patch: { nom?: string; mandat?: string | null },
) => sendJson<{ ok: true }>('PATCH', inst(slug, `base/listes/${id}`), patch);
export const supprimerListeBase = (slug: string, id: string) =>
  sendJson<{ ok: true }>('DELETE', inst(slug, `base/listes/${id}`), {});
export const ajouterALaListeBase = (slug: string, id: string, ids: string[]) =>
  sendJson<{ ajoutees: number }>('POST', inst(slug, `base/listes/${id}/fiches`), { ids });
export const retirerDeLaListeBase = (slug: string, id: string, ids: string[]) =>
  sendJson<{ ok: true }>('DELETE', inst(slug, `base/listes/${id}/fiches`), { ids });
export const etiqueterBase = (
  slug: string,
  ids: string[],
  etiquettes: { ajouter?: string[]; retirer?: string[] },
) => sendJson<{ ok: true }>('POST', inst(slug, 'base/tags'), { ids, ...etiquettes });
export type EntrepriseAnnuaireWeb = {
  siren: string;
  nom: string;
  naf: string | null;
  categorie: string | null;
  effectif: string | null;
  adresse: string | null;
  ville: string | null;
  active: boolean;
};
export type EntrepriseBaseWeb = EntrepriseAnnuaireWeb & {
  id: string;
  formeJuridique: string | null;
  creeLe: string | null;
  oppositionDiffusion: boolean;
  etablissementsOuverts: number | null;
  siteWeb: string | null;
  siteTelephones: string[];
  siteEmails: string[];
  linkedin: string | null;
  siteConfirme: boolean;
  siteLuLe: string | null;
  finances: { annee: number; ca: number | null; resultat: number | null }[];
  dirigeants: { nom: string; fonction: string | null; societe: boolean }[];
};
export const fetchCandidatsEntreprise = (slug: string, ficheId: string) =>
  getJson<{ candidats: EntrepriseAnnuaireWeb[] }>(
    inst(slug, `base/fiches/${ficheId}/entreprise/candidats`),
  );
export const rattacherEntrepriseBase = (slug: string, ficheId: string, siren: string) =>
  sendJson<{ entreprise: EntrepriseBaseWeb; rattachees: number }>(
    'POST',
    inst(slug, `base/fiches/${ficheId}/entreprise`),
    { siren },
  );
export const detacherEntrepriseBase = (slug: string, ficheId: string) =>
  sendJson<{ ok: true }>('DELETE', inst(slug, `base/fiches/${ficheId}/entreprise`), {});
export const lireSiteEntrepriseBase = (slug: string, id: string, url?: string) =>
  sendJson<EntrepriseBaseWeb>(
    'POST',
    inst(slug, `base/entreprises/${id}/site`),
    url ? { url } : {},
  );
export const fetchEntrepriseBase = (slug: string, id: string) =>
  getJson<EntrepriseBaseWeb>(inst(slug, `base/entreprises/${id}`));
export const majConformiteBase = (
  slug: string,
  id: string,
  patch: { opposition?: boolean; exclusion?: ExclusionBase | null; emailInvalide?: boolean },
) => sendJson<{ ok: true }>('PATCH', inst(slug, `base/fiches/${id}`), patch);
export type RoutineBrouillonsVue = {
  active: boolean;
  heure: string;
  dernierJour?: string;
  bilan?: string;
};
export const lireRoutineBrouillons = (slug: string) =>
  getJson<RoutineBrouillonsVue>(inst(slug, 'prospection/routine'));
export const sauverRoutineBrouillons = (slug: string, { active, heure }: RoutineBrouillonsVue) =>
  sendJson<RoutineBrouillonsVue>('PUT', inst(slug, 'prospection/routine'), { active, heure });

export type RoutineProspectsVue = {
  active: boolean;
  consignes: string;
  nombre: number;
  heure: string;
  dernierJour?: string;
  bilan?: string;
};

export const lireRoutineProspects = (slug: string) =>
  getJson<RoutineProspectsVue>(inst(slug, 'base/recherche/routine'));

export const sauverRoutineProspects = (
  slug: string,
  { active, consignes, nombre, heure }: RoutineProspectsVue,
) =>
  sendJson<RoutineProspectsVue>('PUT', inst(slug, 'base/recherche/routine'), {
    active,
    consignes,
    nombre,
    heure,
  });

export type ProspectRecherche = {
  entreprise: string;
  prenom: string;
  nom: string;
  fonction: string;
  email: string | null;
  linkedin: string | null;
  source: string;
  qualification: string;
};

export const rechercherProspectsBase = (slug: string, consignes: string, nombre: number) =>
  sendJson<ProspectRecherche[]>('POST', inst(slug, 'base/recherche'), { consignes, nombre });

export const creerImportBase = (
  slug: string,
  payload: {
    nomFichier: string;
    contenuBase64?: string;
    texte?: string;
    provenance: string;
    mandat?: string;
  },
) => sendJson<ImportBase[]>('POST', inst(slug, 'base/imports'), payload);
export const fetchImportBase = (slug: string, id: string, statut: StatutLigneBase = 'pret') =>
  getJson<ImportBase>(inst(slug, `base/imports/${id}?statut=${statut}`));
export const reglerCorrespondanceBase = (
  slug: string,
  id: string,
  correspondance: Record<string, number | null>,
) =>
  sendJson<ImportBase>('PUT', inst(slug, `base/imports/${id}/correspondance`), { correspondance });
export const completerLigneBase = (
  slug: string,
  id: string,
  numero: number,
  champs: { entreprise?: string; nom?: string },
) => sendJson<LigneImportBase>('PATCH', inst(slug, `base/imports/${id}/lignes/${numero}`), champs);
export const integrerImportBase = (slug: string, id: string) =>
  sendJson<{ creees: number; fusionnees: number; restantes: number }>(
    'POST',
    inst(slug, `base/imports/${id}/integrer`),
    {},
  );
export const annulerImportBase = (slug: string, id: string) =>
  sendJson<{ ok: true }>('DELETE', inst(slug, `base/imports/${id}`), {});

export type ApportContactBase = {
  prenom?: string;
  nom?: string;
  email?: string;
  telephone?: string;
  fonction?: string;
  linkedin?: string;
};
export const enrichirFicheBase = (slug: string, id: string, apport: ApportContactBase) =>
  sendJson<{ zone: ZoneBase }>('POST', inst(slug, `base/fiches/${id}/enrichir`), apport);

// Rapprochement avec la boîte Gmail d'un mandat (lecture seule, depuis le début du mandat).
export type MandatBase = { slug: string; nom: string; debutMandat: string | null };
export type RapportBoiteBase = {
  messages: number;
  contactes: number;
  reponses: number;
  autos: number;
  bounces: number;
  jamaisContactes: number;
};
export type EtatRapprochementBase = {
  etat: 'en_cours' | 'termine' | 'echec';
  mandat: string;
  depuis: string;
  lus: number;
  total: number;
  rapport?: RapportBoiteBase;
  erreur?: string;
} | null;
export const fetchMandatsBase = (slug: string) => getJson<MandatBase[]>(inst(slug, 'base/mandats'));
export const majDebutMandatBase = (slug: string, mandat: string, debut: string | null) =>
  sendJson<{ ok: true }>('PUT', inst(slug, `base/mandats/${encodeURIComponent(mandat)}`), {
    debut,
  });
export const fetchRapprochementBase = (slug: string) =>
  getJson<EtatRapprochementBase>(inst(slug, 'base/rapprochement-mail'));
export const lancerRapprochementBase = (slug: string, mandat: string) =>
  sendJson<EtatRapprochementBase>('POST', inst(slug, 'base/rapprochement-mail'), { mandat });

// Réponses reçues : classées par Claude (routine « Base vivante »), validées par le pilote.
export type ClasseReponseBase =
  | 'sans_reponse'
  | 'repondu'
  | 'interesse'
  | 'pas_interesse'
  | 'mauvais_interlocuteur'
  | 'reponse_auto'
  | 'ne_plus_contacter';
export type ReponseBase = {
  id: string;
  entreprise: string;
  contact: string;
  mandat: string;
  recuLe: string;
  objet: string | null;
  extrait: string;
  classe: ClasseReponseBase | null;
};
export const fetchReponsesBase = (slug: string) =>
  getJson<{ aValider: ReponseBase[]; aClasser: number }>(inst(slug, 'base/reponses'));
export const validerReponseBase = (slug: string, id: string, classe: ClasseReponseBase) =>
  sendJson<{ ok: true }>('POST', inst(slug, `base/reponses/${id}/valider`), { classe });
export const entrerRepondantsBase = (slug: string) =>
  sendJson<{ cree: number; existant: number; simulation: number; refuse: number }>(
    'POST',
    inst(slug, 'base/crm/repondants'),
    {},
  );

// Transfert d'objets entre instances (src/transfert) : déplacement, ou copie pour un miroir d'outil.
export type TypeTransfert = 'sujet' | 'tache' | 'affaire' | 'contact' | 'entreprise' | 'rdv';
export type RefTransfert = { type: TypeTransfert; id: string };
export type NoeudTransfert = RefTransfert & {
  libelle: string;
  mode: 'deplace' | 'copie';
  obligatoire: boolean;
};
export type ApercuTransfert = {
  racine: NoeudTransfert;
  noeuds: NoeudTransfert[];
  liensRetires: string[];
  avertissements: string[];
  copieExistante: RefTransfert | null;
};
export type DemandeTransfert = RefTransfert & {
  instanceOrigine: string;
  instanceCible: string;
  exclusions: RefTransfert[];
  copierQuandMeme?: boolean;
};
export const fetchDroitTransfert = (slug: string) =>
  getJson<{ autorise: boolean }>(inst(slug, 'transfert/droit'));
export const apercuTransfert = (slug: string, demande: DemandeTransfert) =>
  sendJson<ApercuTransfert>('POST', inst(slug, 'transfert/apercu'), demande);
export const lancerTransfert = (slug: string, demande: DemandeTransfert) =>
  sendJson<{ deplaces: number; copies: number; racine: RefTransfert & { instance: string } }>(
    'POST',
    inst(slug, 'transfert'),
    demande,
  );

// Atelier stratégique (bêta) : stratégie, objectifs, ICP et feuille de route d'une entreprise.
export type AtelierListe = {
  id: string;
  entrepriseId: string;
  titre: string;
  etape: number;
  etapeMax: number;
  nbActions: number;
  createdAt: string;
  updatedAt: string;
};
export type AtelierDetail = Omit<AtelierListe, 'nbActions'> & { etat: Record<string, unknown> };

export const fetchAteliers = (slug: string) =>
  getJson<AtelierListe[]>(inst(slug, 'ateliers-strategie'));
export const fetchAtelier = (slug: string, id: string) =>
  getJson<AtelierDetail>(inst(slug, `ateliers-strategie/${encodeURIComponent(id)}`));
export const creerAtelier = (slug: string, entrepriseId: string, titre: string) =>
  sendJson<AtelierDetail>('POST', inst(slug, 'ateliers-strategie'), { entrepriseId, titre });
export const importerAtelier = (
  slug: string,
  entrepriseId: string,
  titre: string,
  sauvegarde: unknown,
) =>
  sendJson<AtelierDetail>('POST', inst(slug, 'ateliers-strategie/import'), {
    entrepriseId,
    titre,
    sauvegarde,
  });
// `keepalive` : la requête survit à la fermeture de l'onglet (le navigateur la limite à 64 Ko).
export const majAtelier = (
  slug: string,
  id: string,
  patch: { titre?: string; etat?: object },
  options?: { keepalive?: boolean },
) =>
  request<AtelierDetail>(inst(slug, `ateliers-strategie/${encodeURIComponent(id)}`), {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(patch),
    ...(options?.keepalive ? { keepalive: true } : {}),
  });
export const supprimerAtelier = (slug: string, id: string) =>
  sendJson<{ ok: true }>('DELETE', inst(slug, `ateliers-strategie/${encodeURIComponent(id)}`), {});

// Plan d'action (bêta) : le socle de chaque mission (voir src/plan-action). Les dates sont des jours « AAAA-MM-JJ ».
export type NaturePlan = 'commercial' | 'formel';
export type StatutPlan = 'brouillon' | 'valide' | 'envoye' | 'actif' | 'clos';
export type StatutActionPlan = 'a_venir' | 'en_cours' | 'faite' | 'bloquee' | 'abandonnee';
export type CampPlan = 'simatis' | 'client' | 'tiers';
export type RolePlan = 'R' | 'A' | 'C' | 'I';
export type TypeJalonPlan = 'jalon' | 'revue' | 'bilan' | 'decision';
export type GenreElement =
  'phases' | 'acteurs' | 'chantiers' | 'actions' | 'responsabilites' | 'jalons';

// Le premier jet demandé à Claude : en attente, ou refusé avec son message.
export type BrouillonPlan = {
  statut: 'demandee' | 'echec';
  source: 'diagnostic' | 'notes';
  demandeLe: string;
  texte?: string;
  consigne?: string;
  erreur?: string;
};
// La conversation de modification : ce que Marc demande, ce que Claude propose.
export type ChangementPlan = { operation: Record<string, unknown>; resume: string };
export type MessagePlan = {
  id: string;
  de: 'marc' | 'claude';
  texte: string;
  creeLe: string;
  changements?: ChangementPlan[];
  statut?: 'en_attente' | 'appliquee' | 'ecartee';
  appliquees?: number[];
};
export type ConversationPlan = {
  messages: MessagePlan[];
  enCours: { demandeLe: string } | null;
  erreur?: string;
};
export type PlanListe = {
  id: string;
  nature: NaturePlan;
  entrepriseId: string | null;
  entrepriseNom: string | null;
  titre: string;
  statut: StatutPlan;
  originePlanId: string | null;
  brouillon: BrouillonPlan | null;
  conversation: ConversationPlan | null;
  demarrage: string | null;
  nbChantiers: number;
  nbActions: number;
  nbRetards: number;
  prochainJalon: { libelle: string; date: string } | null;
  createdAt: string;
  updatedAt: string;
};
export type PlanEntete = Omit<
  PlanListe,
  'entrepriseNom' | 'nbChantiers' | 'nbActions' | 'nbRetards' | 'prochainJalon'
> & {
  sourceType: 'diagnostic' | 'atelier' | 'discussions' | 'autre';
  sourceRef: string | null;
  demarrageConfirme: boolean;
  notePrivee: string | null;
};
export type PlanPhaseLigne = { id: string; libelle: string; debut: string; fin: string };
export type PlanActeurLigne = {
  id: string;
  camp: CampPlan;
  contactId: string | null;
  libelle: string;
  domaine: string | null;
  profil: 'dirigeant' | 'membre' | null;
};
export type PlanChantierLigne = {
  id: string;
  numero: number;
  titre: string;
  priorite: string | null;
  couleur: string | null;
};
export type PlanActionDetail = {
  id: string;
  chantierId: string;
  parentId: string | null;
  ref: string;
  titre: string;
  livrable: string | null;
  debut: string | null;
  fin: string | null;
  continue: boolean;
  statut: StatutActionPlan;
  avancement: number | null;
  notePrivee: string | null;
};
export type PlanResponsabiliteLigne = {
  id: string;
  actionId: string;
  acteurId: string;
  role: RolePlan;
  du: string | null;
  au: string | null;
};
export type PlanJalonLigne = {
  id: string;
  date: string;
  libelle: string;
  type: TypeJalonPlan;
  actionId: string | null;
  // Le jour où le jalon a été coché atteint ; vide tant qu'il ne l'est pas.
  atteintLe: string | null;
};
export type PlanComplet = {
  plan: PlanEntete;
  phases: PlanPhaseLigne[];
  acteurs: PlanActeurLigne[];
  chantiers: PlanChantierLigne[];
  actions: PlanActionDetail[];
  responsabilites: PlanResponsabiliteLigne[];
  jalons: PlanJalonLigne[];
};

const planUrl = (slug: string, id?: string, suite = '') =>
  inst(slug, `plans-action${id ? `/${encodeURIComponent(id)}` : ''}${suite}`);
export const fetchPlans = (slug: string) => getJson<PlanListe[]>(planUrl(slug));
// Dans l'espace de Marc : les plans de ses mandats actifs, chacun avec l'espace où il vit.
export type PlanDeMandat = PlanListe & { instanceSlug: string; instanceNom: string };
export const fetchPlansDesMandats = (slug: string) =>
  getJson<PlanDeMandat[]>(`${planUrl(slug)}/mandats`);
export const fetchPlan = (slug: string, id: string) => getJson<PlanComplet>(planUrl(slug, id));
export const creerPlan = (
  slug: string,
  input: { titre: string; nature: NaturePlan; entrepriseId?: string },
) => sendJson<PlanEntete>('POST', planUrl(slug), input);
export const creerPlanExemple = (slug: string) =>
  sendJson<PlanEntete>('POST', planUrl(slug, undefined, '/exemple'), {});
export const modifierPlan = (slug: string, id: string, patch: Record<string, unknown>) =>
  sendJson<PlanEntete>('PATCH', planUrl(slug, id), patch);
export const decalerPlan = (slug: string, id: string, demarrage: string) =>
  sendJson<{ jours: number; plan: PlanEntete }>('POST', planUrl(slug, id, '/decaler'), {
    demarrage,
  });
// Calculé à la lecture par le serveur : jamais saisi.
export type SuiviPlan = {
  avancement: { faites: number; total: number; pourcentage: number };
  retards: { ref: string; titre: string; fin: string; jours: number }[];
  jalonsManques: { libelle: string; date: string; jours: number }[];
  prochainsJalons: { libelle: string; date: string; type: string }[];
};
export type EntreeHistoriquePlan = {
  id: string;
  quand: string;
  acteur: string;
  resume: string;
  raison: string | null;
};
export const fetchSuiviPlan = (slug: string, id: string) =>
  getJson<SuiviPlan>(planUrl(slug, id, '/suivi'));
export const fetchHistoriquePlan = (slug: string, id: string) =>
  getJson<EntreeHistoriquePlan[]>(planUrl(slug, id, '/historique'));
// Les tâches liées aux actions d'un plan, par identifiant d'action (le lien se fait depuis le cockpit).
export type TacheDeAction = {
  id: string;
  titre: string;
  echeance: string | null;
  dureeMinutes: number | null;
  fait: boolean;
};
export const fetchTachesPlan = (slug: string, id: string) =>
  getJson<Record<string, TacheDeAction[]>>(planUrl(slug, id, '/taches'));
export type RevuePlan = {
  id: string;
  jalonId: string | null;
  date: string;
  statut: 'preparee' | 'tenue';
  preparation: {
    suivi: SuiviPlan;
    changements: string[];
    indicateurs?: {
      libelle: string;
      unite: UniteIndicateur;
      valeur: number | null;
      cible: number | null;
      tendance: 'hausse' | 'baisse' | 'stable' | null;
      favorable: boolean | null;
      progression: number | null;
    }[];
  };
  compteRendu: string | null;
  tenueLe: string | null;
  createdAt: string;
};
export const fetchRevuesPlan = (slug: string, id: string) =>
  getJson<RevuePlan[]>(planUrl(slug, id, '/revues'));
export const preparerRevuePlan = (
  slug: string,
  id: string,
  entree: { jalonId?: string; date?: string },
) => sendJson<RevuePlan>('POST', planUrl(slug, id, '/revues'), entree);
export const modifierRevuePlan = (
  slug: string,
  id: string,
  revueId: string,
  patch: { compteRendu?: string | null; statut?: 'tenue' },
) =>
  sendJson<RevuePlan>('PATCH', planUrl(slug, id, `/revues/${encodeURIComponent(revueId)}`), patch);
export const supprimerRevuePlan = (slug: string, id: string, revueId: string) =>
  sendJson<{ ok: true }>('DELETE', planUrl(slug, id, `/revues/${encodeURIComponent(revueId)}`), {});
export const demanderDecisionsRevue = (slug: string, id: string, revueId: string) =>
  sendJson<ConversationPlan>(
    'POST',
    planUrl(slug, id, `/revues/${encodeURIComponent(revueId)}/decisions`),
    {},
  );
export type VersionPlan = {
  numero: number;
  libelle: string | null;
  createdAt: string;
  reference: boolean;
};
export const fetchVersionsPlan = (slug: string, id: string) =>
  getJson<VersionPlan[]>(planUrl(slug, id, '/versions'));
export type VersionPlanContenu = { numero: number; libelle: string | null; contenu: PlanComplet };
export const fetchVersionPlan = (slug: string, id: string, numero: number) =>
  getJson<VersionPlanContenu>(planUrl(slug, id, `/versions/${numero}`));

export type UniteIndicateur = 'nombre' | 'euros' | 'pourcent';
export type FrequenceIndicateur = 'semaine' | 'mois' | 'trimestre';
export type MesureIndicateur =
  | 'rdv'
  | 'opportunites_creees'
  | 'commandes_signees'
  | 'activites'
  | 'opportunites_chaudes'
  | 'pipeline'
  | 'avancement_plan'
  | 'manuelle';
export type FicheMesure = {
  mesure: Exclude<MesureIndicateur, 'manuelle'>;
  libelle: string;
  unite: UniteIndicateur;
  nature: 'periode' | 'instant';
  description: string;
};
export type ReleveIndicateur = { periode: string; valeur: number; origine: 'auto' | 'manuel' };
export type IndicateurPlan = {
  id: string;
  libelle: string;
  mesure: MesureIndicateur;
  unite: UniteIndicateur;
  frequence: FrequenceIndicateur;
  sens: 'hausse' | 'baisse';
  cible: number | null;
  valeurDepart: number | null;
  debut: string;
  releves: ReleveIndicateur[];
  derniere: { periode: string; valeur: number } | null;
  tendance: 'hausse' | 'baisse' | 'stable' | null;
  favorable: boolean | null;
  progression: number | null;
};
export type IndicateursPlan = { catalogue: FicheMesure[]; indicateurs: IndicateurPlan[] };
export const fetchIndicateursPlan = (slug: string, id: string) =>
  getJson<IndicateursPlan>(planUrl(slug, id, '/indicateurs'));
export const releverIndicateursPlan = (slug: string, id: string) =>
  sendJson<IndicateursPlan>('POST', planUrl(slug, id, '/indicateurs/relever'), {});
export const creerIndicateurPlan = (
  slug: string,
  id: string,
  valeurs: {
    libelle: string;
    mesure: MesureIndicateur;
    unite?: UniteIndicateur;
    frequence?: FrequenceIndicateur;
    sens?: 'hausse' | 'baisse';
    cible?: number | null;
    valeurDepart?: number | null;
  },
) => sendJson<IndicateurPlan>('POST', planUrl(slug, id, '/indicateurs'), valeurs);
export const modifierIndicateurPlan = (
  slug: string,
  id: string,
  indId: string,
  patch: {
    libelle?: string;
    sens?: 'hausse' | 'baisse';
    cible?: number | null;
    valeurDepart?: number | null;
  },
) => sendJson<IndicateurPlan>('PATCH', planUrl(slug, id, `/indicateurs/${indId}`), patch);
export const supprimerIndicateurPlan = (slug: string, id: string, indId: string) =>
  sendJson<{ ok: true }>('DELETE', planUrl(slug, id, `/indicateurs/${indId}`), {});
export const saisirReleveIndicateur = (
  slug: string,
  id: string,
  indId: string,
  valeurs: { periode: string; valeur: number },
) =>
  sendJson<ReleveIndicateur>('POST', planUrl(slug, id, `/indicateurs/${indId}/releves`), valeurs);
export const supprimerReleveIndicateur = (
  slug: string,
  id: string,
  indId: string,
  periode: string,
) =>
  sendJson<{ ok: true }>(
    'DELETE',
    planUrl(slug, id, `/indicateurs/${indId}/releves/${periode}`),
    {},
  );

export type DateContratPlan = {
  id: string;
  date: string;
  libelle: string;
  actionId: string | null;
};
export const fetchDatesContrat = (slug: string, id: string) =>
  getJson<DateContratPlan[]>(planUrl(slug, id, '/contrat'));
export const ajouterDateContrat = (
  slug: string,
  id: string,
  valeurs: { libelle: string; date: string; actionId?: string | null },
) => sendJson<DateContratPlan>('POST', planUrl(slug, id, '/contrat'), valeurs);
export const modifierDateContrat = (
  slug: string,
  id: string,
  dateId: string,
  patch: { libelle?: string; date?: string; actionId?: string | null },
) => sendJson<DateContratPlan>('PATCH', planUrl(slug, id, `/contrat/${dateId}`), patch);
export const supprimerDateContrat = (slug: string, id: string, dateId: string) =>
  sendJson<{ ok: true }>('DELETE', planUrl(slug, id, `/contrat/${dateId}`), {});
export const figerVersionPlan = (slug: string, id: string, libelle?: string) =>
  sendJson<{ numero: number }>('POST', planUrl(slug, id, '/versions'), libelle ? { libelle } : {});
export const importerAtelierPlan = (slug: string, id: string, atelier: unknown) =>
  sendJson<{ ok: true }>('POST', planUrl(slug, id, '/import-atelier'), atelier);
export const demanderBrouillonPlan = (
  slug: string,
  id: string,
  demande: { source: 'diagnostic' | 'notes'; texte?: string; consigne?: string },
) => sendJson<BrouillonPlan>('POST', planUrl(slug, id, '/brouillon'), demande);
export const annulerBrouillonPlan = (slug: string, id: string) =>
  sendJson<{ ok: true }>('DELETE', planUrl(slug, id, '/brouillon'), {});
export const poserQuestionPlan = (slug: string, id: string, texte: string) =>
  sendJson<ConversationPlan>('POST', planUrl(slug, id, '/conversation'), { texte });
export const annulerQuestionPlan = (slug: string, id: string) =>
  sendJson<{ ok: true }>('DELETE', planUrl(slug, id, '/conversation'), {});
export const appliquerChangementsPlan = (
  slug: string,
  id: string,
  messageId: string,
  indices?: number[],
) =>
  sendJson<{ ok: true }>(
    'POST',
    planUrl(slug, id, `/conversation/${encodeURIComponent(messageId)}/appliquer`),
    indices ? { indices } : {},
  );
export const ecarterChangementsPlan = (slug: string, id: string, messageId: string) =>
  sendJson<{ ok: true }>(
    'POST',
    planUrl(slug, id, `/conversation/${encodeURIComponent(messageId)}/ecarter`),
    {},
  );
export type PlanCommercialDisponible = {
  id: string;
  titre: string;
  demarrage: string | null;
  statut: StatutPlan;
  nbChantiers: number;
  nbActions: number;
  dejaCopie: boolean;
};
export const fetchPlansCommerciaux = (slug: string) =>
  getJson<PlanCommercialDisponible[]>(planUrl(slug, undefined, '/commerciaux'));
export const creerPlanFormel = (
  slug: string,
  input: { planCommercialId: string; demarrage?: string },
) => sendJson<PlanEntete>('POST', planUrl(slug, undefined, '/depuis-commercial'), input);
export const supprimerPlan = (slug: string, id: string) =>
  sendJson<{ ok: true }>('DELETE', planUrl(slug, id), {});
export const ajouterElementPlan = (
  slug: string,
  id: string,
  genre: GenreElement,
  valeurs: Record<string, unknown>,
) => sendJson<{ id: string }>('POST', planUrl(slug, id, `/${genre}`), valeurs);
export const modifierElementPlan = (
  slug: string,
  id: string,
  genre: GenreElement,
  elementId: string,
  patch: Record<string, unknown>,
) =>
  sendJson<{ id: string }>(
    'PATCH',
    planUrl(slug, id, `/${genre}/${encodeURIComponent(elementId)}`),
    patch,
  );
export const supprimerElementPlan = (
  slug: string,
  id: string,
  genre: GenreElement,
  elementId: string,
) =>
  sendJson<{ ok: true }>(
    'DELETE',
    planUrl(slug, id, `/${genre}/${encodeURIComponent(elementId)}`),
    {},
  );

// Prospection : compteur du jour, statistiques et signatures (voir src/prospection).
export type StatsProspection = {
  jour: number;
  objectif: number;
  semaine: number;
  reponses: number;
  rdv: number;
  parTheme: Record<string, number>;
  parTouche: Record<string, number>;
  relancesFaites: number;
  relancesRestantes: number;
  aConfirmer: number;
};
export type SignatureProspection = {
  id: string;
  nom: string;
  // Dans les nouveaux messages et les campagnes, puis dans les réponses.
  defaut: boolean;
  defautReponse: boolean;
  typeMime: string;
  largeur: number;
  lien: string | null;
  alt: string;
};
export type OffreCampagne = 'vma' | 'diagnostic' | 'les-deux' | 'kairos';
export type ReglageCampagne = {
  offre: OffreCampagne;
  creneaux: boolean;
  signatureId: string | null;
  suivi: { type: 'courte' | 'longue' | 'date'; date?: string };
  touchesMax: number;
  style?: string;
};
export type ResultatCampagne = {
  brouillons: number;
  simulation: boolean;
  suivisCrees: number;
  suivisNonCrees: number;
  clos: number;
  faites: number;
  echecs: number;
  // Mails encore à relire : la campagne reste ouverte.
  restants?: number;
  // Vrai : les mails sont partis ; faux : brouillons créés dans la messagerie.
  envoye: boolean;
};
export type CampagneResume = {
  id: string;
  mode: 'relance' | 'froid' | 'reponse';
  statut: StatutCampagne;
  creeLe: string;
  brouillons: number;
  envoyes?: number;
  resultat: ResultatCampagne | null;
};
export type VueProspection = {
  stats: StatsProspection;
  signatures: SignatureProspection[];
  recentes: CampagneResume[];
  enCours: string | null;
  nbEnCours: number;
  froid: { disponibles: number; aRelancer: number };
  // Les deux verrous d'écriture sont ouverts : « Valider et envoyer » est proposé.
  envoiPossible: boolean;
};
export type StatutCampagne = 'redaction' | 'relecture' | 'terminee' | 'erreur';
export type EtatBrouillon = 'a_rediger' | 'pret' | 'a_verifier' | 'ecarte' | 'cree';
export type SuiviBrouillon = 'delai' | 'citee' | 'clos';
export type BrouillonCampagne = {
  id: string;
  contactNom: string;
  contactEmail: string;
  societe: string | null;
  touche: number;
  etat: EtatBrouillon;
  objet: string | null;
  corps: string | null;
  note: string | null;
  // Demande de reformulation en attente de Claude (le mail est alors `a_rediger`).
  consigne: string | null;
  suiviType: SuiviBrouillon;
  suiviDate: string | null;
};
export type CampagneProspection = {
  id: string;
  mode: 'relance' | 'froid' | 'reponse';
  statut: StatutCampagne;
  reglage: ReglageCampagne;
  erreur: string | null;
  resultat: ResultatCampagne | null;
  brouillons: BrouillonCampagne[];
};
export type TacheRelance = {
  id: string;
  titre: string;
  contactNom: string | null;
  societe: string | null;
  echeance: string | null;
  touche: number;
  utilisable: boolean;
  suggestion: { contactId: string; contactNom: string; societe: string | null } | null;
};
export const fetchProspection = (slug: string) =>
  getJson<VueProspection>(inst(slug, 'prospection'));
// Un mail d'une action de la séquence, écrit dans la messagerie avec la signature choisie. En
// simulation (écritures réelles fermées), rien n'est parti : l'action ne doit pas être clôturée.
export const envoyerMailRelanceProspection = (
  slug: string,
  mail: {
    to: string;
    objet: string;
    corps: string;
    signatureId: string | null;
    threadId?: string;
    mode: 'brouillon' | 'envoi';
  },
) => sendJson<{ simulation: boolean }>('POST', inst(slug, 'prospection/mail-relance'), mail);
export const reglerObjectifProspection = (slug: string, objectif: number) =>
  sendJson<{ ok: true }>('PUT', inst(slug, 'prospection/objectif'), { objectif });
export type ImageSignature = { typeMime: string; imageBase64: string };
export const fetchSignatures = (slug: string) =>
  getJson<SignatureProspection[]>(inst(slug, 'prospection/signatures'));
export const ajouterSignatureProspection = (
  slug: string,
  signature: ImageSignature & { nom: string },
) => sendJson<SignatureProspection>('POST', inst(slug, 'prospection/signatures'), signature);
export const modifierSignatureProspection = (
  slug: string,
  id: string,
  champs: Partial<Omit<SignatureProspection, 'id' | 'typeMime'>>,
) =>
  sendJson<{ ok: true }>(
    'PATCH',
    inst(slug, `prospection/signatures/${encodeURIComponent(id)}`),
    champs,
  );
// Une image remplacée garde son adresse : sans numéro, le navigateur remontrerait l'ancienne.
const versionsSignatures = new Map<string, number>();
export const remplacerImageSignature = async (slug: string, id: string, image: ImageSignature) => {
  await sendJson<{ ok: true }>(
    'PUT',
    inst(slug, `prospection/signatures/${encodeURIComponent(id)}/image`),
    image,
  );
  versionsSignatures.set(id, (versionsSignatures.get(id) ?? 0) + 1);
};
export const supprimerSignatureProspection = (slug: string, id: string) =>
  sendJson<{ ok: true }>(
    'DELETE',
    inst(slug, `prospection/signatures/${encodeURIComponent(id)}`),
    {},
  );
export const urlImageSignature = (slug: string, id: string) => {
  const version = versionsSignatures.get(id);
  return `${inst(slug, `prospection/signatures/${encodeURIComponent(id)}/image`)}${version ? `?v=${version}` : ''}`;
};
export const fetchTachesRelance = (slug: string) =>
  getJson<TacheRelance[]>(inst(slug, 'prospection/taches-relance'));
export const creerCampagneRelance = (
  slug: string,
  tacheIds: string[],
  reglage: ReglageCampagne,
  // Contact choisi pour une tâche que le CRM ne relie à personne : tâche => contact.
  liens: Record<string, string> = {},
) =>
  sendJson<{ campagneId: string; refusees: { tacheId: string; raison: string }[] }>(
    'POST',
    inst(slug, 'prospection/campagnes'),
    { mode: 'relance', tacheIds, reglage, ...(Object.keys(liens).length ? { liens } : {}) },
  );
export const fetchCampagne = (slug: string, id: string) =>
  getJson<CampagneProspection>(inst(slug, `prospection/campagnes/${encodeURIComponent(id)}`));
export const modifierBrouillonCampagne = (
  slug: string,
  campagneId: string,
  brouillonId: string,
  champs: {
    objet?: string;
    corps?: string;
    etat?: 'pret' | 'ecarte';
    suiviType?: SuiviBrouillon;
    suiviDate?: string | null;
  },
) =>
  sendJson<BrouillonCampagne>(
    'PATCH',
    inst(
      slug,
      `prospection/campagnes/${encodeURIComponent(campagneId)}/brouillons/${encodeURIComponent(brouillonId)}`,
    ),
    champs,
  );
export const finaliserCampagne = (
  slug: string,
  id: string,
  mode: 'brouillons' | 'envoi' = 'brouillons',
  // Ces mails seulement ; sinon tous ceux qui sont prêts.
  ids?: string[],
) =>
  sendJson<ResultatCampagne>(
    'POST',
    inst(slug, `prospection/campagnes/${encodeURIComponent(id)}/finaliser`),
    { mode, ...(ids ? { ids } : {}) },
  );
export const reformulerBrouillonCampagne = (
  slug: string,
  campagneId: string,
  brouillonId: string,
  consigne: string,
) =>
  sendJson<{ ok: true }>(
    'POST',
    inst(
      slug,
      `prospection/campagnes/${encodeURIComponent(campagneId)}/brouillons/${encodeURIComponent(brouillonId)}/reformuler`,
    ),
    { consigne },
  );
// Même demande pour plusieurs mails d'un coup (`ids`), ou pour tous ceux qui peuvent l'être.
export const reformulerBrouillonsCampagne = (
  slug: string,
  campagneId: string,
  consigne: string,
  ids?: string[],
) =>
  sendJson<{ reformules: number }>(
    'POST',
    inst(slug, `prospection/campagnes/${encodeURIComponent(campagneId)}/reformuler`),
    { consigne, ...(ids ? { ids } : {}) },
  );
export const abandonnerCampagne = (slug: string, id: string) =>
  sendJson<{ abandonnees: number }>(
    'DELETE',
    inst(slug, `prospection/campagnes/${encodeURIComponent(id)}`),
    {},
  );
export const abandonnerCampagnesEnCours = (slug: string) =>
  sendJson<{ abandonnees: number }>('DELETE', inst(slug, 'prospection/campagnes-en-cours'), {});
export const relancerRedaction = (slug: string, id: string) =>
  sendJson<{ ok: true }>(
    'POST',
    inst(slug, `prospection/campagnes/${encodeURIComponent(id)}/relancer`),
    {},
  );
export const rapprocherEnvoisProspection = (slug: string) =>
  sendJson<{ envoyes: number }>('POST', inst(slug, 'prospection/rapprocher'), {});

// Prospection à froid : contacts de la base vivante.
export type ContactFroid = {
  id: string;
  nom: string;
  entreprise: string;
  fonction: string | null;
  touche: number;
};
export type ContactAConfirmer = {
  id: string;
  nom: string;
  entreprise: string;
  touches: number;
  touchesMax: number;
  derniereLe: string | null;
};
export const fetchEchantillon = (slug: string, nombre: number, filtre: string) =>
  getJson<ContactFroid[]>(
    inst(
      slug,
      `prospection/echantillon?nombre=${nombre}${filtre.trim() ? `&filtre=${encodeURIComponent(filtre.trim())}` : ''}`,
    ),
  );
export const creerCampagneFroid = (slug: string, baseIds: string[], reglage: ReglageCampagne) =>
  sendJson<{ campagneId: string; refusees: { baseId: string; raison: string }[] }>(
    'POST',
    inst(slug, 'prospection/campagnes'),
    { mode: 'froid', baseIds, reglage },
  );
export const fetchEpuises = (slug: string) =>
  getJson<ContactAConfirmer[]>(inst(slug, 'prospection/epuises'));
export const confirmerEpuisesProspection = (slug: string, ids: string[]) =>
  sendJson<{ modifies: number }>('POST', inst(slug, 'prospection/epuises/confirmer'), { ids });
export const garderContactsProspection = (slug: string, ids: string[]) =>
  sendJson<{ modifies: number }>('POST', inst(slug, 'prospection/epuises/garder'), { ids });

// Réponse d'un contact à une campagne de prospection, reconnue dans l'Inbox.
export type ReponseCampagne = {
  occurrenceId: string;
  mode: 'relance' | 'froid';
  contactNom: string;
  societe: string | null;
  theme: string;
  touche: number;
  etat: string;
};
export const fetchReponseCampagne = (slug: string, sujetId: string) =>
  getJson<{ reponse: ReponseCampagne | null }>(
    inst(slug, `prospection/reponses/${encodeURIComponent(sujetId)}`),
  );
export const redigerReponseCampagne = (slug: string, sujetId: string) =>
  sendJson<{ campagneId: string }>(
    'POST',
    inst(slug, `prospection/reponses/${encodeURIComponent(sujetId)}/rediger`),
    {},
  );

// Gestion (Mon activité) : dépenses, occurrences et synthèse du mois.
export type AffectationGestion = { cible: 'simatis' | 'kairos' | 'mandat'; mandat?: string };
export type OccurrenceDepense = {
  depenseId: string;
  cle: string;
  libelle: string;
  categorie: string | null;
  date: string;
  montantTtcCents: number;
  etat: 'payee' | 'a_venir' | 'ignoree';
  statut: 'reelle' | 'prevue';
  recurrente: boolean;
  payeur: 'societe' | 'associe';
  affectations: AffectationGestion[];
  refacturable: boolean;
  justificatif: string | null;
  refacturablePrevuCents: number;
  refactureCents: number;
};
export type SyntheseDepenses = {
  mois: string;
  payeCents: number;
  aVenirCents: number;
  totalCents: number;
  parMois12: { mois: string; cents: number }[];
  recurrentMensuelCents: number;
};
export type DepenseGestion = {
  id: string;
  libelle: string;
  categorie: string | null;
  montantTtcCents: number;
  tvaCents: number | null;
  statut: 'reelle' | 'prevue';
  recurrence: 'aucune' | 'mensuelle' | 'trimestrielle' | 'annuelle';
  dateDebut: string;
  dateFin: string | null;
  payeur: 'societe' | 'associe';
  affectations: AffectationGestion[];
  refacturable: boolean;
  justificatif: string | null;
  // Recettes liées (refacturations) : présentes seulement sur la lecture d'une dépense.
  refacturations?: { id: string; mandat: string | null; montantHtCents: number }[];
};
export type NouvelleDepense = Omit<DepenseGestion, 'id' | 'refacturations'>;
export const fetchDepenses = (slug: string, mois: string) =>
  getJson<{ synthese: SyntheseDepenses; occurrences: OccurrenceDepense[] }>(
    inst(slug, `gestion/depenses?mois=${mois}`),
  );
export const creerDepenseGestion = (slug: string, d: NouvelleDepense) =>
  sendJson<DepenseGestion>('POST', inst(slug, 'gestion/depenses'), d);
export const modifierDepenseGestion = (slug: string, id: string, d: Partial<NouvelleDepense>) =>
  sendJson<DepenseGestion>('PATCH', inst(slug, `gestion/depenses/${id}`), d);
export const archiverDepenseGestion = (slug: string, id: string) =>
  sendJson<{ ok: true }>('DELETE', inst(slug, `gestion/depenses/${id}`), {});
export const occurrenceDepenseGestion = (
  slug: string,
  id: string,
  date: string,
  corps: {
    portee?: 'cette' | 'suivantes';
    etat?: 'payee' | 'ignoree';
    datePaiement?: string | null;
    montantTtcCents?: number | null;
    serie?: Partial<NouvelleDepense>;
  },
) =>
  sendJson<DepenseGestion>('PUT', inst(slug, `gestion/depenses/${id}/occurrences/${date}`), corps);
export const reinitialiserOccurrenceGestion = (slug: string, id: string, date: string) =>
  sendJson<{ ok: true }>('DELETE', inst(slug, `gestion/depenses/${id}/occurrences/${date}`), {});
export const fetchDepenseGestion = (slug: string, id: string) =>
  getJson<DepenseGestion>(inst(slug, `gestion/depenses/${id}`));

// Recettes (CA en HT) : ponctuelles ou récurrentes, refacturations liées à une dépense.
export type RevenuGestion = {
  id: string;
  libelle: string;
  type: 'commission' | 'abonnement' | 'refacturation' | 'autre';
  mandat: string | null;
  montantHtCents: number;
  etat: 'prevue' | 'emise' | 'encaissee';
  date: string;
  dateEncaissement: string | null;
  referenceFacture: string | null;
  tvaCents: number | null;
  recurrence: 'aucune' | 'mensuelle' | 'trimestrielle' | 'annuelle';
  dateFin: string | null;
  certitude: 'certaine' | 'probable' | 'hypothese';
  depenseId: string | null;
};
export type NouveauRevenu = Omit<RevenuGestion, 'id'>;
export type OccurrenceRevenu = {
  revenuId: string;
  cle: string;
  libelle: string;
  type: RevenuGestion['type'];
  mandat: string | null;
  certitude: RevenuGestion['certitude'];
  date: string;
  dateEncaissement: string | null;
  montantHtCents: number;
  etat: 'prevue' | 'emise' | 'encaissee' | 'ignoree';
  referenceFacture: string | null;
  recurrente: boolean;
  depenseId: string | null;
};
export type SyntheseRevenus = {
  mois: string;
  aEncaisserCertainCents: number;
  aEncaisserIncertainCents: number;
  encaisseCents: number;
  parMandat: {
    mandat: string | null;
    totalCents: number;
    aFacturerCents: number;
    parType: Partial<Record<RevenuGestion['type'], number>>;
  }[];
};
export const fetchRevenus = (slug: string, mois: string) =>
  getJson<{ synthese: SyntheseRevenus; revenus: OccurrenceRevenu[] }>(
    inst(slug, `gestion/revenus?mois=${mois}`),
  );
export const fetchRevenuGestion = (slug: string, id: string) =>
  getJson<RevenuGestion>(inst(slug, `gestion/revenus/${id}`));
export const fetchFacturesAEmettre = (slug: string, jusqua: string) =>
  getJson<OccurrenceRevenu[]>(inst(slug, `gestion/factures-a-emettre?jusqua=${jusqua}`));
export type SorteLigneFacture = 'recurrent' | 'commission' | 'frais' | 'ik';
export type LigneFacture = {
  cle: string;
  sorte: SorteLigneFacture;
  libelle: string;
  date: string;
  montantHtCents: number | null;
  tvaCents: number | null;
  certitude: 'certaine' | 'probable' | 'hypothese' | null;
  avertissement: string | null;
};
export type FactureAEmettre = {
  mandat: string;
  emissionPrevue: string;
  delaiJours: number | null;
  delaiMandatJours: number | null;
  encaissementAttendu: string | null;
  totalHtCents: number;
  lignes: LigneFacture[];
  avertissements: string[];
};
export type FacturesAEmettre = { factures: FactureAEmettre[]; sansMandat: LigneFacture[] };
export type LigneFigee = {
  cle: string;
  sorte: SorteLigneFacture;
  libelle: string;
  date: string;
  montantHtCents: number;
  tvaCents: number | null;
};
export type FactureEmise = {
  id: string;
  mandat: string;
  numero: string;
  dateEmission: string;
  delaiJours: number | null;
  totalHtCents: number;
  etat: 'emise' | 'encaissee';
  dateEncaissement: string | null;
  lignes: LigneFigee[];
};
export type EmissionFacture = {
  mandat: string;
  numero: string;
  dateEmission: string;
  exclure: string[];
};
export const fetchFacturesEmises = (slug: string) =>
  getJson<FactureEmise[]>(inst(slug, 'gestion/factures/emises'));
export const emettreFacture = (slug: string, e: EmissionFacture) =>
  sendJson<FactureEmise>('POST', inst(slug, 'gestion/factures/emettre'), e);
export const encaisserFacture = (slug: string, id: string, dateEncaissement: string) =>
  sendJson<FactureEmise>('POST', inst(slug, `gestion/factures/${id}/encaisser`), {
    dateEncaissement,
  });
export const fetchFactures = (slug: string) =>
  getJson<FacturesAEmettre>(inst(slug, 'gestion/factures'));
export const poserDelaiMandat = (slug: string, mandat: string, delaiPaiementJours: number | null) =>
  sendJson<{ ok: true }>('PUT', inst(slug, `gestion/mandats/${mandat}/reglages`), {
    delaiPaiementJours,
  });
export const creerRevenuGestion = (slug: string, r: Partial<NouveauRevenu>) =>
  sendJson<RevenuGestion>('POST', inst(slug, 'gestion/revenus'), r);
export const modifierRevenuGestion = (slug: string, id: string, r: Partial<NouveauRevenu>) =>
  sendJson<RevenuGestion>('PATCH', inst(slug, `gestion/revenus/${id}`), r);
export const archiverRevenuGestion = (slug: string, id: string) =>
  sendJson<{ ok: true }>('DELETE', inst(slug, `gestion/revenus/${id}`), {});
export const occurrenceRevenuGestion = (
  slug: string,
  id: string,
  date: string,
  corps: {
    portee?: 'cette' | 'suivantes';
    etat?: 'emise' | 'encaissee' | 'ignoree';
    dateEncaissement?: string | null;
    montantHtCents?: number | null;
    referenceFacture?: string | null;
    serie?: Partial<NouveauRevenu>;
  },
) => sendJson<RevenuGestion>('PUT', inst(slug, `gestion/revenus/${id}/occurrences/${date}`), corps);
export const reinitialiserOccurrenceRevenu = (slug: string, id: string, date: string) =>
  sendJson<{ ok: true }>('DELETE', inst(slug, `gestion/revenus/${id}/occurrences/${date}`), {});

// Trésorerie, réglages et TVA (Lot C).
export type ReglagesGestion = {
  soldeCents: number | null;
  soldeDate: string | null;
  soldeSource: string | null;
  seuilMode: 'aucun' | 'montant' | 'bfr';
  seuilCents: number | null;
  delaiPaiementJours: number | null;
  scenarios: Record<ScenarioTresorerie, ConfigScenarioTresorerie>;
  // Lus ici, mais réglés dans l'onglet Plan : les réglages de trésorerie ne les envoient pas.
  remuneration: RemunerationGestion | null;
  plan: PlanGestion;
};
export type ScenarioTresorerie = 'securise' | 'central' | 'ambitieux';
export type CertitudeTresorerie = 'certaine' | 'probable' | 'hypothese';
// Ce que retient un scénario : les prévisions de recettes selon leur certitude, et le pipe.
export type ConfigScenarioTresorerie = {
  certitudes: CertitudeTresorerie[];
  pipe: 'aucun' | 'pondere' | 'total' | 'chaud';
};
// Rémunération du gérant (travailleur non salarié) : un net mensuel, des cotisations en % du net avec un
// minimum annuel, et des paliers (« dès juillet, 2 000 € »).
export type RemunerationGestion = {
  actif: boolean;
  netMensuelCents: number;
  tauxCotisations: number;
  minimumAnnuelCents: number;
  paliers: { depuis: string; netMensuelCents: number }[];
};
export type MouvementTresorerie = {
  date: string;
  sens: 'entree' | 'sortie';
  libelle: string;
  montantCents: number;
  nature: 'depense' | 'recette';
  ref: string;
  estime: boolean;
  note: string | null;
};
export type PeriodeTresorerie = {
  debut: string;
  fin: string;
  entreesCents: number;
  sortiesCents: number;
  soldeFinCents: number | null;
  variationCumuleeCents: number;
  mouvements: MouvementTresorerie[];
};
// Affaire ouverte du Pipeline vue par la trésorerie ; `statut` dit pourquoi elle est écartée.
export type AffairePipe = {
  id: string;
  titre: string;
  entreprise: string | null;
  probabilite: number | null;
  totalCents: number;
  recurrent: boolean;
  mensuelCents: number | null;
  dureeMois: number;
  signature: string | null;
  surcharge: boolean;
  statut: 'comptee' | 'sans_date' | 'sans_montant' | 'sans_probabilite';
};
export type ProjectionTresorerie = {
  aujourdhui: string;
  granularite: 'mois' | 'semaine';
  reglages: ReglagesGestion;
  seuil: {
    mode: ReglagesGestion['seuilMode'];
    cents: number | null;
    bfr: {
      creancesCents: number;
      dettesCents: number;
      bfrCents: number;
      seuilCents: number;
      limites: string[];
    } | null;
  };
  scenarios: {
    scenario: 'securise' | 'central' | 'ambitieux';
    periodes: PeriodeTresorerie[];
    alerte: { debut: string; soldeFinCents: number } | null;
  }[];
  pipe: { affaires: AffairePipe[]; decalageMois: number };
  remuneration: {
    netCents: number;
    urssafCents: number;
    coutCents: number;
    inclus: boolean;
  } | null;
  avertissements: string[];
};
export type SuiviTvaGestion = {
  mois: string;
  declaration: 'mensuelle';
  exigibilite: 'a_confirmer';
  collecteeCents: number;
  deductibleCents: number;
  estimeeCents: number;
  lignesSansTva: { recettes: number; depenses: number };
  recettesIncertainesExclues: number;
  declaree: { montantCents: number | null; note: string | null } | null;
  avertissements: string[];
};
// Hypothèses de simulation d'une affaire : montant en euros (mensualité pour un abonnement), probabilité en %.
export type HypothesePipe = { montant?: number | null; probabilite?: number | null };
const hypParam = (h?: Record<string, HypothesePipe>) => {
  const l = Object.entries(h ?? {})
    .filter(([, x]) => x.montant != null || x.probabilite != null)
    .map(([id, x]) => `${id}:${x.montant ?? ''}:${x.probabilite ?? ''}`);
  return l.length ? `&hyp=${l.join(',')}` : '';
};
export const fetchTresorerie = (
  slug: string,
  p: {
    horizon: number;
    granularite: 'mois' | 'semaine';
    retard: number;
    decalage?: number;
    exclus?: string[];
    pipe?: boolean;
    remuneration?: boolean;
    hypotheses?: Record<string, HypothesePipe>;
  },
) =>
  getJson<ProjectionTresorerie>(
    inst(
      slug,
      `gestion/tresorerie?horizon=${p.horizon}&granularite=${p.granularite}&retard=${p.retard}` +
        `&decalage=${p.decalage ?? 0}` +
        (p.exclus?.length ? `&exclus=${p.exclus.join(',')}` : '') +
        (p.pipe === false ? '&pipe=0' : '') +
        (p.remuneration === false ? '&remuneration=0' : '') +
        hypParam(p.hypotheses),
    ),
  );
// Import des transactions bancaires Pennylane (voir src/gestion/import.ts).
export type RapprochementImport = {
  type: 'depense' | 'recette';
  id: string;
  recurrente: boolean;
  dejaCompte: boolean;
  dateOrigine: string;
  libelle: string;
  date: string;
  montantCents: number;
};
export type LigneImportAnalysee = {
  rang: number;
  cle: string;
  date: string;
  libelle: string;
  montantCents: number;
  compte: string;
  sens: 'sortie' | 'entree';
  issue: 'nouvelle' | 'deja' | 'a_verifier';
  raison: string | null;
  rapprochement: RapprochementImport | null;
};
export type AnalyseImport = {
  lignes: LigneImportAnalysee[];
  compteurs: { nouvelles: number; deja: number; aVerifier: number; nonFinalisees: number };
  avertissements: string[];
};
export type DecisionImport = 'importer' | 'rapprocher' | 'ignorer';
export const analyserImport = (slug: string, nomFichier: string, contenuBase64: string) =>
  sendJson<AnalyseImport>('POST', inst(slug, 'gestion/import/analyse'), {
    nomFichier,
    contenuBase64,
  });
export const validerImport = (
  slug: string,
  nomFichier: string,
  contenuBase64: string,
  decisions: Record<string, DecisionImport>,
) =>
  sendJson<{ importees: number; rapprochees: number; ignorees: number }>(
    'POST',
    inst(slug, 'gestion/import/valider'),
    { nomFichier, contenuBase64, decisions },
  );
export const fetchReglagesGestion = (slug: string) =>
  getJson<ReglagesGestion>(inst(slug, 'gestion/reglages'));
export const saveReglagesGestion = (
  slug: string,
  r: Omit<ReglagesGestion, 'remuneration' | 'plan'>,
) => sendJson<ReglagesGestion>('PUT', inst(slug, 'gestion/reglages'), r);

// Plan de rémunération : hypothèses enregistrées et cascade du mois (voir src/gestion/plan.ts).
export type TrajetTypeGestion = {
  lieuId: string;
  allersRetoursParMois: number;
  depuis: string;
  peageCents: number;
  refactureHtCents: number;
};
export type AbonnementFictifGestion = {
  id: string;
  libelle: string;
  montantMensuelHtCents: number;
  depuis: string;
};
// Une grosse dépense dont on cherche le bon moment : payée en 1 à 12 mensualités à partir de `moisPremier`
// (null tant qu'elle n'est pas placée, donc sans effet sur l'année).
export type DepenseAPlacerGestion = {
  id: string;
  libelle: string;
  montantHtCents: number;
  versements: number;
  moisPremier: string | null;
};
export type PlanGestion = {
  annee: number;
  trajets: TrajetTypeGestion[];
  abonnements: AbonnementFictifGestion[];
  depensesAPlacer: DepenseAPlacerGestion[];
  // Trésorerie au 1er janvier ; null tant qu'elle n'est pas saisie.
  tresorerieDepartCents: number | null;
  // Chaque mois, la société rembourse à Marc les frais qu'il a avancés.
  rembourserAssocie: boolean;
};
export type PlanCompletGestion = {
  plan: PlanGestion;
  remuneration: RemunerationGestion | null;
  remunerationParDefaut: RemunerationGestion;
  lieux: { id: string; nom: string; distanceKm: number }[];
  vehicule: { id: string; libelle: string } | null;
  baremeValide: boolean;
};
export type CascadeMois = {
  mois: string;
  encaisseCalculeHtCents: number;
  encaisseHtCents: number;
  fraisSocieteHtCents: number;
  fraisRembourses: {
    ikCents: number;
    peagesPrevusCents: number;
    fraisAvancesCents: number;
    totalCents: number;
  };
  netCents: number;
  urssafCents: number;
  resteSocieteCents: number;
  comptePersoCents: number;
  avertissements: string[];
  detail: {
    recettes: LigneCascadeGestion[];
    fraisSociete: LigneCascadeGestion[];
    fraisRembourses: LigneCascadeGestion[];
  };
};
// Une ligne de la cascade : `origine` renseignée = elle existe dans Gestion (`cle` : revenu:<id> ou
// depense:<id>), sinon elle vient du plan.
export type LigneCascadeGestion = {
  cle: string;
  libelle: string;
  detail: string | null;
  nature: 'ik' | 'peage' | 'avance' | null;
  montantCents: number;
  montantInitialCents: number;
  ajuste: 'modifie' | 'exclu' | null;
  origine: {
    kind: 'revenu' | 'depense';
    id: string;
    type: string | null;
    recurrente: boolean;
    tvaCents: number | null;
  } | null;
};
// Simulation d'une ligne : un autre montant, ou la ligne mise de côté.
export type AjustementGestion = { cle: string; exclu?: boolean; montantCents?: number };
// Ce que Marc essaie à l'écran sans l'enregistrer.
export type EssaiCascade = {
  netCents: number;
  tauxCotisations: number;
  minimumAnnuelCents: number;
  actif: boolean;
  encaisseCents?: number;
  plan: PlanGestion;
  ajustements: AjustementGestion[];
};
export type MoisProjectionGestion = {
  mois: string;
  encaisseHtCents: number;
  fraisSocieteHtCents: number;
  fraisRemboursesCents: number;
  netCents: number;
  urssafCents: number;
  resteCents: number;
  tresorerieFinCents: number | null;
  souSeuil: boolean;
};
export type ProjectionAnneeGestion = {
  annee: number;
  seuilCents: number | null;
  mois: MoisProjectionGestion[];
  resultatCents: number;
  impotCents: number;
  tresorerieFinCents: number | null;
  tresorerieFinApresIsCents: number | null;
  soldeDuAssocieCents: number;
  premierMoisSousSeuil: string | null;
  avertissements: string[];
};
export type CandidatPlacementGestion = {
  moisPremier: string;
  tresorerieMinCents: number;
  moisDuMinimum: string;
  margeCents: number;
  passe: boolean;
};
export type PlacementGestion = {
  depenseId: string;
  tresorerieConnue: boolean;
  seuilCents: number;
  seuilParDefaut: boolean;
  baseSousSeuilEn: string | null;
  candidats: CandidatPlacementGestion[];
  premierMoisQuiPasse: string | null;
};
export type PlacementsGestion = { annee: number; placements: PlacementGestion[] };
export const fetchPlanRemuneration = (slug: string) =>
  getJson<PlanCompletGestion>(inst(slug, 'gestion/plan'));
export const savePlanRemuneration = (
  slug: string,
  corps: { plan: PlanGestion; remuneration: RemunerationGestion | null },
) => sendJson<PlanCompletGestion>('PUT', inst(slug, 'gestion/plan'), corps);
export const fetchCascade = (slug: string, mois: string, e: EssaiCascade) =>
  sendJson<CascadeMois>('POST', inst(slug, 'gestion/plan/cascade'), {
    mois,
    net: e.netCents,
    taux: e.tauxCotisations,
    minimum: e.minimumAnnuelCents,
    actif: e.actif,
    encaisse: e.encaisseCents,
    plan: e.plan,
    ajustements: e.ajustements,
  });
export const fetchProjectionAnnee = (
  slug: string,
  e: Pick<EssaiCascade, 'netCents' | 'tauxCotisations' | 'minimumAnnuelCents' | 'actif' | 'plan'>,
) =>
  sendJson<ProjectionAnneeGestion>('POST', inst(slug, 'gestion/plan/projection'), {
    net: e.netCents,
    taux: e.tauxCotisations,
    minimum: e.minimumAnnuelCents,
    actif: e.actif,
    plan: e.plan,
  });
export const fetchPlacements = (
  slug: string,
  e: Pick<EssaiCascade, 'netCents' | 'tauxCotisations' | 'minimumAnnuelCents' | 'actif' | 'plan'>,
) =>
  sendJson<PlacementsGestion>('POST', inst(slug, 'gestion/plan/placement'), {
    net: e.netCents,
    taux: e.tauxCotisations,
    minimum: e.minimumAnnuelCents,
    actif: e.actif,
    plan: e.plan,
  });
export const fetchTva = (slug: string, mois: string) =>
  getJson<SuiviTvaGestion>(inst(slug, `gestion/tva?mois=${mois}`));
export const saveTva = (
  slug: string,
  mois: string,
  s: { declareeCents: number | null; note: string | null },
) => sendJson<SuiviTvaGestion>('PUT', inst(slug, `gestion/tva/${mois}`), s);

// Gestion — IK et compte courant d'associé (Lot D).
export type VehiculeIk = {
  id: string;
  libelle: string;
  categorie: string;
  puissanceFiscale: number | null;
};
export type LieuIk = { id: string; nom: string; distanceKm: number; origine: string };
export type TrancheIk = {
  deKm: number;
  jusquaKm: number | null;
  tauxDixMilliemes: number;
  forfaitCents: number;
};
export type BaremeIk = {
  id: string;
  annee: number;
  categorie: string;
  version: number;
  source: string;
  valideLe: string | null;
  tranches: TrancheIk[];
};
export type ConfigIk = {
  vehicules: VehiculeIk[];
  lieux: LieuIk[];
  baremes: BaremeIk[];
  mois: { mois: string; abonnement: boolean }[];
};
export type StatutIk = 'brouillon' | 'a_controler' | 'valide' | 'comptabilise' | 'rembourse';
export type LigneIk = {
  id: string;
  date: string;
  trajet: string;
  commentaire: string;
  km: number;
  statut: StatutIk;
  cumulKm: number;
  indemniteCents: number | null;
  mandat: string | null;
  refacturer: boolean;
};
export type EtatIk = {
  mois: string;
  vehiculeId: string;
  abonnement: boolean | null;
  bareme: { annee: number; version: number; source: string; valideLe: string } | null;
  lignes: LigneIk[];
  totalKm: number;
  totalIndemniteCents: number | null;
  cumulAnnuelKm: number;
  derniereDateTransmise: string | null;
  cca: { montantCents: number; ecartCents: number } | null;
  avertissements: string[];
};
export type ActionMoisIk = 'a_controler' | 'valide' | 'rouvrir' | 'comptabilise' | 'rembourse';
export type MouvementCca = {
  id: string;
  date: string;
  type: string;
  libelle: string;
  montantCents: number;
  etat: 'prevu' | 'comptabilise';
  source: string | null;
  derive: boolean;
  avantOuverture: boolean;
};
export type SuiviCcaGestion = {
  confirmeCents: number | null;
  estimeCents: number | null;
  ouverture: { date: string; montantCents: number; source: string | null } | null;
  mouvements: MouvementCca[];
  avertissements: string[];
};
export const fetchConfigIk = (slug: string) => getJson<ConfigIk>(inst(slug, 'gestion/ik/config'));
export const fetchEtatIk = (slug: string, mois: string, vehiculeId: string) =>
  getJson<EtatIk>(inst(slug, `gestion/ik/etat?mois=${mois}&vehiculeId=${vehiculeId}`));
export const urlExportIk = (slug: string, mois: string, vehiculeId: string) =>
  inst(slug, `gestion/ik/export.csv?mois=${mois}&vehiculeId=${vehiculeId}`);
export const creerVehiculeIk = (slug: string, v: Omit<VehiculeIk, 'id'>) =>
  sendJson<VehiculeIk>('POST', inst(slug, 'gestion/ik/vehicules'), v);
export const creerLieuIk = (
  slug: string,
  l: { nom: string; distanceKm: number; origine: string },
) => sendJson<LieuIk>('POST', inst(slug, 'gestion/ik/lieux'), l);
export const archiverLieuIk = (slug: string, id: string) =>
  sendJson<{ ok: true }>('DELETE', inst(slug, `gestion/ik/lieux/${id}`), {});
export const creerBaremeIk = (
  slug: string,
  b: { annee: number; categorie: string; source: string; tranches: TrancheIk[] },
) => sendJson<BaremeIk>('POST', inst(slug, 'gestion/ik/baremes'), b);
export const validerBaremeIk = (slug: string, id: string, date: string) =>
  sendJson<BaremeIk>('POST', inst(slug, `gestion/ik/baremes/${id}/valider`), { date });
export const poserAbonnementIk = (slug: string, mois: string, abonnement: boolean) =>
  sendJson<{ ok: true }>('PUT', inst(slug, `gestion/ik/mois/${mois}/abonnement`), { abonnement });
export const creerTrajetIk = (
  slug: string,
  t: {
    vehiculeId: string;
    date: string;
    trajet: string;
    commentaire: string;
    kmAllerRetour: number;
    mandat?: string | null;
    refacturer?: boolean;
  },
) => sendJson<{ id: string }>('POST', inst(slug, 'gestion/ik/trajets'), t);
export const modifierTrajetIk = (
  slug: string,
  id: string,
  patch: { refacturer?: boolean; mandat?: string | null },
) => sendJson<{ id: string }>('PATCH', inst(slug, `gestion/ik/trajets/${id}`), patch);
export const archiverTrajetIk = (slug: string, id: string) =>
  sendJson<{ ok: true }>('DELETE', inst(slug, `gestion/ik/trajets/${id}`), {});
export const avancerMoisIk = (
  slug: string,
  mois: string,
  e: { vehiculeId: string; action: ActionMoisIk; date?: string; source?: string },
) => sendJson<EtatIk>('POST', inst(slug, `gestion/ik/mois/${mois}/avancer`), e);
export const fetchCca = (slug: string) => getJson<SuiviCcaGestion>(inst(slug, 'gestion/cca'));
export const creerMouvementCca = (
  slug: string,
  m: {
    date: string;
    type: string;
    libelle: string;
    montantCents: number;
    etat: 'prevu' | 'comptabilise';
    source: string | null;
  },
) => sendJson<SuiviCcaGestion>('POST', inst(slug, 'gestion/cca/mouvements'), m);
export const comptabiliserMouvementCca = (slug: string, id: string, source: string) =>
  sendJson<SuiviCcaGestion>('POST', inst(slug, `gestion/cca/mouvements/${id}/comptabiliser`), {
    source,
  });
export const archiverMouvementCca = (slug: string, id: string) =>
  sendJson<SuiviCcaGestion>('DELETE', inst(slug, `gestion/cca/mouvements/${id}`), {});

// Dernières sessions de recherche de prospects et d'enrichissement (voir src/enrichissement/sessions.ts).
export type SessionEnrichissement = {
  id: string;
  date: string;
  nature: 'recherche' | 'enrichissement';
  libelle: string;
  mode: 'manuel' | 'automatique';
  etat: 'en_cours' | 'terminee' | 'incomplete' | 'erreur';
  traites: number;
  ajoutees: number | null;
  detail: string | null;
  commentaire: string | null;
};
export type ContactSessionEnrichissement = {
  entreprise: string;
  prenom: string;
  nom: string;
  fonction: string;
  statut: string | null;
};
const urlSession = (slug: string, s: Pick<SessionEnrichissement, 'nature' | 'id'>) =>
  inst(slug, `base/enrichissement-sessions/${s.nature}/${s.id}`);
export const fetchContactsSession = (
  slug: string,
  s: Pick<SessionEnrichissement, 'nature' | 'id'>,
) => getJson<ContactSessionEnrichissement[]>(`${urlSession(slug, s)}/contacts`);
export const commenterSessionEnrichissement = (
  slug: string,
  s: Pick<SessionEnrichissement, 'nature' | 'id'>,
  commentaire: string,
) => sendJson<{ ok: boolean }>('PATCH', urlSession(slug, s), { commentaire });
export const supprimerSessionEnrichissement = (
  slug: string,
  s: Pick<SessionEnrichissement, 'nature' | 'id'>,
) => sendJson<{ ok: boolean }>('DELETE', urlSession(slug, s), {});
export const fetchSessionsEnrichissement = (slug: string) =>
  getJson<SessionEnrichissement[]>(inst(slug, 'base/enrichissement-sessions'));

// Enrichissement de listes par IA (voir src/enrichissement).
export type EtatEnrichissement = {
  disponible: boolean;
  lotMax: number;
  tacheEnCours: string | null;
};
export type TacheEnrichissement = {
  id: string;
  etat: 'en_cours' | 'terminee' | 'interrompue';
  jetons: number;
  erreur: string | null;
};
export type LigneEnrichissement = {
  id: string;
  ficheId: string;
  entreprise: string;
  etat: 'attente' | 'en_cours' | 'terminee' | 'echec' | 'ignoree';
  raison: string | null;
};
export type SuggestionEnrichissement = {
  id: string;
  ficheId: string;
  entreprise: string;
  contactExistant: string | null;
  prenom: string | null;
  nom: string | null;
  fonction: string | null;
  email: string | null;
  emailEntreprise?: string | null;
  telephone: string | null;
  linkedin?: string | null;
  sourceUrl: string | null;
  confiance: 'haute' | 'moyenne' | 'basse';
  modeEmail: 'trouve' | 'deduit' | null;
  preuve?: 'page_domaine' | 'page_publiee' | 'page_sans_mail' | 'deduit' | 'sans_source' | null;
  appliqueeAuto?: boolean;
  etat: 'a_valider' | 'acceptee' | 'refusee';
};
export type LancementEnrichissement = {
  type: 'contacts' | 'completer';
  profil: string[];
  maxParEntreprise: number;
  ficheIds: string[];
};
export const etatEnrichissement = (slug: string) =>
  getJson<EtatEnrichissement>(inst(slug, 'base/enrichissement'));
export const lancerEnrichissement = (slug: string, p: LancementEnrichissement) =>
  sendJson<TacheEnrichissement>('POST', inst(slug, 'base/enrichissement'), p);
export const lireEnrichissement = (slug: string, tacheId: string) =>
  getJson<{ tache: TacheEnrichissement; lignes: LigneEnrichissement[] }>(
    inst(slug, `base/enrichissement/${tacheId}`),
  );
export const suggestionsEnrichissement = (slug: string, tacheId: string) =>
  getJson<SuggestionEnrichissement[]>(inst(slug, `base/enrichissement/${tacheId}/suggestions`));
export const validerEnrichissement = (
  slug: string,
  tacheId: string,
  accepter: string[],
  refuser: string[],
) =>
  sendJson<{ appliquees: number; creees: number; echecs: number }>(
    'POST',
    inst(slug, `base/enrichissement/${tacheId}/valider`),
    { accepter, refuser },
  );

export type RechercheEnCours = {
  id: string;
  etat: 'en_cours' | 'terminee' | 'a_completer' | 'erreur';
  passage?: number;
  message?: string;
  consignes?: string;
  nombre: number;
  debut: string;
  fin?: string;
  contacts?: ProspectRecherche[];
  erreur?: string;
};
export const lireRechercheProspects = (slug: string) =>
  getJson<RechercheEnCours | null>(inst(slug, 'base/recherche/tache'));
export const lancerRechercheProspects = (slug: string, consignes: string, nombre: number) =>
  sendJson<RechercheEnCours>('POST', inst(slug, 'base/recherche/tache'), { consignes, nombre });
export const effacerRechercheProspects = (
  slug: string,
  id: string,
  bilan?: { ajoutees: number; rapprochees: number },
) => sendJson<{ ok: boolean }>('DELETE', inst(slug, 'base/recherche/tache'), { id, ...bilan });

export const continuerRechercheProspects = (slug: string, consignes?: string) =>
  sendJson<RechercheEnCours>('POST', inst(slug, 'base/recherche/tache/continuer'), { consignes });

export type OrigineContactBase = {
  provenance: string;
  collecteLe: string | null;
  notes: { date: string; origine: string; texte: string; source: string | null }[];
};
export const lireOrigineContactBase = (slug: string, id: string) =>
  getJson<OrigineContactBase>(inst(slug, `base/fiches/${id}/origine`));
export const noterContactsRechercheBase = (slug: string, contacts: ProspectRecherche[]) =>
  sendJson<{ ok: boolean }>('POST', inst(slug, 'base/notes-recherche'), { contacts });

// Messages envoyés à la main depuis Sales Navigator : un modèle par cible et par étape, que chaque
// campagne peut remplacer pour une étape.
export type EtapeSalesnav = 'invitation' | 'acceptation' | 'relance1' | 'relance2';
export type ModeleSalesnav = { icp: string; etape: EtapeSalesnav; texte: string };
export type CampagneSalesnav = {
  id: string;
  nom: string;
  icp: string;
  surcharges: { etape: EtapeSalesnav; texte: string }[];
};
export type VueSalesnav = {
  etapes: EtapeSalesnav[];
  limiteInvitation: number;
  modeles: ModeleSalesnav[];
  campagnes: CampagneSalesnav[];
};
export const fetchSalesnav = (slug: string) => getJson<VueSalesnav>(inst(slug, 'salesnav/modeles'));
export const enregistrerModeleSalesnav = (
  slug: string,
  icp: string,
  etape: EtapeSalesnav,
  texte: string,
) =>
  sendJson<{ ok: true }>(
    'PUT',
    inst(slug, `salesnav/modeles/${encodeURIComponent(icp)}/${etape}`),
    { texte },
  );
export const creerCampagneSalesnav = (slug: string, nom: string, icp: string) =>
  sendJson<{ id: string; nom: string; icp: string }>('POST', inst(slug, 'salesnav/campagnes'), {
    nom,
    icp,
  });
export const supprimerCampagneSalesnav = (slug: string, id: string) =>
  sendJson<{ ok: true }>('DELETE', inst(slug, `salesnav/campagnes/${id}`), {});
export const enregistrerSurchargeSalesnav = (
  slug: string,
  id: string,
  etape: EtapeSalesnav,
  texte: string,
) =>
  sendJson<{ ok: true }>('PUT', inst(slug, `salesnav/campagnes/${id}/modeles/${etape}`), { texte });
export const retirerSurchargeSalesnav = (slug: string, id: string, etape: EtapeSalesnav) =>
  sendJson<{ ok: true }>('DELETE', inst(slug, `salesnav/campagnes/${id}/modeles/${etape}`), {});

export type ReglagesSalesnav = {
  quotaJour: number;
  quotaSemaine: number;
  pause: boolean;
  pauseRaison: string | null;
  essaiABlanc: boolean;
  quotaMax: number;
  recommande: number;
  cible: number;
  niveau: 'normal' | 'attention' | 'danger';
};
export const fetchReglagesSalesnav = (slug: string) =>
  getJson<ReglagesSalesnav>(inst(slug, 'salesnav/reglages'));
export const enregistrerReglagesSalesnav = (
  slug: string,
  reglages: { quotaJour?: number; pause?: boolean; essaiABlanc?: boolean },
) => sendJson<ReglagesSalesnav>('PUT', inst(slug, 'salesnav/reglages'), reglages);

export type TypeActionSalesnav =
  'demande_envoyee' | 'demande_recue' | 'message_envoye' | 'reponse_recue';
export type CompteursSalesnav = Record<TypeActionSalesnav, number>;
export type IndicateursSalesnav = {
  jour: CompteursSalesnav;
  semaine: CompteursSalesnav;
  quotaJour: number;
  restantAujourdhui: number;
  pause: boolean;
};
export const fetchIndicateursSalesnav = (slug: string) =>
  getJson<IndicateursSalesnav>(inst(slug, 'salesnav/indicateurs'));
export const enregistrerActionSalesnav = (
  slug: string,
  action: { type: TypeActionSalesnav; opportuniteId?: string | null },
) => sendJson<IndicateursSalesnav>('POST', inst(slug, 'salesnav/actions'), action);

export type StatutProspectSalesnav =
  'propose' | 'demande_envoyee' | 'connecte' | 'a_repondu' | 'sans_reponse';
export type ProspectSalesnav = {
  id: string;
  nom: string;
  fonction: string | null;
  entreprise: string | null;
  lienLinkedin: string;
  cible: string | null;
  statut: StatutProspectSalesnav;
  nbMessages: number;
  opportuniteId: string | null;
  aRetirer: boolean;
  message: { etape: string; texte: string; manquantes: string[]; longueur: number } | null;
};
export type StatsPipeSalesnav = {
  demandesEnvoyees: number;
  acceptees: number;
  tauxAcceptation: number | null;
  messagesEnvoyes: number;
  reponses: number;
  tauxReponse: number | null;
};
export type EnvoiSalesnav = {
  id: string;
  prospectId: string;
  statut: 'en_attente' | 'en_cours' | 'envoye' | 'essai' | 'echec';
  essai: boolean;
  detail: string | null;
  note: string;
  creeLe: string;
};
export type PipeSalesnav = {
  envois: EnvoiSalesnav[];
  alerte: { taux: number; echantillon: number; message: string } | null;
  pause: boolean;
  pauseRaison: string | null;
  essaiABlanc: boolean;
  stats: StatsPipeSalesnav;
  disponibles: number;
  joursAvantRetrait: number;
  cibles: string[];
  prospects: ProspectSalesnav[];
};
export type ActionProspectSalesnav =
  'demande' | 'connecte' | 'message' | 'reponse' | 'sans-reponse' | 'ecarter';
export const fetchPipeSalesnav = (slug: string) =>
  getJson<PipeSalesnav>(inst(slug, 'salesnav/pipe'));
export const proposerSalesnav = (slug: string) =>
  sendJson<{ proposes: number; manque: number }>('POST', inst(slug, 'salesnav/pipe/proposer'), {});
export const ajouterProspectSalesnav = (
  slug: string,
  prospect: {
    lien: string;
    nom: string;
    fonction?: string | null;
    entreprise?: string | null;
    cible?: string | null;
  },
) => sendJson<{ id: string }>('POST', inst(slug, 'salesnav/pipe/prospects'), prospect);
export const choisirCibleSalesnav = (slug: string, id: string, cible: string | null) =>
  sendJson<{ ok: true }>('PATCH', inst(slug, `salesnav/pipe/prospects/${id}`), { cible });
export const actionProspectSalesnav = (slug: string, id: string, action: ActionProspectSalesnav) =>
  sendJson<{ ok: true; opportuniteCreee: boolean }>(
    'POST',
    inst(slug, `salesnav/pipe/prospects/${id}/${action}`),
    {},
  );
export const envoyerDemandeSalesnav = (slug: string, id: string, note: string) =>
  sendJson<{ id: string; essai: boolean }>(
    'POST',
    inst(slug, `salesnav/pipe/prospects/${id}/envoyer`),
    { note },
  );

export function relireEnregistrement(slug: string, id: string): Promise<SessionVisio> {
  return sendJson<SessionVisio>('POST', inst(slug, `visio/sessions/${id}/relecture`), {});
}

// --- Cockpit : programme du jour de Mon activité (routes de src/cockpit/routes.ts) ---
// Miroir des types du serveur (src/cockpit/programme.ts, objectif.ts, service.ts).
export type EtapeCockpit = 'contact' | 'reponse' | 'rdv' | 'proposition' | 'signe';
export type CleSeanceCockpit = 'mails' | 'salesnav' | 'marketing';
// Une carte du cockpit : une tâche, un sujet de l'Inbox ou une séance de prospection.
export type CandidatCockpit = {
  id: string;
  genre: 'tache' | 'sujet' | 'seance';
  // uuid de la tâche ou du sujet, clé de la séance.
  sourceId: string;
  espace: string;
  titre: string;
  minutes: number;
  // Durée d'usage, faute de durée saisie.
  estimee: boolean;
  urgence: 'heure' | 'retard' | null;
  echeance: string | null;
  echeanceChoisie?: boolean;
  objectif?: number;
  ecran?: string;
  fiche?: string;
  // Tâche « Confier une mission » : le bouton qui l'envoie à l'équipe du client s'y affiche.
  mission?: boolean;
  // Appel à une personne connue : sa fiche d'appel s'ouvre sur place.
  appel?: true;
  // Mail à heure fixée : il garde sa ligne, et s'écrit sur place.
  ecrire?: true;
  // Mail que l'écran regroupe avec ceux du même espace ; « autre » : aucune personne liée ;
  // « campagne » : déjà rédigé, à relire dans `campagne` ; « prete » : préparé par la routine de
  // relance, à relire ; « attendue » : elle le préparera.
  mail?: 'relance' | 'prete' | 'attendue' | 'autre' | 'campagne';
  campagne?: string;
  // Personne à qui l'on écrit : une seule relance même pour deux tâches.
  personne?: string;
  // Note d'un mail sans personne : à qui écrire, quel brouillon. HTML possible.
  note?: string;
};
export type FaitCockpit = Pick<
  CandidatCockpit,
  'id' | 'genre' | 'sourceId' | 'espace' | 'titre'
> & { faitAt: string };
export type CreneauCockpit = {
  titre: string;
  debut: string;
  fin: string;
  reserve: boolean;
  // Fiche du rendez-vous ; null pour un créneau réservé.
  lien: string | null;
};
// Miroir de src/cockpit/attente.ts : ce qui attend une décision hors des tâches.
export type NatureEntree =
  | 'visio'
  | 'linkedin'
  | 'test'
  | 'mail_a_repondre'
  | 'devis'
  | 'diagnostic'
  | 'compte_rendu'
  | 'brouillon_non_envoye'
  | 'a_valider'
  | 'autre';
export type AttenteCockpit = {
  inbox: { n: number; natures: Partial<Record<NatureEntree, number>>; proposees: number };
  mails: { n: number; noms: string[] };
  // Campagnes en relecture, avec le nombre de mails à relire.
  campagnes: { id: string; espace: string; n: number }[];
};
export type SelectionCockpit = {
  // Déjà triés par le serveur : l'écran y prend ce qui tient dans le temps choisi.
  candidats: CandidatCockpit[];
  enCours: (CandidatCockpit & { depuis: string }) | null;
  faits: FaitCockpit[];
  agenda: CreneauCockpit[];
  heures: { debut: string; fin: string };
  off: boolean;
  // Jour (AAAA-MM-JJ) où « reporter » envoie une tâche.
  reporterAu: string;
  // Espaces où Claude prépare les relances : combien à la fois, et s'il est en train de le faire.
  relances: Record<string, { max: number; preparation: 'demandee' | 'en_cours' | null }>;
};
export type TauxCockpit = {
  de: EtapeCockpit;
  valeur: number;
  origine: 'estime' | 'saisi' | 'mesure';
  // Texte venu du web (taux estimés) : à afficher comme texte brut, jamais comme HTML ni lien.
  source?: string;
};
export type RythmeCockpit = {
  mandatsNecessaires: number;
  manque: number;
  signaturesParMois: number;
  parSemaine: Record<EtapeCockpit, number>;
  entretien: boolean;
};
// Temps prévu et réalisé par espace (en minutes), sur la semaine et le mois du jour affiché.
export type TempsEspaceCockpit = { slug: string; nom: string; prevu: number; realise: number };
type PeriodeTemps = { debut: string; fin: string; espaces: TempsEspaceCockpit[] };
export type TempsCockpit = { semaine: PeriodeTemps; mois: PeriodeTemps };
export type EtatMissionCockpit =
  | 'simulation'
  | 'submitted'
  | 'working'
  | 'input-required'
  | 'completed'
  | 'failed'
  | 'canceled'
  | 'rejected';
// Une mission confiée à l'équipe d'un client (miroir de MissionDuCockpit, src/cockpit/mission.ts).
export type MissionCockpit = {
  id: string;
  mandat: string;
  mandatNom: string;
  titre: string;
  partenaire: string;
  etat: EtatMissionCockpit;
  // Texte venu du partenaire : à afficher comme texte brut.
  dernierMessage: string | null;
  majLe: string;
};
export type BrouillonMissionCockpit = {
  tacheId: string;
  mandat: { slug: string; nom: string };
  titre: string;
  consigne: string;
  partenaires: { id: string; nom: string; mode: string }[];
};
export type MissionConfieeCockpit = { mission: string; etat: string; titre: string };
export type JourCockpit = {
  programme: { espaceDuJour: string };
  selection: SelectionCockpit;
  attente: AttenteCockpit;
  // Tâches qui se trient en une fois (page « Tâches anciennes »).
  anciennes: number;
  presence: { slug: string | null; inconnus: string[]; autres: string[] };
  agenda: 'ok' | 'non_configure' | 'erreur';
  ouJenSuis: {
    rythme: RythmeCockpit | null;
    raison?: string;
    // Les 7 derniers jours glissants, pas la semaine calendaire.
    reel: {
      mails: number;
      demandes: number;
      reponses: number;
      rdv: number;
      propositions: number;
      signes: number;
    };
    actifs: { nombre: number; recurrentMensuel: number; panier: number | null };
    objectifMensuel: number;
    exceptionnelsDuMois: number;
    taux: TauxCockpit[];
    temps: TempsCockpit;
  };
  seancesFaites: CleSeanceCockpit[];
  mandats: { slug: string; nom: string; nomAgenda: string | null }[];
  // Choix forcé par le pilote (`mon-activite` ou un slug de mandat) ; null = l'agenda décide.
  mandatChoisi: string | null;
  // Lundi de la semaine dont la proposition attend sa validation (rappel dans le cockpit).
  semaineAValider?: string | null;
  // Missions ouvertes chez les équipes des clients, et celles revenues depuis moins de 7 jours.
  missions: MissionCockpit[];
};
const cockpitJour = (slug: string, path = '') => inst(slug, `cockpit/jour${path}`);
// Borné : au réveil du poste, une connexion coupée peut laisser une lecture pendre sans fin.
export const fetchJourCockpit = (slug: string, jour: string) =>
  request<JourCockpit>(`${cockpitJour(slug)}?jour=${encodeURIComponent(jour)}`, {
    signal: AbortSignal.timeout(20_000),
  }).catch((e: unknown) => {
    throw e instanceof DOMException && e.name === 'TimeoutError'
      ? new Error("l'OS ne répond pas")
      : e;
  });
// `mandat` : le slug d'un mandat, `mon-activite` (force Mon activité), ou null pour revenir à l'agenda.
export const choisirMandatDuJour = (slug: string, jour: string, mandat: string | null) =>
  sendJson<JourCockpit>('POST', cockpitJour(slug, '/mandat'), { jour, slug: mandat });
// Met une carte en cours (une seule à la fois), ou la remet à faire avec null.
export const mettreEnCours = (slug: string, jour: string, id: string | null) =>
  sendJson<JourCockpit>('POST', cockpitJour(slug, '/en-cours'), { jour, id });
// Les trois suivantes ne changent que l'OS, jamais le CRM. `slug` d'une tâche : son espace.
type TacheVisee = { slug: string; id: string };
export const changerDureeTache = (slug: string, jour: string, tache: TacheVisee, minutes: number) =>
  sendJson<JourCockpit>('POST', cockpitJour(slug, '/duree'), { jour, ...tache, minutes });
export const reporterTachesDuJour = (slug: string, jour: string, taches: TacheVisee[]) =>
  sendJson<JourCockpit>('POST', cockpitJour(slug, '/reporter'), { jour, taches });
export const annulerReportDuJour = (
  slug: string,
  jour: string,
  taches: (TacheVisee & { echeance: string; choisie: boolean })[],
) => sendJson<JourCockpit>('POST', cockpitJour(slug, '/reporter/annuler'), { jour, taches });
export const marquerSeance = (slug: string, jour: string, cle: CleSeanceCockpit, fait: boolean) =>
  sendJson<{ seancesFaites: CleSeanceCockpit[] }>(
    'POST',
    cockpitJour(slug, `/seances/${encodeURIComponent(cle)}/fait`),
    { jour, fait },
  );
// Le texte de départ de la mission d'une tâche « Confier une mission » et les partenaires du mandat.
// `espace` : le slug du mandat de la tâche.
export const fetchBrouillonMission = (slug: string, espace: string, tache: string) =>
  getJson<BrouillonMissionCockpit>(
    `${inst(slug, 'cockpit/mission')}?espace=${encodeURIComponent(espace)}&tache=${encodeURIComponent(tache)}`,
  );
export const confierMissionCockpit = (
  slug: string,
  mission: {
    espace: string;
    tacheId: string;
    partenaireId: string;
    titre: string;
    consigne: string;
  },
) => sendJson<MissionConfieeCockpit>('POST', inst(slug, 'cockpit/mission'), mission);
// Coche une tâche : `slug` est celui de l'espace de la tâche, pas celui de Mon activité.
export const marquerTacheFaite = (slug: string, id: string) =>
  sendJson<unknown>('POST', inst(slug, `taches/${encodeURIComponent(id)}/fait`), {});
// Le tri des tâches anciennes (miroir de src/cockpit/anciennes-service.ts).
export type TacheATrier = TacheVisee & {
  nom: string;
  titre: string;
  echeance: string;
  creeeLe: string;
  fiche?: string;
};
export type TriCockpit = {
  // Le jour que l'on prépare : aujourd'hui, ou le prochain jour travaillé pendant un congé.
  jour: string;
  garderPour: string;
  froides: number;
  contacts: {
    espace: string;
    nom: string;
    n: number;
    parJour: number;
    jours: number;
    jusquAu: string;
    claude: boolean;
  }[];
  aRegarder: TacheATrier[];
};
export type DateDAvant = TacheVisee & { echeance: string | null; choisie: boolean };
const cockpitTri = (slug: string, path = '') => inst(slug, `cockpit/anciennes${path}`);
export const fetchTri = (slug: string) => getJson<TriCockpit>(cockpitTri(slug));
export const deciderTri = (
  slug: string,
  decision:
    { decision: 'campagne' | 'etaler' } | { decision: 'garder' | 'cote'; tache: TacheVisee },
) => sendJson<{ tri: TriCockpit; avant: DateDAvant[] }>('POST', cockpitTri(slug), decision);
export const annulerTri = (slug: string, taches: DateDAvant[]) =>
  sendJson<TriCockpit>('POST', cockpitTri(slug, '/annuler'), { taches });
// --- Fin du bloc Cockpit : programme du jour ---

// --- Cockpit : semaine à planifier (routes de src/cockpit/routes.ts) ---
// Miroir de SemaineDuCockpit (src/cockpit/semaine-service.ts).
export type JourSemaine = {
  jour: string;
  // Un mandat où le pilote est présent, sinon Mon activité.
  espace: string;
  espaceNom: string;
  off: boolean;
  passe: boolean;
  libreMinutes: number;
  rdv: { titre: string; debut: string; lien: string }[];
  mails: { n: number; minutes: number };
};
export type TacheSemaine = {
  id: string;
  espace: string;
  nom: string;
  titre: string;
  minutes: number;
  // null : pas cette semaine.
  jour: string | null;
  // Sa date actuelle, quand elle s'affiche un autre jour.
  prevue?: string;
  // Heure fixée par le pilote.
  heure?: string;
  retard: boolean;
  fiche?: string;
  // Action d'un plan, tant que sa tâche n'existe pas. `actionId` null : un point de pilotage ou une
  // mission à confier, donc rien à reporter auprès du client.
  plan?: {
    actionId: string | null;
    genre?: 'pilotage' | 'mission';
    ref: string;
    fin: string | null;
  };
};
export type SemaineCockpit = {
  lundi: string;
  statut: 'proposee' | 'validee';
  agenda: 'ok' | 'non_configure' | 'erreur';
  valideeLe: string | null;
  jours: JourSemaine[];
  taches: TacheSemaine[];
};
const cockpitSemaine = (slug: string, path = '') => inst(slug, `cockpit/semaine${path}`);
// Sans `lundi`, la semaine du prochain jour travaillé.
export const fetchSemaineCockpit = (slug: string, lundi?: string) =>
  getJson<SemaineCockpit>(
    `${cockpitSemaine(slug)}${lundi ? `?lundi=${encodeURIComponent(lundi)}` : ''}`,
  );
// `taches` : le jour final de chacune (null = pas cette semaine) et sa durée si elle a changé.
export const validerSemaine = (
  slug: string,
  lundi: string,
  taches: { id: string; jour: string | null; minutes?: number }[],
) => sendJson<SemaineCockpit>('POST', cockpitSemaine(slug, '/valider'), { lundi, taches });
// Dans une semaine validée, chaque changement s'écrit tout de suite ; `avant` sert à l'annuler.
export const changerSemaine = (
  slug: string,
  changement: { lundi: string; id: string; jour?: string | null; minutes?: number },
) =>
  sendJson<{ semaine: SemaineCockpit; avant: DateDAvant[] }>(
    'POST',
    cockpitSemaine(slug, '/changer'),
    changement,
  );
export const annulerSemaine = (slug: string, lundi: string, taches: DateDAvant[]) =>
  sendJson<SemaineCockpit>('POST', cockpitSemaine(slug, '/annuler'), { lundi, taches });
// --- Fin du bloc Cockpit : semaine à planifier ---

// --- Cockpit d'un client (src/cockpit/client.ts) ---
export type ActionDuPlan = {
  id: string;
  ref: string;
  titre: string;
  fin: string | null;
  // Jours de retard, 0 si elle est à l'heure.
  retard: number;
  bloquee: boolean;
  // Qui la tient ; `prenom` seulement s'il a une fiche.
  qui: { nom: string; prenom: string | null; camp: 'pilote' | 'client' | 'autre' } | null;
};
export type CockpitClient = {
  agenda: JourCockpit['agenda'];
  selection: Pick<SelectionCockpit, 'candidats' | 'relances' | 'reporterAu'> & { enCours: null };
  attente: AttenteCockpit;
  // Sans lien, la fiche n'existe pas encore dans l'OS.
  rdv: { titre: string; debut: string; fin: string; lien: string }[];
  // Le plan d'action validé, s'il y en a un.
  plan: {
    id: string;
    faites: number;
    total: number;
    retards: number;
    actions: ActionDuPlan[];
    indicateurs: {
      id: string;
      libelle: string;
      valeur: number;
      unite: UniteIndicateur;
      cible: number | null;
      progression: number | null;
    }[];
  } | null;
  // `date` : un instant pour un rendez-vous, un jour pour un jalon.
  dates: { genre: 'rdv' | 'jalon'; titre: string; date: string; lien: string | null }[];
};
const cockpitClient = (slug: string, suite = '') => inst(slug, `cockpit/client${suite}`);
export const fetchCockpitClient = (slug: string) => getJson<CockpitClient>(cockpitClient(slug));
// Les trois suivantes ne changent que l'OS, jamais le CRM.
export const reporterChezClient = (slug: string, au: string, taches: string[]) =>
  sendJson('POST', cockpitClient(slug, '/reporter'), { au, taches });
export const annulerReportChezClient = (slug: string, taches: DateDAvant[]) =>
  sendJson('POST', cockpitClient(slug, '/reporter/annuler'), { taches });
export const changerDureeChezClient = (slug: string, id: string, minutes: number) =>
  sendJson('POST', cockpitClient(slug, '/duree'), { id, minutes });
// --- Fin du bloc Cockpit d'un client ---

// --- Cockpit : réglages de l'objectif (routes de src/cockpit/routes.ts) ---
// Miroir de ObjectifActivite (src/cockpit/objectif.ts). Les taux sont des fractions (0,2 = 20 %).
export type ObjectifCockpit = {
  mensuel: number;
  // AAAA-MM-JJ, ou vide tant qu'aucune date n'est fixée.
  dateCible: string;
  dureeMoyenneMois: number;
  panierDefaut: number;
  taux: { de: EtapeCockpit; valeur: number; origine: 'estime' | 'saisi'; source?: string }[];
  // Identifiants d'étapes du pipeline de Mon activité.
  etapes: { rdv: string | null; proposition: string | null };
  tempsUnitaire: { mail: number; demande: number; publication: number };
  heures: { debut: string; fin: string };
  // mois : AAAA-MM.
  exceptionnels: { mois: string; montant: number; libelle: string }[];
};
const cockpitObjectif = (slug: string) => inst(slug, 'cockpit/objectif');
export const fetchObjectifCockpit = (slug: string) =>
  getJson<ObjectifCockpit>(cockpitObjectif(slug));
// Remplace l'objectif en entier : toujours envoyer l'objectif complet tel que chargé et modifié.
export const saveObjectifCockpit = (slug: string, objectif: ObjectifCockpit) =>
  sendJson<ObjectifCockpit>('PUT', cockpitObjectif(slug), objectif);
// Nom vide : le mandat n'a plus de nom propre dans l'agenda (le serveur retire le réglage).
export const saveNomsAgendaCockpit = (slug: string, noms: { slug: string; nom: string }[]) =>
  sendJson<JourCockpit['mandats']>('PUT', inst(slug, 'cockpit/noms-agenda'), { noms });
// --- Fin du bloc Cockpit : réglages de l'objectif ---

// Mode dégradé : la page privée du plan, publiée sur le site pour un client sans CRM branché.
export type ModePartage = 'non_configure' | 'a_blanc' | 'reel';
export type AccesPartage = {
  id: string;
  acteurId: string;
  personne: string;
  profil: 'dirigeant' | 'membre' | null;
  expireLe: string;
  revoqueLe: string | null;
  expire: boolean;
  publieLe: string | null;
  etat: 'jamais' | 'a_blanc' | 'publie';
  erreur: string | null;
  canal: 'site' | 'relais';
  // Identifiant de la personne dans le CRM du client (canal relais).
  refClient: string | null;
};
export type RetourPartage = {
  recuLe: string;
  personne: string;
  type: 'avancement' | 'proposition';
  resume: string;
  // « accepte » et « ecarte » : proposition de date décidée par Marc dans l'Inbox.
  resultat: 'applique' | 'en_attente' | 'refuse' | 'accepte' | 'ecarte';
  detail: string | null;
};
// Une partie du plan que Marc ouvre à un membre du client, en plus de la sienne.
export type CibleOuverture = 'chantier' | 'action' | 'indicateurs' | 'avancement';
export type OuverturePartageVue = {
  id: string;
  acteurId: string;
  personne: string;
  cible: CibleOuverture;
  cibleId: string | null;
  libelle: string;
  niveau: 'apercu' | 'detail';
};
export type PartagePlan = {
  mode: ModePartage;
  // « relais » : le plan va dans le CRM du client relié ; « site » : pages à lien sur le site.
  canal: 'site' | 'relais';
  connexion: string | null;
  acces: AccesPartage[];
  retours: RetourPartage[];
  ouvertures: OuverturePartageVue[];
};
// Le jeton n'est montré qu'à la création ou au renouvellement ; le lien est nul sans site configuré.
// Par le relais, il n'y a ni jeton ni lien : le plan part dans le CRM du client.
export type NouvelAcces = {
  id: string;
  jeton: string | null;
  lien: string | null;
  expireLe: string;
};
export const fetchPartagePlan = (slug: string, id: string) =>
  getJson<PartagePlan>(planUrl(slug, id, '/partage'));
export const ouvrirAccesPartage = (
  slug: string,
  id: string,
  acteurId: string,
  refClient?: string,
) =>
  sendJson<NouvelAcces>('POST', planUrl(slug, id, '/partage'), {
    acteurId,
    ...(refClient ? { refClient } : {}),
  });
export const renouvelerAccesPartage = (slug: string, id: string, accesId: string) =>
  sendJson<NouvelAcces>('POST', planUrl(slug, id, `/partage/${accesId}/renouveler`), {});
export const revoquerAccesPartage = (slug: string, id: string, accesId: string) =>
  sendJson<{ ok: true }>('DELETE', planUrl(slug, id, `/partage/${accesId}`), {});
export const ouvrirPartie = (
  slug: string,
  id: string,
  partie: {
    acteurId: string;
    cible: CibleOuverture;
    cibleId?: string;
    niveau?: 'apercu' | 'detail';
  },
) => sendJson<PartagePlan>('POST', planUrl(slug, id, '/partage/ouvertures'), partie);
export const fermerPartie = (slug: string, id: string, ouvertureId: string) =>
  sendJson<PartagePlan>('DELETE', planUrl(slug, id, `/partage/ouvertures/${ouvertureId}`), {});
export const publierPartagePlan = (slug: string, id: string) =>
  sendJson<PartagePlan>('POST', planUrl(slug, id, '/partage/publier'), {});
