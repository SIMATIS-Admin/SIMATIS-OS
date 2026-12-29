// Proposition de semaine du cockpit : quelles actions des plans Marc mène la semaine suivante, et
// quel jour. Fonctions pures (ni base, ni réseau) : le résultat doit se recalculer à l'identique.
import { zoned } from '../connecteurs/google/creneaux.js';
import { decaler } from '../pilotage/realisees.js';

const FUSEAU = 'Europe/Paris';
const MINUTE = 60_000;
// Une tâche sans durée connue : même durée d'usage que dans le cockpit, à ajuster à la validation.
export const DUREE_TACHE_DEFAUT = 30;
// Le contrôle d'une équipe client est court : une lecture du plan, une mission à confier. Ces
// durées restent sous 30 min pour que le programme les range dans les blocs d'actions.
export const DUREE_POINT_PILOTAGE = 20;
export const DUREE_MISSION = 15;
// Part du temps libre d'un jour que les tâches des plans peuvent prendre : le reste va à la
// prospection, aux relances et à l'imprévu. Une valeur de départ, à régler avec l'expérience.
const PART_PLANS = 0.6;

export type ActionAPlanifier = {
  actionId: string;
  // Instance du mandat qui porte le plan, et son nom lisible.
  mandat: string;
  mandatNom: string;
  ref: string;
  titre: string;
  chantier: string;
  // Rang de la priorité du chantier (1 = la plus haute), null si le chantier n'en a pas.
  priorite: number | null;
  fin: string | null;
  // Fin passée sans que l'action soit faite.
  retard: boolean;
  minutes: number;
};

// Ce que Marc pilote chez un mandat sans le mener : des actions tenues par l'équipe du client, et
// les indicateurs du plan qui reculent. Il en sort un point de pilotage et, par indicateur, une
// mission à confier.
// Le début du titre reconnaît un point d'une semaine à l'autre : le compte des actions, lui, varie.
export const TITRE_POINT = 'Point de pilotage';

export type PilotageAPlanifier = {
  mandat: string;
  mandatNom: string;
  actions: { ref: string; titre: string; retard: boolean }[];
  indicateurs: { id: string; libelle: string }[];
};

export type JourPlanifiable = {
  jour: string;
  // Slug de l'espace du jour : un mandat (présence dans l'agenda) ou Mon activité.
  espace: string;
  espaceNom: string;
  capaciteMinutes: number;
};

export type TacheProposee = {
  // Une action donne une tâche : l'identifiant de l'action sert d'identifiant à la tâche proposée.
  // Une tâche de pilotage ou de mission n'a pas d'action : cocher n'en fait avancer aucune.
  id: string;
  actionId: string | null;
  genre?: 'pilotage' | 'mission';
  // Mission : l'indicateur du plan dont le recul a produit la tâche (le lien suit la tâche créée).
  indicateurId?: string;
  mandat: string;
  mandatNom: string;
  ref: string;
  titre: string;
  minutes: number;
  // null : la semaine ne la contient pas (surcharge), elle reste à décider.
  jour: string | null;
  retard: boolean;
  // Fin prévue de l'action dans le plan : sert au message de report au client.
  fin: string | null;
  // Renseigné à la validation : la tâche créée dans l'OS.
  tacheId?: string;
};

export type PropositionSemaine = {
  lundi: string;
  jours: (JourPlanifiable & { prevuMinutes: number })[];
  taches: TacheProposee[];
  // Tâches ordinaires mises de côté depuis cette semaine : elles n'ont plus de date.
  deCote?: { slug: string; id: string }[];
  genereAt: string;
};

// Le lundi de la semaine qui suit `jour` (toujours dans le futur, même un lundi).
export function lundiProchain(jour: string): string {
  const w = new Date(`${jour}T12:00:00Z`).getUTCDay(); // 0 = dimanche
  return decaler(jour, (8 - w) % 7 || 7);
}

// Le lundi de la semaine où tombe `jour`, dimanche compris.
export const lundiDe = (jour: string) => decaler(lundiProchain(jour), -7);

