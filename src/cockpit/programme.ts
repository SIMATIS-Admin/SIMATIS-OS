// Programme du jour du cockpit : placement des rendez-vous, blocs d'actions, tâches et séances
// dans les heures de travail. Fonctions pures (ni base, ni réseau, ni horloge hors `maintenant`) :
// le placement doit rester déterministe pour que deux calculs du même jour se comparent.
import type { Evenement } from '../connecteurs/google/google.js';
import { zoned } from '../connecteurs/google/creneaux.js';
import { decaler, jourDe } from '../pilotage/realisees.js';
import type { ObjectifActivite, Rythme } from './objectif.js';
import { lireNomPresence } from './presence.js';

export type CleSeance = 'mails' | 'salesnav' | 'marketing';

// Les colonnes de `taches` ; `reunion` et `dejeuner` sont ignorées, l'agenda les porte déjà.
export type TacheOuverte = {
  id: string;
  titre: string;
  type: 'appel' | 'email' | 'tache' | 'reunion' | 'echeance' | 'dejeuner';
  echeance: Date | null;
  dureeMinutes: number | null;
  // Tâche créée par la validation de la semaine (liée à une action d'un plan) : Marc l'a choisie
  // pour ce jour, elle passe avant le reste.
  planifiee?: boolean;
  // Tâche « Confier une mission » (lot 3b) : l'écran y met le bouton qui l'envoie au client.
  mission?: boolean;
};

// Les consommateurs distinguent les éléments par `genre`, jamais par `source.type` : un bloc
// d'actions porte `source.type: 'seance'` avec un id `bloc-N`. Ne pas additionner les `minutes`
// des éléments `genre === 'action'` : leur temps est déjà compté dans celui de leur bloc.
export type Element = {
  id: string;
  espace: string;
  genre: 'rdv' | 'tache' | 'action' | 'bloc' | 'seance';
  titre: string;
  debut: string | null;
  minutes: number;
  source: { type: 'tache' | 'sujet' | 'evenement' | 'seance'; id: string; slug: string };
  retard: boolean;
  objectif?: number;
  // `#/<slug>/prospection`, `#/<slug>/radar` ou `#/<slug>/publications`.
  ecran?: string;
  // Tâche de mission à confier au client : le bouton « Confier la mission » s'y affiche.
  mission?: boolean;
};

// Même règle pour les listes du programme : temps prévu = somme hors `genre === 'action'`.
export type Programme = {
  jour: string;
  espaceDuJour: string;
  elements: Element[];
  aPlacer: Element[];
  debordement: Element[];
  genereAt: string;
};

export type EntreesProgramme = {
  jour: string;
  maintenant: Date;
  heures: { debut: string; fin: string };
  espaceDuJour: string;
  slugMonActivite: string;
  evenements: Evenement[];
  taches: (TacheOuverte & { slug: string })[];
  sujets: { id: string; titre: string; slug: string }[];
  // `prioritaire` : le rythme de prospection est en retard, la séance passe avant les tâches.
  seances: {
    cle: CleSeance;
    slug: string;
    objectif: number;
    minutes: number;
    prioritaire?: boolean;
  }[];
};

const FUSEAU = 'Europe/Paris';
const MINUTE = 60_000;
const BLOC_MINUTES = 20;
const HEURE_SECOND_BLOC = '13:30';
const HEURE_SEANCES = '14:00';
// Sous ce seuil, une tâche CRM se traite d'un geste : c'est une action, rangée dans un bloc.
const SEUIL_TACHE_MINUTES = 30;
const DUREE_TACHE_DEFAUT = 30;
const DUREE_APPEL_DEFAUT = 10;
const DUREE_MAIL_DEFAUT = 5;
const DUREE_SUJET = 5;

export const SEANCES: Record<CleSeance, { titre: string; ecran: string }> = {
  mails: { titre: 'Mails de prospection', ecran: 'prospection' },
  salesnav: { titre: 'Sales Navigator', ecran: 'radar' },
  marketing: { titre: 'Marketing à arbitrer', ecran: 'publications' },
};

type Intervalle = { debut: number; fin: number };

