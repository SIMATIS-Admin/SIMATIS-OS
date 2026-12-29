import { decaler } from '../pilotage/realisees.js';

export type JourFerie = { jour: string; nom: string };

// Dimanche de Pâques, par l'algorithme de Butcher.
function paques(annee: number): string {
  const [a, b, c] = [annee % 19, Math.floor(annee / 100), annee % 100];
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - Math.floor(b / 4) - g + 15) % 30;
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const n = h + l - 7 * m + 114;
  return new Date(Date.UTC(annee, Math.floor(n / 31) - 1, (n % 31) + 1)).toISOString().slice(0, 10);
}

export function joursFeries(annee: number, alsaceMoselle = false): JourFerie[] {
  const p = paques(annee);
  const le = (jour: string, nom: string) => ({ jour: `${annee}-${jour}`, nom });
  const apres = (jours: number, nom: string) => ({ jour: decaler(p, jours), nom });
  return [
    le('01-01', 'Jour de l’An'),
    ...(alsaceMoselle ? [apres(-2, 'Vendredi saint')] : []),
    apres(1, 'Lundi de Pâques'),
    le('05-01', 'Fête du Travail'),
    le('05-08', 'Victoire de 1945'),
    apres(39, 'Ascension'),
    apres(50, 'Lundi de Pentecôte'),
    le('07-14', 'Fête nationale'),
    le('08-15', 'Assomption'),
    le('11-01', 'Toussaint'),
    le('11-11', 'Armistice de 1918'),
    le('12-25', 'Noël'),
    ...(alsaceMoselle ? [le('12-26', 'Saint-Étienne')] : []),
  ].sort((a, b) => a.jour.localeCompare(b.jour));
}

export const feriesEntre = (du: string, au: string, alsaceMoselle: boolean): JourFerie[] => {
  const [premiere, derniere] = [Number(du.slice(0, 4)), Number(au.slice(0, 4))];
  return Array.from({ length: derniere - premiere + 1 }, (_, n) =>
    joursFeries(premiere + n, alsaceMoselle),
  )
    .flat()
    .filter((f) => f.jour >= du && f.jour <= au);
};