export const joursOuvres = (lundi: string): string[] =>
  [0, 1, 2, 3, 4].map((n) => decaler(lundi, n));

// « Priorité 2 », « P1 — urgent » : le premier nombre du texte ; un texte sans nombre n'a pas de rang.
export function prioriteDe(texte: string | null | undefined): number | null {
  const n = /\d+/.exec(texte ?? '')?.[0];
  return n === undefined ? null : Number(n);
}

// Minutes de travail libres ce jour : les heures de travail, à partir de maintenant le jour même,
// moins les rendez-vous (chevauchements comptés une fois, ce qui dépasse les heures ignoré).
export function libreDuJour(
  jour: string,
  heures: { debut: string; fin: string },
  rendezVous: { debut: Date; fin: Date }[],
  maintenant: Date,
): number {
  const debut = Math.max(zoned(jour, heures.debut, FUSEAU).getTime(), maintenant.getTime());
  const fin = zoned(jour, heures.fin, FUSEAU).getTime();
  const bornes = rendezVous
    .map((r) => ({ d: Math.max(r.debut.getTime(), debut), f: Math.min(r.fin.getTime(), fin) }))
    .filter((r) => r.f > r.d)
    .sort((x, y) => x.d - y.d);
  let occupe = 0;
  let courant: { d: number; f: number } | null = null;
  for (const r of bornes) {
    if (courant && r.d <= courant.f) courant.f = Math.max(courant.f, r.f);
    else {
      if (courant) occupe += courant.f - courant.d;
      courant = { ...r };
    }
  }
  if (courant) occupe += courant.f - courant.d;
  return Math.floor(Math.max(0, (fin - debut - occupe) / MINUTE));
}

// Ce que les actions des plans peuvent encore prendre : leur part du temps libre, moins ce que le
// jour porte déjà.
export const placePourLesPlans = (libre: number, dejaPris: number) =>
  Math.max(0, Math.floor(libre * PART_PLANS) - dejaPris);

// Retards d'abord, puis la priorité du chantier (sans priorité en dernier), puis l'échéance la plus
// proche (sans échéance en dernier). Le tri est stable : à égalité, l'ordre d'arrivée est gardé.
function trier(actions: ActionAPlanifier[]): ActionAPlanifier[] {
  const dernier = Number.MAX_SAFE_INTEGER;
  return [...actions].sort((x, y) => {
    if (x.retard !== y.retard) return x.retard ? -1 : 1;
    const px = x.priorite ?? dernier;
    const py = y.priorite ?? dernier;
    if (px !== py) return px - py;
    if (x.fin !== y.fin) {
      if (x.fin === null) return 1;
      if (y.fin === null) return -1;
      return x.fin < y.fin ? -1 : 1;
    }
    return 0;
  });
}

