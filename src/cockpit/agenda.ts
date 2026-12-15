// Ce que vaut chaque événement de l'agenda pour le cockpit : un vrai rendez-vous, du temps réservé
// pour travailler, une présence chez un mandat, un jour off. Une seule règle, partagée par le jour
// et la planification de la semaine. Fonctions pures.
import type { Evenement } from '../connecteurs/google/google.js';
import { decaler } from '../pilotage/realisees.js';
import { lireNomPresence } from './presence.js';

export type GenreEvenement = 'presence' | 'reserve' | 'off' | 'ignore' | 'rdv';
export type Theme = 'commerce';
export type Classement = { genre: GenreEvenement; theme?: Theme };

const aplatir = (texte: string) =>
  texte
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();

// « B - <prénom> » ou « V - <prénom> », seul ou suivi de « - <thème> ». Rien d'autre après le
// prénom : « V - Marc Dupont » est une visio avec quelqu'un, pas un créneau.
function lireReserve(titre: string, prenom: string): { theme: string } | null {
  const m = /^[bv] ?- ?(.+)$/.exec(aplatir(titre));
  if (!m?.[1] || / x /.test(` ${m[1]} `)) return null;
  const [nom, ...suite] = m[1].split('-');
  return nom?.trim() === aplatir(prenom) ? { theme: suite.join('-').trim() } : null;
}

// « Marc off », « Congés », « Vacances Marc ». « Vacances de Noël » ou « Léa off » viennent d'un
// calendrier scolaire ou partagé : ils ne vident pas la journée du pilote.
function estAbsence(titre: string, prenom: string): boolean {
  const mots = aplatir(titre)
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  if (!mots.some((m) => /^(off|conges?|vacances)$/.test(m))) return false;
  return mots.length === 1 || mots.includes(aplatir(prenom));
}

export function classerEvenement(
  e: Pick<Evenement, 'titre' | 'journee'>,
  prenom: string,
): Classement {
  if (lireNomPresence(e.titre) !== null) return { genre: 'presence' };
  if (e.journee) return { genre: estAbsence(e.titre, prenom) ? 'off' : 'ignore' };
  const reserve = lireReserve(e.titre, prenom);
  if (!reserve) return { genre: 'rdv' };
  return /commerc|prospection/.test(reserve.theme)
    ? { genre: 'reserve', theme: 'commerce' }
    : { genre: 'reserve' };
}

// Une journée entière porte des dates (minuit UTC chez Google) et une fin exclue.
export const estJourOff = (evenements: Evenement[], jour: string, prenom: string): boolean =>
  evenements.some(
    (e) =>
      classerEvenement(e, prenom).genre === 'off' &&
      jour >= e.debut.toISOString().slice(0, 10) &&
      jour < e.fin.toISOString().slice(0, 10),
  );

// Au-delà, l'agenda n'est pas lu : le premier jour ouvré convient.
export const HORIZON_JOURS = 35;

// Premier jour ouvré après `jour` qui n'est pas un jour off de l'agenda.
export function prochainJourTravaille(
  jour: string,
  evenements: Evenement[],
  prenom: string,
): string {
  let j = jour;
  for (let n = 0; n < HORIZON_JOURS; n += 1) {
    j = decaler(j, 1);
    const w = new Date(`${j}T12:00:00Z`).getUTCDay();
    if (w !== 0 && w !== 6 && !estJourOff(evenements, j, prenom)) return j;
  }
  return j;
}
