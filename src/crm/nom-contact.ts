import { CIVILITES, enMajuscules } from '../mail/gabarit.js';

// Un premier mot qui est une particule (« De Gaulle », « Le Roux ») est le début d'un nom de famille,
// pas un prénom : on ne devine pas.
const PARTICULES = /^(de|du|des|d'|d’|le|la|les|van|von|der|den|ben|el|al|di|da|dos|del)$/i;

// Un premier mot qui annonce une boîte générique, un service ou une société n'est pas un prénom
// (« Votre urssaf », « Groupe Exemple », « Accueil Mairie »).
const NON_PRENOMS =
  /^(votre|groupe|service|services|accueil|contact|annonce|annonces|équipe|equipe|compagnie|réseau|reseau|société|societe|association|cabinet|mairie|direction|info|infos|notification|newsletter|support|comptabilité|comptabilite|secrétariat|secretariat)$/i;

// Sépare un nom complet seulement quand c'est sûr : deux mots (civilités mises à part), sans arobase
// ni chiffre. Quand l'un des deux est en majuscules, c'est le nom de famille (« Jeanne DUPONT »,
// « DUPONT Jeanne »). Sinon l'ordre français « Prénom Nom » fait foi (« Jeanne Dupont »), sauf si le
// premier mot est une particule ou annonce une boîte générique, un service ou une société, ou si
// les deux mots sont identiques. Le reste est douteux (trois mots, un seul mot, deux mots en
// majuscules) : null, on ne devine pas.
export function decouperNom(nom: string): { prenom: string; nomFamille: string } | null {
  const mots = nom
    .trim()
    .split(/\s+/)
    .filter((m) => m && !CIVILITES.test(m));
  if (mots.length !== 2) return null;
  const [a, b] = mots as [string, string];
  if (/[@\d]/.test(nom)) return null;
  const majA = enMajuscules(a);
  const majB = enMajuscules(b);
  if (majA && majB) return null;
  if (majA) return { prenom: b, nomFamille: a };
  if (majB) return { prenom: a, nomFamille: b };
  if (PARTICULES.test(a) || NON_PRENOMS.test(a) || a.toLowerCase() === b.toLowerCase()) return null;
  return { prenom: a, nomFamille: b };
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