// Premier instant ≥ `depuis` où `minutes` tiennent avant `fin` sans toucher un créneau occupé.
// Un créneau qui finit pile au début candidat ne gêne pas : pas de trou ni de chevauchement.
function premierCreneau(
  occupe: Intervalle[],
  depuis: number,
  minutes: number,
  fin: number,
): number | null {
  const duree = minutes * MINUTE;
  let t = depuis;
  for (const o of [...occupe].sort((x, y) => x.debut - y.debut)) {
    if (o.fin <= t) continue;
    if (o.debut >= t + duree) break;
    t = o.fin;
  }
  return t + duree <= fin ? t : null;
}

type Candidat = {
  element: Element;
  echeance: number | null;
  duJour: boolean;
  planifiee?: boolean;
};

// Les tâches validées à la semaine d'abord, puis les retards, puis l'espace du jour (on est chez ce mandat), puis l'échéance la plus proche
// (sans échéance en dernier). Le tri est stable : à égalité, l'ordre d'arrivée est gardé.
function trier(candidats: Candidat[]): Candidat[] {
  return [...candidats].sort((x, y) => {
    if (!!x.planifiee !== !!y.planifiee) return x.planifiee ? -1 : 1;
    if (x.element.retard !== y.element.retard) return x.element.retard ? -1 : 1;
    if (x.duJour !== y.duJour) return x.duJour ? -1 : 1;
    if (x.echeance !== y.echeance) {
      if (x.echeance === null) return 1;
      if (y.echeance === null) return -1;
      return x.echeance - y.echeance;
    }
    return 0;
  });
}

// Une tâche est une action (courte, regroupée en bloc) ou un vrai travail à placer ; sa durée
// est celle du CRM, à défaut celle d'usage. La répartition du temps compte pareil.
export function classerTache(t: Pick<TacheOuverte, 'type' | 'dureeMinutes'>): {
  action: boolean;
  minutes: number;
} {
  const action =
    t.type === 'appel' ||
    t.type === 'email' ||
    (t.dureeMinutes !== null && t.dureeMinutes < SEUIL_TACHE_MINUTES);
  const usage =
    t.type === 'email'
      ? DUREE_MAIL_DEFAUT
      : t.type === 'appel'
        ? DUREE_APPEL_DEFAUT
        : DUREE_TACHE_DEFAUT;
  return { action, minutes: t.dureeMinutes ?? usage };
}

