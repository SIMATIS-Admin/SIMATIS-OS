import { plusJours } from '../taches/commun.js';
import { heureParis, jourParis, parisVersIso } from '../taches/creneaux.js';
import { lundiDu } from '../taches/periodes.js';

export type Vue = 'jour' | 'semaine' | 'mois';
export const JOURNEE = 24 * 60;

const NB = '\u00a0';
const midi = (jour: string) => new Date(`${jour}T12:00:00Z`);
const dire = (jour: string, options: Intl.DateTimeFormatOptions) =>
  midi(jour)
    .toLocaleDateString('fr-FR', { ...options, timeZone: 'UTC' })
    .replace(/(^|\s)1(?=\s\p{L})/u, '$11er');

// Minutes depuis minuit, à l'horloge de Paris.
export function minutesDe(iso: string): number {
  const [h = 0, m = 0] = heureParis(iso).split(':').map(Number);
  return h * 60 + m;
}
export const deux = (n: number) => String(n).padStart(2, '0');
export const horloge = (minutes: number) =>
  `${deux(Math.floor(minutes / 60))}:${deux(minutes % 60)}`;
// `minutes` peut déborder sur la veille ou le lendemain.
export const instantDe = (jour: string, minutes: number) =>
  parisVersIso(
    plusJours(jour, Math.floor(minutes / JOURNEE)),
    horloge(((minutes % JOURNEE) + JOURNEE) % JOURNEE),
  );

export function heureDite(minutes: number): string {
  if (minutes === JOURNEE) return 'minuit';
  const m = minutes % 60;
  return `${Math.floor(minutes / 60) % 24}${NB}h${m ? NB + deux(m) : ''}`;
}
export function dureeDite(minutes: number): string {
  if (minutes < 60) return `${minutes}${NB}min`;
  const m = minutes % 60;
  return `${Math.floor(minutes / 60)}${NB}h${m ? NB + deux(m) : ''}`;
}
export const jourDit = (jour: string) =>
  dire(jour, { weekday: 'long', day: 'numeric', month: 'long' });
export const quandDit = (iso: string) => `${jourDit(jourParis(iso))}, ${heureDite(minutesDe(iso))}`;
export const jourCourt = (jour: string) =>
  dire(jour, { weekday: 'short', day: 'numeric', month: 'short' });
export const moisDit = (jour: string) => dire(jour, { month: 'long', year: 'numeric' });
export const semaineLongue = (jour: string) => dire(jour, { weekday: 'long' });
export const semaineDuJour = (jour: string) => dire(jour, { weekday: 'short' });
const enTete = (texte: string) => texte.charAt(0).toUpperCase() + texte.slice(1);

export function titrePeriode(vue: Vue, jour: string, aujourdhui: string): string {
  if (vue === 'mois') return enTete(moisDit(jour));
  if (vue === 'jour') {
    const annee = jour.slice(0, 4);
    return enTete(jourDit(jour)) + (annee === aujourdhui.slice(0, 4) ? '' : ` ${annee}`);
  }
  const lundi = lundiDu(jour);
  const dimanche = plusJours(lundi, 6);
  const memeAnnee = lundi.slice(0, 4) === dimanche.slice(0, 4);
  // Écrit en entier, un changement d'année ne tient pas dans la barre.
  const month = memeAnnee ? 'long' : 'short';
  const fin = dire(dimanche, { day: 'numeric', month, year: 'numeric' });
  const debut = dire(lundi, {
    day: 'numeric',
    ...(lundi.slice(0, 7) === dimanche.slice(0, 7) ? {} : { month }),
    ...(memeAnnee ? {} : { year: 'numeric' }),
  });
  return `${debut === '1' ? '1er' : debut} – ${fin}`;
}

const suite = (du: string, n: number) => Array.from({ length: n }, (_, i) => plusJours(du, i));

// Les semaines entières qui couvrent un mois.
export function joursDuMois(jour: string): string[] {
  const premier = `${jour.slice(0, 7)}-01`;
  const dernier = plusJours(plusMois(premier, 1), -1);
  const du = lundiDu(premier);
  const au = plusJours(lundiDu(dernier), 6);
  return suite(du, Math.round((midi(au).getTime() - midi(du).getTime()) / 86_400_000) + 1);
}
export function joursDe(vue: Vue, jour: string): string[] {
  if (vue === 'jour') return [jour];
  return vue === 'semaine' ? suite(lundiDu(jour), 7) : joursDuMois(jour);
}

export function plusMois(jour: string, n: number): string {
  const [a = 0, m = 0, j = 0] = jour.split('-').map(Number);
  const cible = new Date(Date.UTC(a, m - 1 + n, 1));
  const fin = new Date(Date.UTC(a, m + n, 0)).getUTCDate();
  return `${cible.toISOString().slice(0, 7)}-${deux(Math.min(j, fin))}`;
}
export const avancer = (vue: Vue, jour: string, n: number) =>
  vue === 'mois' ? plusMois(jour, n) : plusJours(jour, vue === 'semaine' ? 7 * n : n);
