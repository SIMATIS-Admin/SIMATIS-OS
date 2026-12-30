import type { EvenementVu, PeriodeAgenda } from '../../agenda.js';
import type { AgendaOs, TacheVue } from '../../api.js';
import { jourParis } from '../taches/creneaux.js';
import { auJour, estAutrui, partDuJour } from './evenements.js';
import { heureDite, JOURNEE, minutesDe } from './temps.js';

export type Occupation = { id: string; nom: string; de: number; a: number };

const OUVRE = 8 * 60;
const FERME = 19 * 60;
const PAS = 15;

export const heuresDe = ({ de, a }: Occupation) =>
  de === 0 && a === JOURNEE ? 'toute la journée' : `${heureDite(de)} – ${heureDite(a)}`;

// L'OS ne sait rien d'un agenda qu'il n'affiche pas.
export const unAgendaCache = (agendas: AgendaOs[]) => agendas.some((a) => a.suivi && !a.affiche);

// Ce qui interdit de dire « vous êtes libre ». Null : l'agenda vient d'être lu.
export function douteSur(lu: PeriodeAgenda, echec: string | null = null): string | null {
  if (lu.etat === 'non_configure')
    return 'Aucun agenda n’est branché : l’OS ne sait pas si vous êtes libre.';
  if (echec || lu.erreur) return 'L’agenda n’a pas pu être relu : vérifiez que vous êtes libre.';
  // Un agenda par lien ne dépend pas du compte : sa panne se lit sur lui.
  const muet = lu.agendas.find((a) => a.suivi && a.erreur);
  return muet
    ? `L’agenda « ${muet.nom} » n’a pas pu être relu : vérifiez que vous êtes libre.`
    : null;
}

// Ce qui prend l'heure de Marc un jour donné : ses rendez-vous et ses tâches à heure dite. Un créneau
// réservé, l'agenda d'un autre qu'il ne fait pas compter, un anniversaire ou une invitation déclinée
// laissent la place.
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
    if (!e.occupe || e.reserve || e.maReponse === 'non') return [];
    if (autre) {
      if (e.agendaId !== autre.id && !e.aussi.includes(autre.id)) return [];
    } else if ((estAutrui(agenda) && !agenda?.suivi) || agenda?.genre === 'feries') return [];
    const entiere = auJour(e, jour) ? { de: 0, a: JOURNEE } : null;
    const part = e.journee ? entiere : partDuJour(e, jour);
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
