import { CIVILITES, enMajuscules } from '../mail/gabarit.js';

// Sépare un nom complet seulement quand c'est sûr : deux mots (civilités mises à part), dont un en
// majuscules, le nom de famille (« Jeanne DUPONT », « DUPONT Jeanne »). Le reste est douteux
// (« Jeanne Dupont », trois mots, un seul mot) : null, on ne devine pas.
export function decouperNom(nom: string): { prenom: string; nomFamille: string } | null {
  const mots = nom
    .trim()
    .split(/\s+/)
    .filter((m) => m && !CIVILITES.test(m));
  if (mots.length !== 2) return null;
  const [a, b] = mots as [string, string];
  if (enMajuscules(a) === enMajuscules(b)) return null;
  return enMajuscules(a) ? { prenom: b, nomFamille: a } : { prenom: a, nomFamille: b };
}

export const composerNom = (prenom?: string | null, nomFamille?: string | null): string =>
  [prenom, nomFamille]
    .map((m) => m?.trim())
    .filter(Boolean)
    .join(' ');
