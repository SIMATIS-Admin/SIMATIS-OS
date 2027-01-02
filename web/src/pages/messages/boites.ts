import type { BoiteCopiee, ColonneMails, LigneMail } from '../../messages.js';
import { COULEURS } from './couleurs.js';
import { teinteLibelle } from './textes.js';

// Une boîte que l'écran montre, par l'espace à qui elle appartient.
export type UneBoite = {
  slug: string;
  nom: string;
  couleur: string;
  etat: BoiteCopiee;
  colonne: ColonneMails | null;
};
// À qui est un mail : toujours le nom avec la couleur.
export type Marque = Pick<UneBoite, 'nom' | 'couleur'>;

// La couleur voulue si elle est libre et se lit, sinon la première de la palette que personne n'a ni
// ne demande.
export function couleursDesBoites(
  boites: { slug: string; voulue: string | null }[],
): Map<string, string> {
  const donnees = new Map<string, string>();
  const prises = new Set<string>();
  const donner = (slug: string, couleur: string) => {
    donnees.set(slug, couleur);
    prises.add(couleur);
  };
  const lisible = (c: string | null) => c !== null && /^#[\da-f]{6}$/i.test(c);
  for (const { slug, voulue } of boites) {
    const teinte = teinteLibelle(voulue);
    if (lisible(voulue) && !prises.has(teinte)) donner(slug, teinte);
  }
  const palette = COULEURS.filter((c) => c.fond !== null).map((c) => teinteLibelle(c.fond));
  for (const { slug } of boites)
    if (!donnees.has(slug))
      donner(slug, palette.find((c) => !prises.has(c)) ?? teinteLibelle(null));
  return donnees;
}

// Des conversations de plusieurs boîtes n'ont ni les mêmes libellés, ni les mêmes droits.
export const melees = (lignes: LigneMail[]) => lignes.some((l) => l.boite !== lignes[0]?.boite);
