import { fetchEtatBoite, type BoiteCopiee, type EtatBoite } from '../../messages.js';

export const estCopiee = (e: EtatBoite | null): e is BoiteCopiee =>
  e?.etat === 'copie' || e?.etat === 'a_jour';

// Espaces dont la boîte est copiée, ou non : la recherche du haut n'interroge pas une boîte absente.
const connues = new Map<string, boolean>();
// null : à redemander.
export function retenirCopie(slug: string, copiee: boolean | null): void {
  if (copiee === null) connues.delete(slug);
  else connues.set(slug, copiee);
}
export const copieConnue = (slug: string) => connues.get(slug);
export async function aUneCopie(slug: string): Promise<boolean> {
  if (!connues.has(slug)) connues.set(slug, estCopiee(await fetchEtatBoite(slug)));
  return connues.get(slug) ?? false;
}