export function construireProgramme(e: EntreesProgramme): Programme {
  const debutTravail = zoned(e.jour, e.heures.debut, FUSEAU).getTime();
  const finTravail = zoned(e.jour, e.heures.fin, FUSEAU).getTime();
  // Arrondi à la minute suivante : « Réorganiser » repart de maintenant, sur une heure lisible.
  const maintenant = Math.ceil(e.maintenant.getTime() / MINUTE) * MINUTE;
  const depart = Math.max(debutTravail, maintenant);
  // Bornes du jour en minuits de Paris : la journée dure 23 ou 25 h à un changement d'heure.
  const debutJour = zoned(e.jour, '00:00', FUSEAU).getTime();
  const finJour = zoned(decaler(e.jour, 1), '00:00', FUSEAU).getTime();

  const elements: Element[] = [];
  const debordement: Element[] = [];
  const occupe: Intervalle[] = [];
  const iso = (t: number) => new Date(t).toISOString();

  // Rendez-vous : fixes, même déjà passés (ils restent dans la journée). Une invitation « P - »
  // marque une présence chez un mandat et un événement d'une journée (congé, salon) n'a pas
  // d'heure : ni l'un ni l'autre n'occupe de créneau.
  for (const ev of e.evenements) {
    if (ev.journee || lireNomPresence(ev.titre) !== null) continue;
    const d = ev.debut.getTime();
    const f = ev.fin.getTime();
    if (f <= debutJour || d >= finJour) continue;
    occupe.push({ debut: d, fin: f });
    elements.push({
      id: `evenement:${ev.id}`,
      espace: e.espaceDuJour,
      genre: 'rdv',
      titre: ev.titre,
      debut: iso(d),
      minutes: Math.round((f - d) / MINUTE),
      source: { type: 'evenement', id: ev.id, slug: e.espaceDuJour },
      retard: false,
    });
  }

  // Seul le mandat du jour passe devant : un jour de Mon activité, ses tâches n'ont pas de
  // priorité sur celles des mandats.
  const chezMandat = e.espaceDuJour !== e.slugMonActivite;
  const actions: Candidat[] = [];
  const taches: Candidat[] = [];
  for (const t of e.taches) {
    if (t.type === 'reunion' || t.type === 'dejeuner') continue;
    const { action, minutes } = classerTache(t);
    const candidat: Candidat = {
      element: {
        id: `tache:${t.id}`,
        espace: t.slug,
        genre: action ? 'action' : 'tache',
        titre: t.titre,
        debut: null,
        minutes,
        source: { type: 'tache', id: t.id, slug: t.slug },
        retard: t.echeance !== null && jourDe(t.echeance, FUSEAU) < e.jour,
        ...(t.mission ? { mission: true } : {}),
      },
      echeance: t.echeance?.getTime() ?? null,
      duJour: chezMandat && t.slug === e.espaceDuJour,
      ...(t.planifiee ? { planifiee: true } : {}),
    };
    (action ? actions : taches).push(candidat);
  }
  for (const s of e.sujets) {
    actions.push({
      element: {
        id: `sujet:${s.id}`,
        espace: s.slug,
        genre: 'action',
        titre: s.titre,
        debut: null,
        minutes: DUREE_SUJET,
        source: { type: 'sujet', id: s.id, slug: s.slug },
        retard: false,
      },
      echeance: null,
      duJour: chezMandat && s.slug === e.espaceDuJour,
    });
  }

  // Blocs d'actions : on remplit dans l'ordre de priorité jusqu'à 20 min, sans sauter une action
  // pour en caser une plus courte. Une action plus longue que le bloc l'allonge plutôt que de
  // ne jamais trouver de place.
  const restantes = trier(actions).map((c) => c.element);
  const placerBloc = (n: number, depuis: number) => {
    if (restantes.length === 0) return;
    const lot: Element[] = [];
    let total = 0;
    for (const a of restantes) {
      if (lot.length > 0 && total + a.minutes > BLOC_MINUTES) break;
      lot.push(a);
      total += a.minutes;
    }
    const minutes = Math.max(BLOC_MINUTES, total);
    const t = premierCreneau(occupe, depuis, minutes, finTravail);
    if (t === null) return;
    restantes.splice(0, lot.length);
    occupe.push({ debut: t, fin: t + minutes * MINUTE });
    elements.push({
      id: `bloc:${n}`,
      espace: e.espaceDuJour,
      genre: 'bloc',
      titre: "Bloc d'actions",
      debut: iso(t),
      minutes,
      // Le type de source n'a pas de valeur « bloc » : le bloc est traité comme une séance de
      // l'espace du jour, sans écran.
      source: { type: 'seance', id: `bloc-${n}`, slug: e.espaceDuJour },
      retard: false,
    });
    for (const a of lot) elements.push({ ...a, debut: iso(t) });
  };
  placerBloc(1, depart);
  // Le second bloc est ancré à 13:30 comme le premier l'est au début de journée : il est réservé
  // avant les tâches, qui sinon occuperaient l'heure à chaque journée chargée.
  placerBloc(2, Math.max(depart, zoned(e.jour, HEURE_SECOND_BLOC, FUSEAU).getTime()));
  debordement.push(...restantes);

  const apresMidi = Math.max(depart, zoned(e.jour, HEURE_SEANCES, FUSEAU).getTime());
  const placerSeance = (s: EntreesProgramme['seances'][number]) => {
    const { titre, ecran } = SEANCES[s.cle];
    const element: Element = {
      id: `seance:${s.slug}:${s.cle}`,
      espace: s.slug,
      genre: 'seance',
      titre,
      debut: null,
      minutes: s.minutes,
      source: { type: 'seance', id: s.cle, slug: s.slug },
      retard: false,
      objectif: s.objectif,
      ecran: `#/${s.slug}/${ecran}`,
    };
    const t =
      premierCreneau(occupe, apresMidi, s.minutes, finTravail) ??
      premierCreneau(occupe, depart, s.minutes, finTravail);
    if (t === null) {
      debordement.push(element);
      return;
    }
    occupe.push({ debut: t, fin: t + s.minutes * MINUTE });
    elements.push({ ...element, debut: iso(t) });
  };

  // En retard sur son rythme, la prospection prend plus de place, même chez un mandat (spec) :
  // ses séances sont réservées avant les tâches, comme le second bloc.
  for (const s of e.seances) if (s.prioritaire) placerSeance(s);

  for (const { element } of trier(taches)) {
    const t = premierCreneau(occupe, depart, element.minutes, finTravail);
    if (t === null) {
      debordement.push(element);
      continue;
    }
    occupe.push({ debut: t, fin: t + element.minutes * MINUTE });
    elements.push({ ...element, debut: iso(t) });
  }

  for (const s of e.seances) if (!s.prioritaire) placerSeance(s);

  // Ordre d'affichage : par heure ; à heure égale, le bloc avant ses actions.
  const rang: Record<Element['genre'], number> = {
    rdv: 0,
    bloc: 1,
    action: 2,
    tache: 3,
    seance: 4,
  };
  const ordonnes = elements
    .map((el, i) => ({ el, i }))
    .sort(
      (x, y) =>
        (x.el.debut ?? '').localeCompare(y.el.debut ?? '') ||
        rang[x.el.genre] - rang[y.el.genre] ||
        x.i - y.i,
    )
    .map((x) => x.el);

  return {
    jour: e.jour,
    espaceDuJour: e.espaceDuJour,
    elements: ordonnes,
    aPlacer: [],
    debordement,
    genereAt: e.maintenant.toISOString(),
  };
}

