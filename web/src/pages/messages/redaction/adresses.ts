import type { Adresse } from '../../../messages.js';

const COMPLETE = /^[^\s@<>,;:"']+@[^\s@<>,;:"']+\.[^\s@<>,;:"'.]+$/;
export const valable = (adresse: string) => COMPLETE.test(adresse);

const nettoyer = (adresse: string) =>
  adresse
    .trim()
    .replace(/^mailto:/i, '')
    .toLowerCase();

// Une saisie ou un collage : « Paul <paul@…> », plusieurs adresses, ou un texte à corriger.
export function lireSaisie(saisie: string): Adresse[] {
  // Une virgule entre guillemets appartient au nom.
  const morceaux = saisie.match(/(?:"[^"]*"|<[^>]*>|[^,;\n"<])+/g) ?? [];
  return morceaux.flatMap((morceau): Adresse[] => {
    const texte = morceau.trim();
    if (!texte) return [];
    const nommee = /^(.*?)<([^<>]+)>$/s.exec(texte);
    if (nommee) {
      const nom = nommee[1]!.trim().replace(/^"|"$/g, '').trim();
      return [{ nom: nom || null, adresse: nettoyer(nommee[2]!) }];
    }
    const mots = texte.split(/\s+/);
    return mots.length > 1 && mots.every((m) => valable(nettoyer(m)))
      ? mots.map((m) => ({ nom: null, adresse: nettoyer(m) }))
      : [{ nom: null, adresse: nettoyer(texte) }];
  });
}
