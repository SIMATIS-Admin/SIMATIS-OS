import { sansDanger } from '../prospection/redaction.js';
import type { Mode } from './redaction.js';
import type { Adresse } from './types.js';

type MailCite = {
  de: Adresse | null;
  a: Adresse[];
  cc: Adresse[];
  objet: string | null;
  recuLe: Date;
  texte: string | null;
  html: string | null;
};

const echapper = (texte: string) =>
  texte.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const personne = (p: Adresse) =>
  echapper(p.nom?.trim() ? `${p.nom.trim()} <${p.adresse}>` : p.adresse);

// L'heure de Marc, pas celle du serveur.
const quand = (d: Date) => {
  const lire = (o: Intl.DateTimeFormatOptions) =>
    d.toLocaleString('fr-FR', { timeZone: 'Europe/Paris', ...o });
  const jour = lire({ weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  return `${jour} à ${lire({ hour: '2-digit', minute: '2-digit' })}`;
};

// Le contenu seul : la page d'un mail a ses styles et ses en-têtes, qui déborderaient sur la réponse.
function contenu(m: MailCite): string {
  if (m.html === null) return echapper((m.texte ?? '').trim()).replace(/\r?\n/g, '<br>');
  return sansDanger(
    m.html
      .replace(/<head\b[\s\S]*?<\/head\s*>/i, '')
      .replace(/<!doctype[^>]*>/i, '')
      .replace(/<\/?(html|body|title)\b[^>]*>/gi, ''),
  ).trim();
}

// Le mail auquel on répond, tel que Gmail le cite : les autres messageries savent alors le replier.
export function citationDe(mode: Mode, m: MailCite): string {
  if (mode === 'transferer') {
    const lignes = [
      '---------- Message transféré ---------',
      ...(m.de ? [`De : ${personne(m.de)}`] : []),
      `Date : ${quand(m.recuLe)}`,
      `Objet : ${echapper(m.objet?.trim() ?? '')}`,
      ...(m.a.length > 0 ? [`À : ${m.a.map(personne).join(', ')}`] : []),
      ...(m.cc.length > 0 ? [`Copie : ${m.cc.map(personne).join(', ')}`] : []),
    ];
    return `<div class="gmail_quote"><div>${lignes.join('<br>')}</div><br>${contenu(m)}</div>`;
  }
  const auteur = m.de ? `, ${personne(m.de)}` : '';
  return `<div class="gmail_quote"><div class="gmail_attr">Le ${quand(m.recuLe)}${auteur} a écrit :</div><blockquote style="margin:0 0 0 .8ex;border-left:1px solid #ccc;padding-left:1ex">${contenu(m)}</blockquote></div>`;
}
