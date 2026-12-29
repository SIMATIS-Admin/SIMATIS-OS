export type Adresse = { nom: string | null; adresse: string };
export type Emplacement = 'boite' | 'envoyes' | 'brouillons' | 'spam' | 'corbeille';
// Images qu'un navigateur affiche. Jamais de SVG : il peut porter un script.
export const IMAGES_AFFICHABLES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
export type PieceLue = {
  cle: string;
  nom: string;
  type: string;
  taille: number;
  // Seulement pour une image placée dans le texte : les autres pièces se listent sous le mail.
  cid: string | null;
};
export type MessageLu = {
  // Identifiants chez le fournisseur.
  cle: string;
  // null : le fournisseur ne connaît pas les conversations, la copie les retrouve.
  cleFil: string | null;
  messageId: string | null;
  enReponseA: string | null;
  references: string[];
  de: Adresse | null;
  a: Adresse[];
  cc: Adresse[];
  repondreA: Adresse[];
  objet: string | null;
  recuLe: Date;
  extrait: string;
  texte: string | null;
  html: string | null;
  tronque: boolean;
  automatique: boolean;
  lu: boolean;
  suivi: boolean;
  emplacements: Emplacement[];
  // Clés du fournisseur.
  libelles: string[];
  // Seulement chez un fournisseur à dossiers : `libelles` s'ajoutent, ceux-ci se retirent, et ce que
  // l'OS a posé d'autre reste.
  libellesQuittes?: string[];
  pieces: PieceLue[];
};
// Ce qui change quand un mail est lu ou rangé ailleurs, sans que son contenu bouge.
export type EtatLu = Pick<MessageLu, 'cle' | 'lu' | 'suivi' | 'emplacements' | 'libelles'> & {
  libellesQuittes: string[];
};
// Un dossier qui n'est ni un emplacement ni les archives est un libellé. « aucun » : un dossier que
// Gmail fabrique, qui ne dit rien du mail.
export type UsageDossier = Emplacement | 'archives' | 'libelle' | 'aucun';
export type LibelleLu = { cle: string; nom: string; fond: string | null; encre: string | null };

// Ce que la copie demande à un fournisseur, en lecture seule.
export type SourceMail = {
  fournisseur: 'gmail' | 'infomaniak';
  // Quand elle se connaît sans rien demander au fournisseur.
  adresse?: string;
  // Mails lus par passage, si ce n'est pas la limite de Google.
  lot?: number;
  profil(): Promise<{ adresse: string; total: number; repere: string }>;
  // Les autres adresses d'envoi de la boîte. null : ce fournisseur ne le dit pas.
  alias(): Promise<string[] | null>;
  libelles(): Promise<LibelleLu[]>;
  lister(curseur: string | null): Promise<{ cles: string[]; suivant: string | null }>;
  lire(cles: string[]): Promise<{ lus: MessageLu[]; absents: string[]; illisibles: string[] }>;
  // null : le repère a expiré, tout est à relire.
  changements(
    repere: string,
  ): Promise<{ touches: string[]; supprimes: string[]; repere: string } | null>;
  // État de mails déjà copiés, sans relire leur contenu.
  etats?(cles: string[]): Promise<EtatLu[]>;
  // Reporte dans la boîte ce qui a été classé dans l'OS jusqu'à cette date. Absent : ce fournisseur ne
  // laisse pas l'OS ranger. À n'appeler que si les écritures réelles sont ouvertes. `sauf` : mails à
  // laisser de côté cette fois. Rend ceux qui n'ont pas pu suivre, à réessayer.
  pousser?(avant: Date, sauf?: string[]): Promise<string[]>;
  // Pièces d'un message, par clé. Une pièce qui n'existe plus manque dans la réponse.
  pieces(cleMessage: string, cles: string[]): Promise<Map<string, Buffer>>;
  // Les mails entiers, tels que reçus, un par un : tous à la fois ne tiendraient pas en mémoire. Un mail
  // qui n'existe plus est passé.
  lireOriginaux?(
    cles: string[],
    garder: (cle: string, brut: Buffer) => Promise<void>,
  ): Promise<void>;
};

// La boîte a été effacée ou passée ailleurs pendant un passage : il s'arrête là.
export class CopieEffacee extends Error {}

// Le fournisseur ne répond pas, ou demande une nouvelle autorisation. Le message s'affiche tel quel :
// il ne reprend jamais la réponse du fournisseur, qui peut citer une adresse.
export class SourceIndisponible extends Error {
  constructor(
    message: string,
    readonly aReconnecter: boolean,
    readonly statut?: number,
  ) {
    super(message);
  }
}
