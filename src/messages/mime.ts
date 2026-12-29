import { IMAGES_AFFICHABLES, type PieceLue } from './types.js';

// Les parties d'un mail, dites de la même façon quel que soit le fournisseur.
export type Partie = {
  // Son numéro chez le fournisseur.
  cle: string;
  type: string;
  // Nom du fichier, vide pour le texte du mail.
  nom: string;
  cid: string | null;
  taille: number;
  parties: Partie[];
};
export type Corps = { texte: string | null; html: string | null };

// Beaucoup de mails annoncent un jeu de caractères et en emploient un autre : l'UTF-8 se reconnaît.
export function decoderTexte(octets: Buffer, jeu: string | undefined): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(octets);
  } catch {
    try {
      return new TextDecoder(jeu ?? 'windows-1252').decode(octets);
    } catch {
      return octets.toString('latin1');
    }
  }
}

// Le contenu d'une partie, d'après l'encodage qu'elle annonce.
export function decoder(octets: Buffer, encodage: string | undefined): Buffer {
  const nom = encodage?.toLowerCase();
  if (nom === 'base64') return Buffer.from(octets.toString('latin1'), 'base64');
  if (nom !== 'quoted-printable') return octets;
  return Buffer.from(
    octets
      .toString('latin1')
      .replace(/=[ \t]*\r?\n/g, '')
      .replace(/=([0-9a-f]{2})/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16))),
    'latin1',
  );
}

const echapper = (texte: string) =>
  texte.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// Un extrait est souvent échappé, et rempli de caractères invisibles par les lettres d'information.
export const nettoyerExtrait = (extrait: string) =>
  extrait
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\u00ad|\u034f|[\u200b-\u200f]|\u2060|\ufeff/g, '')
    .replace(/\s+/g, ' ')
    .trim();

const estPiece = (p: Partie) => !!p.nom || (p.type.startsWith('image/') && p.cid !== null);

// Une pièce peut être un mail transféré, qui a ses propres parties : on n'y descend pas.
const parmi = (p: Partie, garde: (p: Partie) => boolean): Partie[] =>
  garde(p) ? [p] : p.parties.flatMap((enfant) => parmi(enfant, garde));

const AGENDA = /^(text\/calendar|application\/ics)$/i;
export const estInvitation = ({ type, nom }: Pick<Partie, 'type' | 'nom'>) =>
  AGENDA.test(type) || /\.ics$/i.test(nom);
// Outlook glisse l'invitation parmi les versions du texte, sans lui donner de nom. Gmail l'y met
// aussi, mais la joint en plus.
export function piecesDe(mail: Partie): Partie[] {
  const pieces = parmi(mail, estPiece);
  return pieces.some(estInvitation) ? pieces : parmi(mail, (p) => estPiece(p) || estInvitation(p));
}

// Bien des messageries donnent un Content-ID à toutes leurs pièces, PDF compris : seule compte
// l'image que le texte cite.
function placee({ type, cid }: Partie, html: string | null): boolean {
  if (!cid || !IMAGES_AFFICHABLES.includes(type.toLowerCase())) return false;
  const cites = html?.toLowerCase() ?? '';
  return [cid, encodeURIComponent(cid.toWellFormed())].some((c) =>
    cites.includes(`cid:${c.toLowerCase()}`),
  );
}

export const piecesLues = (mail: Partie, html: string | null): PieceLue[] =>
  piecesDe(mail).map((p) => ({
    cle: p.cle,
    nom: p.nom || (estInvitation(p) ? 'invitation.ics' : 'image'),
    type: p.type,
    taille: p.taille,
    cid: placee(p, html) ? p.cid : null,
  }));

// Les parties qui forment le texte du mail.
export const textesDe = (p: Partie): Partie[] => {
  if (estPiece(p)) return [];
  return /^text\/(plain|html)$/.test(p.type) ? [p] : p.parties.flatMap(textesDe);
};

export async function corpsDe(p: Partie, lire: (p: Partie) => Promise<string>): Promise<Corps> {
  if (estPiece(p)) return { texte: null, html: null };
  if (p.type === 'text/plain') return { texte: await lire(p), html: null };
  if (p.type === 'text/html') return { texte: null, html: await lire(p) };
  if (!p.type.startsWith('multipart/')) return { texte: null, html: null };
  const enfants: Corps[] = [];
  for (const enfant of p.parties) enfants.push(await corpsDe(enfant, lire));
  // Versions d'un même contenu : la dernière est la plus riche. Sinon, des morceaux à la suite.
  if (p.type === 'multipart/alternative')
    return {
      texte: enfants.findLast((c) => c.texte !== null)?.texte ?? null,
      html: enfants.findLast((c) => c.html !== null)?.html ?? null,
    };
  const textes = enfants.flatMap((c) => (c.texte === null ? [] : [c.texte]));
  const html = enfants.some((c) => c.html !== null)
    ? enfants
        .flatMap((c) => c.html ?? (c.texte === null ? [] : `<pre>${echapper(c.texte)}</pre>`))
        .join('\n')
    : null;
  return { texte: textes.length > 0 ? textes.join('\n') : null, html };
}
