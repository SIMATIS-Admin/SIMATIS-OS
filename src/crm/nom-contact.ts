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

// Pour la création et la réception : on ne sépare que l'ordre « prénom nom » sans civilité, afin que
// le nom complet reste exactement celui qui a été saisi (sinon il serait réécrit, et un échange
// avec un CRM qui garde « DUPONT Jeanne » se corrigerait à chaque passage).
export function separerNom(nom: string): { prenom: string; nomFamille: string } | null {
  const d = decouperNom(nom);
  if (!d) return null;
  return composerNom(d.prenom, d.nomFamille) === nom.trim().replace(/\s+/g, ' ') ? d : null;
}

export const composerNom = (prenom?: string | null, nomFamille?: string | null): string =>
  [prenom, nomFamille]
    .map((m) => m?.trim())
    .filter(Boolean)
    .join(' ');
