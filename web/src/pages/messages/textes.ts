import type { Adresse, LigneMail } from '../../messages.js';

const ESPACE = '\u00a0';
export const heure = (d: Date) =>
  `${d.getHours()}${ESPACE}h${d.getMinutes() ? ESPACE + String(d.getMinutes()).padStart(2, '0') : ''}`;
const memeJour = (a: Date, b: Date) => a.toDateString() === b.toDateString();
const decale = (d: Date, jours: number) =>
  new Date(d.getFullYear(), d.getMonth(), d.getDate() + jours);
export const enTete = (texte: string) => texte.charAt(0).toUpperCase() + texte.slice(1);

export function quandCourt(iso: string, maintenant = new Date()): string {
  const d = new Date(iso);
  if (memeJour(d, maintenant)) return heure(d);
  return d.getFullYear() === maintenant.getFullYear()
    ? d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })
    : d.toLocaleDateString('fr-FR');
}
export function quandLong(iso: string, maintenant = new Date()): string {
  const d = new Date(iso);
  const jour = memeJour(d, maintenant)
    ? 'aujourd’hui'
    : memeJour(d, decale(maintenant, -1))
      ? 'hier'
      : memeJour(d, decale(maintenant, 1))
        ? 'demain'
        : d.toLocaleDateString('fr-FR', {
            // À venir, le jour de la semaine aide à décider ; passé, il encombre.
            ...(d > maintenant ? { weekday: 'long' } : {}),
            day: 'numeric',
            month: 'long',
            ...(d.getFullYear() === maintenant.getFullYear() ? {} : { year: 'numeric' }),
          });
  return `${jour} à ${heure(d)}`;
}

// Pour une date passée : « à 7 h 02 », « hier à 14 h », « le 3 janvier à 9 h »
export const quandA = (iso: string, maintenant?: Date) =>
  quandLong(iso, maintenant)
    .replace(/^aujourd’hui /, '')
    .replace(/^(\d)/, 'le $1');
// « de 7 h 02 », « d’hier à 14 h », « du 3 janvier à 9 h »
export const quandDe = (iso: string, maintenant?: Date) =>
  quandA(iso, maintenant).replace(/^à /, 'de ').replace(/^hier/, 'd’hier').replace(/^le /, 'du ');

export const nomDe = (a: Adresse) => a.nom?.trim() || a.adresse;
// Le prénom seul quand le nom ressemble à celui d'une personne ; une société garde son nom entier.
const court = (a: Adresse) => {
  const nom = nomDe(a);
  const mots = nom.split(/\s+/);
  return mots.length === 2 || mots.length === 3 ? mots[0]! : nom;
};

export function interlocuteur(l: LigneMail): string {
  const [premier] = l.interlocuteurs;
  if (!premier) return l.dernierDeMoi ? 'Sans destinataire' : 'Expéditeur inconnu';
  if (l.nbMessages === 1) return `${l.dernierDeMoi ? 'À : ' : ''}${nomDe(premier)}`;
  if (!l.moi && l.interlocuteurs.length === 1) return nomDe(premier);
  const noms = l.interlocuteurs.map(court);
  if (!l.moi) return noms.join(', ');
  return (l.dernierDeMoi ? ['Moi', ...noms] : [...noms, 'moi']).join(', ');
}

export const objetDe = (l: { objet: string | null }) => l.objet?.trim() || '(sans objet)';
export const nombre = (n: number) => n.toLocaleString('fr-FR');
export const pluriel = (n: number, un: string, des: string) => `${nombre(n)} ${n > 1 ? des : un}`;

const GRIS = '#56677c';
const composantes = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const contrasteSurBlanc = (rvb: number[]) => {
  const [r = 0, v = 0, b = 0] = rvb.map((c) => {
    const x = c / 255;
    return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
  });
  return 1.05 / (0.2126 * r + 0.7152 * v + 0.0722 * b + 0.05);
};
// Couleur du libellé dans Gmail, foncée jusqu'à se lire sur un fond clair de la même teinte.
export function teinteLibelle(fond: string | null): string {
  if (!fond || !/^#[\da-f]{6}$/i.test(fond)) return GRIS;
  let rvb = composantes(fond);
  while (contrasteSurBlanc(rvb) < 5.5) rvb = rvb.map((c) => Math.floor(c * 0.92));
  return `#${rvb.map((c) => c.toString(16).padStart(2, '0')).join('')}`;
}

// Image placée hors du mail, dont le chargement préviendrait l'expéditeur. Lu balise par balise :
// une seule expression sur tout le texte repartirait de chaque « <img » et figerait l'écran.
export const imagesDistantes = (html: string) =>
  /url\(\s*["']?https:/i.test(html) ||
  html.split('<').some((balise) => /^img\b[^>]*?\ssrc\s*=\s*["']?\s*https:/i.test(balise));

export const initiales = (nom: string) =>
  nom
    .split(/\s+/)
    .filter((mot) => /^\p{L}/u.test(mot))
    .slice(0, 2)
    .map((mot) => mot[0])
    .join('')
    .toUpperCase();
export function taille(octets: number): string {
  if (octets < 1024) return `${octets}${ESPACE}o`;
  const ko = octets / 1024;
  const [valeur, unite] = ko < 1024 ? [Math.round(ko), 'Ko'] : [ko / 1024, 'Mo'];
  return `${valeur.toLocaleString('fr-FR', { maximumFractionDigits: 1 })}${ESPACE}${unite}`;
}

const JOURS_LAISSE = 3;
const minuit = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
// Un brouillon qu'on a pu oublier.
export function laisseDepuis(iso: string, maintenant = new Date()): string | null {
  const jours = Math.round((minuit(maintenant) - minuit(new Date(iso))) / 86_400_000);
  return jours > JOURS_LAISSE ? `Laissé depuis ${pluriel(jours, 'jour', 'jours')}` : null;
}
