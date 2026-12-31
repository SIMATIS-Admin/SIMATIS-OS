import MailComposer from 'nodemailer/lib/mail-composer';
import type MimeNode from 'nodemailer/lib/mime-node';
import { htmlEnTexte } from '../mail/en-texte.js';
import { sansDanger } from '../mail/sans-danger.js';
import { signatureHtml } from '../prospection/signatures.js';
import type { Adresse } from './types.js';

export type AComposer = {
  // null : la messagerie met elle-même l'adresse et le nom du compte.
  de: Adresse | null;
  a: Adresse[];
  cc: Adresse[];
  cci: Adresse[];
  objet: string;
  corps: string;
  citation: string;
  messageId: string;
  enReponseA: string | null;
  references: string[];
  date: Date;
  signature: {
    typeMime: string;
    contenu: Buffer;
    largeur: number;
    lien: string | null;
    alt: string;
  } | null;
  // Images placées dans le mail cité.
  images: { cid: string; type: string; contenu: Buffer }[];
  pieces: { nom: string; type: string; contenu: Buffer }[];
};

const POLICE = 'font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5';
const uneLigne = (s: string) => s.replace(/[\r\n]+/g, ' ');
const gens = (liste: Adresse[]) =>
  liste.map((g) => ({ name: uneLigne(g.nom ?? ''), address: uneLigne(g.adresse) }));

export const enveloppe = (m: Pick<AComposer, 'a' | 'cc' | 'cci'> & { de: Adresse | null }) => ({
  from: m.de?.adresse ?? '',
  to: [...new Set([...m.a, ...m.cc, ...m.cci].map((g) => g.adresse))],
});

// Le texte d'un mail, paragraphes compris.
export const texteDuMail = (html: string) =>
  htmlEnTexte(html.replace(/<\/p>/gi, '</p>\n'))
    .replace(/\n{3,}/g, '\n\n')
    .trim();

const estDeType = (type: string) => (n: MimeNode) => {
  const declare = n.getHeader('Content-Type');
  return typeof declare === 'string' && declare.startsWith(type);
};

// Une page rangée avec ses images dans un même lot, à côté de l'agenda : Mail d'Apple n'affiche alors
// rien du mail. Les images entourent donc toutes ses versions, comme dans une invitation d'Outlook.
function pageACoteDeLAgenda(racine: MimeNode) {
  const alternative = estDeType('multipart/alternative');
  const autour = alternative(racine) ? racine : racine.childNodes.find(alternative);
  const lot = autour?.childNodes.find(estDeType('multipart/related'));
  const [page, ...images] = lot?.childNodes ?? [];
  if (!autour || !page) return;
  const versions = autour.childNodes.map((v) => (v === lot ? page : v));
  autour.setHeader('Content-Type', 'multipart/related; type="multipart/alternative"');
  autour.childNodes = [];
  const dedans = autour.createChild('multipart/alternative');
  for (const version of versions) dedans.appendChild(version);
  for (const image of images) autour.appendChild(image);
}

export function composer(m: AComposer): Promise<Buffer> {
  // Propre à ce mail : un mail cité peut porter une signature de l'OS, sous le même nom.
  const cid = `signature-${m.messageId.replace(/[<>]/g, '')}`;
  const signature = m.signature
    ? signatureHtml(m.signature).replace('cid:signature', `cid:${cid}`)
    : '';
  const corps = sansDanger(m.corps);
  const citation = sansDanger(m.citation);
  // Sans méthode, c'est un fichier d'agenda joint à la main : il garde son nom, comme les autres.
  const invitation = m.pieces.find((p) => /^text\/calendar\b.*\bmethod=/i.test(p.type));
  const texte = [texteDuMail(corps), texteDuMail(citation)].filter(Boolean).join('\n\n');
  const mail = new MailComposer({
    ...(m.de ? { from: gens([m.de])[0]! } : {}),
    to: gens(m.a),
    cc: gens(m.cc),
    subject: uneLigne(m.objet),
    messageId: m.messageId,
    date: m.date,
    ...(m.enReponseA ? { inReplyTo: m.enReponseA } : {}),
    ...(m.references.length > 0 ? { references: m.references } : {}),
    text: texte,
    html: `<div style="${POLICE}">${corps}</div>${signature}${citation}`,
    // En version du mail, et non en pièce : la messagerie propose alors de répondre. Pas les deux :
    // Mail d'Apple n'afficherait plus le texte d'un mail signé.
    ...(invitation
      ? {
          alternatives: [
            {
              // Nommée ici : par `filename`, elle deviendrait une simple pièce jointe.
              filename: false,
              contentType: `${uneLigne(invitation.type)}; name="${uneLigne(invitation.nom)}"`,
              content: invitation.contenu,
            },
          ],
        }
      : {}),
    attachments: [
      ...(m.signature
        ? [
            {
              cid,
              filename: `signature.${m.signature.typeMime === 'image/png' ? 'png' : 'jpg'}`,
              contentType: m.signature.typeMime,
              contentDisposition: 'inline' as const,
              content: m.signature.contenu,
            },
          ]
        : []),
      ...m.images.map((i) => ({
        cid: uneLigne(i.cid),
        contentType: uneLigne(i.type),
        contentDisposition: 'inline' as const,
        content: i.contenu,
      })),
      ...m.pieces
        .filter((p) => p !== invitation)
        .map((p) => ({
          filename: uneLigne(p.nom),
          contentType: uneLigne(p.type),
          content: p.contenu,
        })),
    ],
  }).compile();
  if (invitation) pageACoteDeLAgenda(mail);
  return mail.build();
}