// Minutes d'une séance de Mon activité : un jour chez un mandat, elle est réduite de moitié
// (au moins 15 min pour rester utile), sauf si le rythme de la semaine est en retard.
function dureeSeance(unites: number, minutesParUnite: number, reduite: boolean): number {
  const pleine = Math.ceil(unites * minutesParUnite);
  return reduite ? Math.max(15, Math.ceil(pleine / 2)) : pleine;
}

const positif = (n: number) => (Number.isFinite(n) && n > 0 ? n : 0);

export function seancesDuJour(
  rythme: Rythme | null,
  opts: {
    joursOuvres: number;
    partMails: number;
    quotaSalesnav: number;
    publicationsAArbitrer: number;
    tempsUnitaire: ObjectifActivite['tempsUnitaire'];
    jourChezMandat: boolean;
    enRetard: boolean;
    slug: string;
  },
): EntreesProgramme['seances'] {
  const reduite = opts.jourChezMandat && !opts.enRetard;
  const seances: EntreesProgramme['seances'] = [];
  const priorite = opts.enRetard ? { prioritaire: true } : {};

  if (rythme) {
    // Marge de 1e-9 : 20 / 5 ne doit pas devenir 5 par un reste de virgule flottante.
    const parJour = Math.ceil(
      positif(rythme.parSemaine.contact) / Math.max(1, opts.joursOuvres) - 1e-9,
    );
    const part = Math.min(1, positif(opts.partMails));
    const mails = Math.round(parJour * part);
    const demandes = Math.min(parJour - mails, Math.floor(positif(opts.quotaSalesnav)));
    if (mails > 0) {
      seances.push({
        cle: 'mails',
        slug: opts.slug,
        objectif: mails,
        minutes: dureeSeance(mails, opts.tempsUnitaire.mail, reduite),
        ...priorite,
      });
    }
    if (demandes > 0) {
      seances.push({
        cle: 'salesnav',
        slug: opts.slug,
        objectif: demandes,
        minutes: dureeSeance(demandes, opts.tempsUnitaire.demande, reduite),
        ...priorite,
      });
    }
  }

  const publications = Math.floor(positif(opts.publicationsAArbitrer));
  if (publications > 0) {
    seances.push({
      cle: 'marketing',
      slug: opts.slug,
      objectif: publications,
      minutes: dureeSeance(publications, opts.tempsUnitaire.publication, reduite),
      ...priorite,
    });
  }
  return seances;
}