export function proposerSemaine(e: {
  lundi: string;
  // Slug de Mon activité : ses jours accueillent le travail à distance des tâches des mandats.
  monActivite: string;
  jours: JourPlanifiable[];
  actions: ActionAPlanifier[];
  pilotages?: PilotageAPlanifier[];
  maintenant: Date;
}): PropositionSemaine {
  const reste = new Map(e.jours.map((j) => [j.jour, j.capaciteMinutes]));
  const prevu = new Map(e.jours.map((j) => [j.jour, 0]));
  const taches: TacheProposee[] = [];
  const premierJour = (minutes: number, espace: string) =>
    e.jours.find((j) => j.espace === espace && (reste.get(j.jour) ?? 0) >= minutes)?.jour ?? null;

  const placer = (mandat: string, minutes: number) => {
    const jour = premierJour(minutes, mandat) ?? premierJour(minutes, e.monActivite);
    if (jour) {
      reste.set(jour, (reste.get(jour) ?? 0) - minutes);
      prevu.set(jour, (prevu.get(jour) ?? 0) + minutes);
    }
    return jour;
  };
  // Le contrôle passe avant le travail : il est court, et c'est lui qui dit si l'équipe client a
  // besoin d'une mission. Un jour chez le mandat d'abord, sinon un jour de Mon activité.
  for (const p of e.pilotages ?? []) {
    const enRetard = p.actions.filter((a) => a.retard).length;
    if (p.actions.length > 0)
      taches.push({
        id: `pilotage:${p.mandat}`,
        actionId: null,
        genre: 'pilotage',
        mandat: p.mandat,
        mandatNom: p.mandatNom,
        ref: 'Pilotage',
        titre: `${TITRE_POINT} : ${p.actions.length} ${p.actions.length > 1 ? 'actions tenues' : 'action tenue'} par l'équipe${enRetard > 0 ? ` (dont ${enRetard} en retard)` : ''}`,
        minutes: DUREE_POINT_PILOTAGE,
        jour: placer(p.mandat, DUREE_POINT_PILOTAGE),
        retard: enRetard > 0,
        fin: null,
      });
    for (const i of p.indicateurs)
      taches.push({
        id: `mission:${p.mandat}:${i.id}`,
        actionId: null,
        genre: 'mission',
        indicateurId: i.id,
        mandat: p.mandat,
        mandatNom: p.mandatNom,
        ref: 'Mission',
        titre: `Confier une mission : « ${i.libelle} » recule`,
        minutes: DUREE_MISSION,
        jour: placer(p.mandat, DUREE_MISSION),
        retard: false,
        fin: null,
      });
  }

  for (const a of trier(e.actions)) {
    // D'abord un jour chez ce mandat ; sinon un jour de Mon activité (travail à distance). Jamais
    // un jour chez un autre mandat : la journée appartient à ce client.
    const jour = premierJour(a.minutes, a.mandat) ?? premierJour(a.minutes, e.monActivite);
    if (jour) {
      reste.set(jour, (reste.get(jour) ?? 0) - a.minutes);
      prevu.set(jour, (prevu.get(jour) ?? 0) + a.minutes);
    }
    taches.push({
      id: a.actionId,
      actionId: a.actionId,
      mandat: a.mandat,
      mandatNom: a.mandatNom,
      ref: a.ref,
      titre: a.titre,
      minutes: a.minutes,
      jour,
      retard: a.retard,
      fin: a.fin,
    });
  }
  return {
    lundi: e.lundi,
    jours: e.jours.map((j) => ({ ...j, prevuMinutes: prevu.get(j.jour) ?? 0 })),
    taches,
    genereAt: e.maintenant.toISOString(),
  };
}

// Le jour de chaque tâche ordinaire. Elle reste à sa date si elle y tient ; sinon elle glisse au
// jour suivant qui a de la place, à défaut au plus proche avant. Une heure fixée ne bouge
// pas. Rien n'est perdu : faute de place partout, la tâche garde sa date et son jour déborde.
export function placerTaches({
  jours,
  taches,
}: {
  // `ouvert` : ni un congé, ni un jour passé.
  jours: { jour: string; ouvert: boolean; libre: number }[];
  taches: { id: string; jour: string; echeance: Date; minutes: number; fixe: boolean }[];
}): Map<string, string> {
  const ouverts = jours.filter((j) => j.ouvert);
  const reste = new Map(ouverts.map((j) => [j.jour, j.libre]));
  const places = new Map<string, string>();
  const ordre = [...taches].sort(
    (a, b) =>
      Number(b.fixe) - Number(a.fixe) ||
      a.echeance.getTime() - b.echeance.getTime() ||
      (a.id < b.id ? -1 : 1),
  );
  for (const { id, jour, minutes, fixe } of ordre) {
    const apres = ouverts.filter((j) => j.jour >= jour);
    const avant = ouverts.filter((j) => j.jour < jour).reverse();
    const cible = fixe
      ? jour
      : ([...apres, ...avant].find((j) => (reste.get(j.jour) ?? 0) >= minutes)?.jour ??
        apres[0]?.jour ??
        avant[0]?.jour ??
        jour);
    places.set(id, cible);
    reste.set(cible, (reste.get(cible) ?? 0) - minutes);
  }
  return places;
}
