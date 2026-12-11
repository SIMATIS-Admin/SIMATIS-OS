import { zoned } from '../connecteurs/google/creneaux.js';
import { decaler } from '../pilotage/realisees.js';
import { classerTache, type TacheOuverte } from './programme.js';

// Répartition du temps par espace, prévue et réalisée, sans pointage : le prévu est la durée des
// tâches dont l'échéance tombe dans la période, le réalisé la durée prévue des tâches cochées
// dans la période. Les rendez-vous de l'agenda ne sont pas comptés (l'agenda n'est lu que pour le
// jour affiché, et un rendez-vous n'a pas d'espace).

const FUSEAU = 'Europe/Paris';

export type TacheDuTemps = {
  slug: string;
  type: TacheOuverte['type'];
  dureeMinutes: number | null;
  echeance: Date | null;
  faitAt: Date | null;
};

export type PeriodeTemps = { debut: Date; fin: Date };

export type TempsEspace = { slug: string; nom: string; prevu: number; realise: number };

export type TempsCockpit = {
  semaine: { debut: string; fin: string; espaces: TempsEspace[] };
  mois: { debut: string; fin: string; espaces: TempsEspace[] };
};

// Lundi de la semaine du jour donné (la semaine va du lundi au dimanche).
export function lundiDeLaSemaine(jour: string): string {
  const w = new Date(`${jour}T12:00:00Z`).getUTCDay();
  return decaler(jour, -((w + 6) % 7));
}

// Premier jour du mois du jour donné, et du mois suivant.
export const debutDuMois = (jour: string): string => `${jour.slice(0, 7)}-01`;
export function debutDuMoisSuivant(jour: string): string {
  const [a, m] = jour.slice(0, 7).split('-').map(Number) as [number, number];
  return m === 12 ? `${a + 1}-01-01` : `${a}-${String(m + 1).padStart(2, '0')}-01`;
}

const dans = (d: Date | null, p: PeriodeTemps) => d !== null && d >= p.debut && d < p.fin;

// Les espaces qui n'ont ni prévu ni réalisé sur la période ne figurent pas ; le plus chargé en tête.
export function repartirTemps(
  taches: TacheDuTemps[],
  espaces: { slug: string; nom: string }[],
  periode: PeriodeTemps,
): TempsEspace[] {
  const lignes = new Map<string, TempsEspace>(
    espaces.map((e) => [e.slug, { slug: e.slug, nom: e.nom, prevu: 0, realise: 0 }]),
  );
  for (const t of taches) {
    // L'agenda porte déjà les réunions et les déjeuners.
    if (t.type === 'reunion' || t.type === 'dejeuner') continue;
    const ligne = lignes.get(t.slug);
    if (!ligne) continue;
    const { minutes } = classerTache(t);
    if (dans(t.echeance, periode)) ligne.prevu += minutes;
    if (dans(t.faitAt, periode)) ligne.realise += minutes;
  }
  return [...lignes.values()]
    .filter((l) => l.prevu > 0 || l.realise > 0)
    .sort((a, b) => b.prevu - a.prevu || b.realise - a.realise || a.nom.localeCompare(b.nom, 'fr'));
}

// Les deux périodes affichées pour un jour : sa semaine (lundi au dimanche) et son mois, en
// minuits de Paris. `fin` des libellés est le dernier jour inclus.
export function periodesDuTemps(jour: string) {
  const lundi = lundiDeLaSemaine(jour);
  const debutMois = debutDuMois(jour);
  const moisSuivant = debutDuMoisSuivant(jour);
  const borne = (j: string) => zoned(j, '00:00', FUSEAU);
  return {
    semaine: {
      debut: lundi,
      fin: decaler(lundi, 6),
      periode: { debut: borne(lundi), fin: borne(decaler(lundi, 7)) },
    },
    mois: {
      debut: debutMois,
      fin: decaler(moisSuivant, -1),
      periode: { debut: borne(debutMois), fin: borne(moisSuivant) },
    },
  };
}
