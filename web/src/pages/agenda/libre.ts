import type { EvenementVu } from '../../agenda.js';
import type { AgendaOs, TacheVue } from '../../api.js';
import { jourParis } from '../taches/creneaux.js';
import { enBandeau, estAutrui, partDuJour } from './evenements.js';
import { JOURNEE, minutesDe } from './temps.js';

export type Occupation = { id: string; nom: string; de: number; a: number };

const OUVRE = 8 * 60;
const FERME = 19 * 60;
const PAS = 15;

// Ce qui prend l'heure de Marc un jour donné : ses rendez-vous et ses tâches à heure dite. Un créneau
// réservé, l'agenda d'un autre ou une invitation déclinée laissent la place.
export function occupations(
  jour: string,
  evenements: EvenementVu[],
  agendas: AgendaOs[],
  taches: TacheVue[] = [],
  // Une salle ou l'agenda d'un autre : on ne regarde que lui.
  autre?: AgendaOs,
): Occupation[] {
  const parId = new Map(agendas.map((a) => [a.id, a]));
  const siens = evenements.flatMap((e) => {
    const agenda = e.agendaId ? parId.get(e.agendaId) : undefined;
    if (e.reserve || enBandeau(e) || e.maReponse === 'non') return [];
    if (autre) {
      if (e.agendaId !== autre.id && !e.aussi.includes(autre.id)) return [];
    } else if (estAutrui(agenda) || agenda?.genre === 'feries') return [];
    const part = partDuJour(e, jour);
    return part ? [{ id: e.id, nom: e.client?.nom ?? e.titre, ...part }] : [];
  });
  const faire = taches.flatMap((t) => {
    if (t.fait || !t.avecHeure || !t.echeance || jourParis(t.echeance) !== jour) return [];
    const de = minutesDe(t.echeance);
    return [{ id: t.id, nom: t.titre, de, a: Math.min(JOURNEE, de + (t.dureeMinutes ?? 30)) }];
  });
  return [...siens, ...faire].sort((x, y) => x.de - y.de);
}

export const chevauche = (occupees: Occupation[], de: number, a: number, sauf?: string | null) =>
  occupees.filter((o) => o.id !== sauf && o.de < a && de < o.a);

// Les premiers créneaux libres d'un jour, dans la journée de travail et jamais dans le passé.
export function creneauxLibres(
  occupees: Occupation[],
  duree: number,
  { depuis = OUVRE, n = 1, sauf }: { depuis?: number; n?: number; sauf?: string | null } = {},
): number[] {
  const trouves: number[] = [];
  let de = Math.max(OUVRE, Math.ceil(depuis / PAS) * PAS);
  while (de + duree <= FERME && trouves.length < n) {
    const gene = chevauche(occupees, de, de + duree, sauf);
    if (gene.length === 0) {
      trouves.push(de);
      // Trois heures proposées à un quart d'heure d'écart ne seraient pas un choix.
      de += Math.max(60, duree);
    } else de = Math.ceil(Math.max(...gene.map((o) => o.a)) / PAS) * PAS;
  }
  return trouves;
}

export type Creneau = { jour: string; de: number };
export function premierLibre(
  jours: string[],
  duree: number,
  occupeesDe: (jour: string) => Occupation[],
  maintenant: Date,
): Creneau | null {
  const instant = maintenant.toISOString();
  const [ajd, heure] = [jourParis(instant), minutesDe(instant)];
  for (const jour of jours) {
    const semaine = new Date(`${jour}T12:00:00Z`).getUTCDay();
    if (jour < ajd || semaine === 0 || semaine === 6) continue;
    const [de] = creneauxLibres(occupeesDe(jour), duree, jour === ajd ? { depuis: heure } : {});
    if (de !== undefined) return { jour, de };
  }
  return null;
}
