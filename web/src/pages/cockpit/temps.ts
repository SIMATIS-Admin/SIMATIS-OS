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

// Les mails d'un même espace, sur une seule carte. Ceux qui ne visent personne de connu ont la leur :
// la séquence de relance ne saurait pas les écrire.
export type Mails = {
  genre: 'mails';
  mail: NonNullable<CandidatCockpit['mail']>;
  campagne?: string;
  id: string;
  espace: string;
  taches: CandidatCockpit[];
  // Une personne citée par deux tâches ne reçoit qu'un mail : elle compte une fois, son temps aussi.
  personnes: number;
  minutes: number;
  // D'autres mails de la même sorte sont déjà proposés plus haut.
  suite: boolean;
};
export type LigneCockpit = CandidatCockpit | Mails;

export const personneDe = (c: CandidatCockpit) => c.personne ?? c.id;

const cleDe = (c: CandidatCockpit) => `mails:${c.mail}:${c.campagne ?? c.espace}`;
const nouveaux = (c: CandidatCockpit, suite: boolean): Mails => ({
  genre: 'mails',
  mail: c.mail ?? 'autre',
  ...(c.campagne ? { campagne: c.campagne } : {}),
  id: `${cleDe(c)}${suite ? ':suite' : ''}`,
  espace: c.espace,
  taches: [],
  personnes: 0,
  minutes: 0,
  suite,
});
const connait = (r: Mails, c: CandidatCockpit) =>
  r.taches.some((t) => personneDe(t) === personneDe(c));
const joindre = (r: Mails, c: CandidatCockpit) => {
  if (!connait(r, c)) {
    r.personnes += 1;
    r.minutes += c.minutes;
  }
  r.taches.push(c);
};
// Un mail seul n'a rien à regrouper : il garde sa carte et ses gestes, sauf si c'est Claude qui le
// prépare, ce que seule la carte des mails sait dire.
const alleger = (lignes: LigneCockpit[]): LigneCockpit[] =>
  lignes.map((l) =>
    l.genre === 'mails' && l.taches.length === 1 && l.mail !== 'prete' && l.mail !== 'attendue'
      ? (l.taches[0] ?? l)
      : l,
  );

// Prend les cartes dans l'ordre du serveur tant qu'elles tiennent ; une carte trop longue est
// sautée. Les mails rejoignent un à un la carte de leur espace, à leur rang : ils ne prennent
// pas le temps d'une tâche plus pressée.
export function remplir(candidats: CandidatCockpit[], minutes: number) {
  const cartes: LigneCockpit[] = [];
  const groupes = new Map<string, Mails>();
  let autres: CandidatCockpit[] = [];
  let reste = Math.max(0, minutes);
  for (const c of candidats) {
    // Claude écrira ce mail : il ne prend pas de temps aujourd'hui.
    if (c.mail === 'attendue') {
      autres.push(c);
      continue;
    }
    const groupe = c.mail ? groupes.get(cleDe(c)) : undefined;
    if (groupe && connait(groupe, c)) {
      joindre(groupe, c);
      continue;
    }
    if (c.minutes > reste || (!groupe && cartes.length === CARTES_MAX)) {
      autres.push(c);
      continue;
    }
    reste -= c.minutes;
    if (!c.mail) {
      cartes.push(c);
      continue;
    }
    const r = groupe ?? nouveaux(c, false);
    if (!groupe) {
      groupes.set(cleDe(c), r);
      cartes.push(r);
    }
    joindre(r, c);
    // Une tâche plus longue pour la même personne a pu être écartée avant : elle suit.
    const memes = autres.filter(
      (x) => x.mail && cleDe(x) === cleDe(c) && personneDe(x) === personneDe(c),
    );
    for (const x of memes) joindre(r, x);
    autres = autres.filter((x) => !memes.includes(x));
  }
  const urgentes = autres.filter((c) => c.urgence !== null);
  const plusTard: LigneCockpit[] = [...urgentes];
  const suites = new Map<string, Mails>();
  for (const c of autres) {
    if (c.urgence !== null) continue;
    if (!c.mail) {
      plusTard.push(c);
      continue;
    }
    let r = suites.get(cleDe(c));
    if (!r) {
      r = nouveaux(c, groupes.has(cleDe(c)));
      suites.set(cleDe(c), r);
      plusTard.push(r);
    }
    joindre(r, c);
  }
  return {
    cartes: alleger(cartes),
    urgentes,
    plusTard: alleger(plusTard),
    minutes: cartes.reduce((n, c) => n + c.minutes, 0),
  };
}
