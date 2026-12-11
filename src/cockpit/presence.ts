import type { Evenement } from '../connecteurs/google/google.js';
import { zoned } from '../connecteurs/google/creneaux.js';
import { decaler } from '../pilotage/realisees.js';

export type Presence = {
  // The mandate the day belongs to; null = a day of the own activity.
  slug: string | null;
  // The invitation that decided it.
  evenement: Evenement | null;
  // « P - » names that match no mandate: reported rather than guessed.
  inconnus: string[];
  // Other mandates present the same day (the winner is not repeated).
  autres: string[];
};

const FUSEAU = 'Europe/Paris';
const PRESENCE = /^\s*P\s*-\s*(.+?)\s+x\s+/i;

// « P - <client> x <SIMATIS> », with an optional « - <objet> » after: the client name, as typed.
export function lireNomPresence(titre: string): string | null {
  return PRESENCE.exec(titre)?.[1]?.trim() ?? null;
}

const normaliser = (nom: string) => nom.trim().replace(/\s+/g, ' ').toLowerCase();

// Time of the event inside the Paris day, in ms. An all-day event carries a date, not an instant
// (Google gives UTC midnight, and an exclusive end date): comparing dates keeps it off the time zone.
function dureeDansLeJour(e: Evenement, jour: string): number {
  if (e.journee) {
    const debut = e.debut.toISOString().slice(0, 10);
    const fin = e.fin.toISOString().slice(0, 10);
    return jour >= debut && jour < fin ? 24 * 60 * 60_000 : 0;
  }
  // Day boundaries are Paris wall-clock midnights: the day is 23 or 25 h long at a time change.
  const debutJour = zoned(jour, '00:00', FUSEAU).getTime();
  const finJour = zoned(decaler(jour, 1), '00:00', FUSEAU).getTime();
  return Math.max(0, Math.min(e.fin.getTime(), finJour) - Math.max(e.debut.getTime(), debutJour));
}

// Which mandate a Paris day (YYYY-MM-DD) belongs to, read from the « P - » invitations. The
// longest presence wins, so an all-day invitation beats a timed one.
export function mandatDuJour(
  evenements: Evenement[],
  mandats: { slug: string; nomAgenda: string }[],
  jour: string,
): Presence {
  const parNom = new Map(mandats.map((m) => [normaliser(m.nomAgenda), m.slug]));
  const connues: { slug: string; evenement: Evenement; duree: number }[] = [];
  const inconnus = new Map<string, string>();

  for (const evenement of evenements) {
    const nom = lireNomPresence(evenement.titre);
    if (nom === null) continue;
    const duree = dureeDansLeJour(evenement, jour);
    if (duree <= 0) continue;
    const slug = parNom.get(normaliser(nom));
    if (slug) connues.push({ slug, evenement, duree });
    else if (!inconnus.has(normaliser(nom))) inconnus.set(normaliser(nom), nom);
  }

  // Stable sort: on a tie the earliest invitation (events arrive sorted by start) wins.
  connues.sort((a, b) => b.duree - a.duree);
  const gagnant = connues[0];
  return {
    slug: gagnant?.slug ?? null,
    evenement: gagnant?.evenement ?? null,
    inconnus: [...inconnus.values()],
    autres: [...new Set(connues.map((c) => c.slug))].filter((s) => s !== gagnant?.slug),
  };
}
