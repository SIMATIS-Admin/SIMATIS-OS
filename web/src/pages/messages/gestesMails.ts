import type { GesteMail, LigneMail } from '../../messages.js';
import { quandRevient } from './inbox/regles.js';
import { nombre } from './textes.js';
import type { DemandeListe } from './usePages.js';

// Ce qu'un geste change, tel que le serveur le fera : l'écran le montre sans l'attendre.
export function effet(l: LigneMail, g: GesteMail): LigneMail {
  switch (g.geste) {
    case 'archiver':
      return { ...l, enBoite: false, attente: null };
    case 'boite':
    case 'restaurer':
    case 'pas_spam':
      return { ...l, enBoite: true, spam: false, corbeille: false, attente: null };
    case 'corbeille':
      return { ...l, corbeille: true, spam: false, enBoite: false, attente: null };
    case 'spam':
      return { ...l, spam: true, enBoite: false, attente: null };
    case 'lu':
      return { ...l, nonLu: false };
    case 'non_lu':
      return { ...l, nonLu: true };
    case 'suivre':
      return { ...l, suivi: true };
    case 'ne_plus_suivre':
      return { ...l, suivi: false };
    case 'libeller':
      return {
        ...l,
        libelles: [...new Set([...l.libelles.filter((x) => !g.retirer.includes(x)), ...g.ajouter])],
      };
    case 'attente':
      return { ...l, attente: g.jusqua };
  }
}

export const enAttente = (l: LigneMail, maintenant: Date) =>
  l.attente !== null && Date.parse(l.attente) > maintenant.getTime();
// Revenue d'une attente, elle y est même archivée.
const dansLaBoite = (l: LigneMail, maintenant: Date) =>
  !enAttente(l, maintenant) && (l.enBoite || l.attente !== null);

export function dansLaVue(
  l: LigneMail,
  { vue, filtre, q }: DemandeListe,
  maintenant: Date,
): boolean {
  if (filtre === 'nonlus' && !l.nonLu) return false;
  if (filtre === 'pj' && !l.pieces) return false;
  if (!q && vue === 'spam') return l.spam;
  if (!q && vue === 'corbeille') return l.corbeille;
  if (l.spam || l.corbeille) return false;
  if (q) return true;
  if (vue === 'boite') return dansLaBoite(l, maintenant);
  if (vue === 'attente') return enAttente(l, maintenant);
  if (vue === 'suivis') return l.suivi;
  return vue.startsWith('l:') ? l.libelles.includes(vue.slice(2)) : true;
}

export type Action =
  | 'archiver'
  | 'boite'
  | 'corbeille'
  | 'restaurer'
  | 'spam'
  | 'pas_spam'
  | 'lu'
  | 'non_lu'
  | 'attente'
  | 'libeller';

// Ce qui a un sens pour ces conversations, dans l'ordre des boutons. `possible` : la boîte se classe
// d'ici ; sinon seule la mise en attente, qui n'existe que dans l'OS.
export function actions(lignes: LigneMail[], possible: boolean, maintenant: Date): Action[] {
  if (lignes.length === 0) return [];
  if (lignes.some((l) => l.spam || l.corbeille)) {
    if (!possible) return [];
    return lignes.every((l) => l.corbeille) ? ['restaurer'] : ['pas_spam', 'corbeille'];
  }
  const absentes = lignes.every((l) => enAttente(l, maintenant));
  if (!possible) return absentes ? ['boite', 'attente'] : ['attente'];
  return [
    lignes.some((l) => dansLaBoite(l, maintenant)) ? 'archiver' : 'boite',
    'corbeille',
    lignes.some((l) => l.nonLu) ? 'lu' : 'non_lu',
    'attente',
    'libeller',
    'spam',
  ];
}

// Sur Gmail, ramener dans la boîte ne fait que finir l'attente : l'OS n'y range rien.
export const gesteDe = (
  action: Exclude<Action, 'attente' | 'libeller'>,
  possible: boolean,
): GesteMail =>
  action === 'boite' && !possible ? { geste: 'attente', jusqua: null } : { geste: action };

const DITS: Partial<Record<GesteMail['geste'], [une: string, plusieurs: string]>> = {
  archiver: ['archivée', 'archivées'],
  boite: ['remise dans la boîte de réception', 'remises dans la boîte de réception'],
  corbeille: ['mise à la corbeille', 'mises à la corbeille'],
  restaurer: ['sortie de la corbeille', 'sorties de la corbeille'],
  spam: ['signalée comme indésirable', 'signalées comme indésirables'],
  pas_spam: ['remise dans la boîte de réception', 'remises dans la boîte de réception'],
  lu: ['marquée comme lue', 'marquées comme lues'],
  non_lu: ['marquée comme non lue', 'marquées comme non lues'],
};

// Ce qui vient d'être fait ; vide quand cela se voit déjà.
export function dit(g: GesteMail, n: number, maintenant: Date): string {
  const sujet = n > 1 ? `${nombre(n)} conversations` : 'Conversation';
  if (g.geste === 'libeller') return n > 1 ? `Libellés changés sur ${sujet}.` : 'Libellés changés.';
  if (g.geste === 'attente' && g.jusqua) {
    const quand = quandRevient(g.jusqua, maintenant);
    return `${sujet} en attente, ${n > 1 ? 'elles reviennent' : 'elle revient'} ${quand}.`;
  }
  const mots = DITS[g.geste === 'attente' ? 'boite' : g.geste];
  return mots ? `${sujet} ${mots[n > 1 ? 1 : 0]}.` : '';
}

// La conversation est réglée : on passe à la suivante.
export const quitte = (g: GesteMail): boolean =>
  g.geste === 'attente'
    ? g.jusqua !== null
    : ['archiver', 'corbeille', 'spam', 'restaurer', 'pas_spam'].includes(g.geste);
