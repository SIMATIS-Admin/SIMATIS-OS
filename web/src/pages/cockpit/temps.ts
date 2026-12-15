// Le temps dont le pilote dispose, et les cartes qui y tiennent. Fonctions pures : l'écran les
// rappelle à chaque minute et à chaque changement de durée, sans interroger le serveur.
import type { CandidatCockpit, CreneauCockpit, SelectionCockpit } from '../../api.js';

const MINUTE = 60_000;
export const CARTES_MAX = 5;

export type FenetreDeTemps = {
  // Rendez-vous en cours : le temps se compte à partir de sa fin.
  enRdv: CreneauCockpit | null;
  // Instant où le pilote est libre : maintenant, ou la fin du rendez-vous en cours.
  depart: number;
  // Prochain vrai rendez-vous, après celui en cours.
  prochain: CreneauCockpit | null;
  // Ce qui arrête le temps disponible : prochain rendez-vous ou fin des heures de travail.
  borne: number | null;
  // Minutes jusqu'à la borne ; null sans borne (après les heures de travail).
  minutes: number | null;
};

export function fenetreDeTemps(
  { agenda, heures }: Pick<SelectionCockpit, 'agenda' | 'heures'>,
  maintenant: number,
): FenetreDeTemps {
  const rdv = agenda.filter((a) => !a.reserve);
  const occupe = (instant: number) =>
    rdv.find((r) => Date.parse(r.debut) <= instant && instant < Date.parse(r.fin));
  const enRdv = occupe(maintenant) ?? null;
  // Deux rendez-vous qui s'enchaînent ou se chevauchent : libre seulement à la fin du dernier.
  let depart = maintenant;
  for (let r = occupe(depart); r; r = occupe(depart)) depart = Date.parse(r.fin);
  const prochain = rdv.find((r) => Date.parse(r.debut) > depart) ?? null;
  const finJournee = Date.parse(heures.fin);
  const bornes = [
    ...(prochain ? [Date.parse(prochain.debut)] : []),
    ...(depart < finJournee ? [finJournee] : []),
  ];
  const borne = bornes.length > 0 ? Math.min(...bornes) : null;
  return {
    enRdv,
    depart,
    prochain,
    borne,
    minutes: borne === null ? null : Math.floor((borne - depart) / MINUTE),
  };
}

export type ChoixDeTemps = 15 | 30 | 'borne';

// Une durée fixe qui atteint la borne n'apporte rien de plus que « Jusqu'à ».
export const choixPossibles = ({ minutes }: FenetreDeTemps): ChoixDeTemps[] => [
  ...([15, 30] as const).filter((m) => minutes === null || m < minutes),
  ...(minutes === null ? [] : (['borne'] as const)),
];

// Ce que l'écran présélectionne : tout le temps jusqu'à la borne, ou 30 min le soir.
export const choixParDefaut = (f: FenetreDeTemps): ChoixDeTemps =>
  f.minutes === null ? 30 : 'borne';

// Ce qu'il reste à passer sur la carte en cours.
export const resteEnCours = (
  carte: { minutes: number; depuis: string } | null,
  maintenant: number,
) =>
  carte
    ? Math.max(0, carte.minutes - Math.floor((maintenant - Date.parse(carte.depuis)) / MINUTE))
    : 0;

// Prend les cartes dans l'ordre du serveur tant qu'elles tiennent ; une carte trop longue est sautée.
export function remplir(candidats: CandidatCockpit[], minutes: number) {
  const cartes: CandidatCockpit[] = [];
  let reste = Math.max(0, minutes);
  for (const c of candidats) {
    if (cartes.length === CARTES_MAX) break;
    if (c.minutes > reste) continue;
    cartes.push(c);
    reste -= c.minutes;
  }
  const autres = candidats.filter((c) => !cartes.includes(c));
  const urgentes = autres.filter((c) => c.urgence !== null);
  return {
    cartes,
    urgentes,
    plusTard: [...urgentes, ...autres.filter((c) => c.urgence === null)],
    minutes: cartes.reduce((n, c) => n + c.minutes, 0),
  };
}
