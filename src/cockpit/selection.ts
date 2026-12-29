// Ce que le pilote peut faire maintenant : les tâches, sujets et séances du jour, triés. L'écran y
// prend ce qui tient dans le temps dont il dispose. Fonctions pures : le tri doit rester
// déterministe pour que deux lectures du même instant proposent les mêmes cartes.
import { jourDe } from '../pilotage/realisees.js';
import type { Theme } from './agenda.js';
import { classerTache, SEANCES, type CleSeance, type TacheOuverte } from './programme.js';

const FUSEAU = 'Europe/Paris';
export const DUREE_SUJET = 5;
// Relire un mail déjà rédigé, au lieu de l'écrire.
export const DUREE_RELECTURE = 2;

export type TacheCandidate = TacheOuverte & {
  slug: string;
  creeeLe: Date;
  avecHeure: boolean;
  // La date a été choisie dans l'OS : rendue telle quelle si un report est annulé.
  echeanceChoisie: boolean;
  contactId: string | null;
  opportuniteId: string | null;
  entrepriseId: string | null;
  // Le contact de la tâche, sinon celui de son affaire.
  personneId: string | null;
  // Campagne dont la relecture attend le mail de cette tâche.
  campagneId: string | null;
  // Dernier devis en brouillon de son affaire.
  devisId: string | null;
  // La routine a préparé cette relance, ou la préparera.
  relance: 'prete' | 'attendue' | null;
  notes: string | null;
};
export type SujetCandidat = { id: string; titre: string; slug: string; echeance: Date | null };
export type SeanceCandidate = {
  cle: CleSeance;
  slug: string;
  objectif: number;
  minutes: number;
  prioritaire?: boolean;
};

export type Candidat = {
  id: string;
  genre: 'tache' | 'sujet' | 'seance';
  // `id` de la source : uuid d'une tâche ou d'un sujet, clé d'une séance.
  sourceId: string;
  espace: string;
  titre: string;
  minutes: number;
  // Durée d'usage, faute de durée saisie.
  estimee: boolean;
  // Ce qui fait passer la carte devant : une heure fixée aujourd'hui, ou un retard.
  urgence: 'heure' | 'retard' | null;
  echeance: string | null;
  echeanceChoisie?: boolean;
  objectif?: number;
  ecran?: string;
  fiche?: string;
  mission?: boolean;
  // Appel à une personne connue : l'écran ouvre sa fiche d'appel.
  appel?: true;
  // Mail à regrouper avec ceux du même espace : une heure fixée ou une mission garde sa carte. Sans
  // personne liée, ce n'est pas une relance : l'OS ne saurait ni à qui ni quoi écrire.
  // « campagne » : le mail est déjà rédigé, il attend sa relecture dans la campagne.
  // « prete », « attendue » : la routine de relance l'a préparé, ou le préparera.
  mail?: 'relance' | 'prete' | 'attendue' | 'autre' | 'campagne';
  campagne?: string;
  // Mail à heure fixée : il garde sa ligne, et s'écrit sur place.
  ecrire?: true;
  // À qui l'on écrit : deux tâches pour la même personne ne font qu'un mail.
  personne?: string;
  // Ce que la tâche dit de faire, faute de personne (adresse, brouillon déjà prêt). HTML possible.
  note?: string;
};

export type EntreesSelection = {
  jour: string;
  espaceDuJour: string;
  slugMonActivite: string;
  // Thème du créneau réservé en cours.
  theme: Theme | null;
  taches: TacheCandidate[];
  sujets: SujetCandidat[];
  seances: SeanceCandidate[];
};

export const ficheDe = (t: TacheCandidate): string | undefined => {
  const [kind, id] = t.contactId
    ? ['contact', t.contactId]
    : t.opportuniteId
      ? ['affaire', t.opportuniteId]
      : ['entreprise', t.entrepriseId];
  return id ? `#/${t.slug}/fiche/${kind}/${id}` : undefined;
};

const NOTE_MAX = 10_000;
const mailDe = (t: TacheCandidate): Pick<Candidat, 'mail' | 'personne'> => {
  if (t.campagneId) return { mail: 'campagne' };
  return t.personneId
    ? { mail: t.relance ?? 'relance', personne: t.personneId }
    : { mail: 'autre' };
};

const ecranDe = (t: TacheCandidate): Pick<Candidat, 'campagne' | 'ecran'> => {
  if (t.campagneId)
    return { campagne: t.campagneId, ecran: `#/${t.slug}/prospection/ouvrir/${t.campagneId}` };
  return t.devisId && /devis|proposition/i.test(t.titre)
    ? { ecran: `#/${t.slug}/devis/ouvrir/${t.devisId}` }
    : {};
};

// Les rangs de la spec, du plus pressé au moins pressé. Un mail en retard n'est pas une urgence :
// sinon les anciennes relances prendraient toutes les places chaque jour.
const RANG = {
  heure: 1,
  planifiee: 2,
  retard: 3,
  theme: 4,
  prospection: 5,
  mandatDuJour: 6,
  reste: 7,
} as const;

export function trierCandidats(e: EntreesSelection): Candidat[] {
  const lignes: { candidat: Candidat; rang: number; echeance: number }[] = [];
  // Un jour de Mon activité, ses tâches n'ont pas de priorité sur celles des mandats.
  const rangEspace = (slug: string) =>
    slug === e.espaceDuJour && slug !== e.slugMonActivite ? RANG.mandatDuJour : RANG.reste;
  const commerce = e.theme === 'commerce';

  for (const t of e.taches) {
    // L'agenda porte déjà les réunions et les déjeuners.
    if (t.type === 'reunion' || t.type === 'dejeuner') continue;
    const jourEcheance = t.echeance ? jourDe(t.echeance, FUSEAU) : null;
    const urgence =
      t.avecHeure && jourEcheance === e.jour
        ? 'heure'
        : t.type !== 'email' && jourEcheance !== null && jourEcheance < e.jour
          ? 'retard'
          : null;
    const fiche = ficheDe(t);
    lignes.push({
      candidat: {
        id: `tache:${t.id}`,
        genre: 'tache',
        sourceId: t.id,
        espace: t.slug,
        titre: t.titre,
        minutes:
          t.dureeMinutes === null && (t.campagneId || t.relance === 'prete')
            ? DUREE_RELECTURE
            : classerTache(t).minutes,
        estimee: t.dureeMinutes === null,
        urgence,
        echeance: t.echeance?.toISOString() ?? null,
        echeanceChoisie: t.echeanceChoisie,
        ...(fiche ? { fiche } : {}),
        ...(t.mission ? { mission: true } : {}),
        ...ecranDe(t),
        ...(t.type === 'appel' && t.personneId && !t.mission
          ? { appel: true as const, personne: t.personneId }
          : {}),
        ...(t.type === 'email' && urgence !== 'heure' && !t.mission ? mailDe(t) : {}),
        ...(t.type === 'email' && urgence === 'heure' && t.personneId && !t.mission && !t.campagneId
          ? { ecrire: true as const, personne: t.personneId }
          : {}),
        ...(t.type === 'email' && !t.personneId && !t.campagneId && t.notes
          ? { note: t.notes.slice(0, NOTE_MAX) }
          : {}),
      },
      rang:
        urgence === 'heure'
          ? RANG.heure
          : t.planifiee
            ? RANG.planifiee
            : urgence === 'retard'
              ? RANG.retard
              : commerce && (t.type === 'email' || t.type === 'appel')
                ? RANG.theme
                : rangEspace(t.slug),
      echeance: t.echeance?.getTime() ?? Infinity,
    });
  }
  for (const s of e.sujets) {
    lignes.push({
      candidat: {
        id: `sujet:${s.id}`,
        genre: 'sujet',
        sourceId: s.id,
        espace: s.slug,
        titre: s.titre,
        minutes: DUREE_SUJET,
        estimee: true,
        urgence: null,
        echeance: s.echeance?.toISOString() ?? null,
      },
      rang: rangEspace(s.slug),
      echeance: s.echeance?.getTime() ?? Infinity,
    });
  }
  for (const s of e.seances) {
    const { titre, ecran } = SEANCES[s.cle];
    lignes.push({
      candidat: {
        id: `seance:${s.slug}:${s.cle}`,
        genre: 'seance',
        sourceId: s.cle,
        espace: s.slug,
        titre,
        minutes: s.minutes,
        estimee: true,
        urgence: null,
        echeance: null,
        objectif: s.objectif,
        ecran: `#/${s.slug}/${ecran}`,
      },
      rang:
        commerce && s.cle !== 'marketing'
          ? RANG.theme
          : s.prioritaire
            ? RANG.prospection
            : RANG.reste,
      echeance: Infinity,
    });
  }
  // Une relance prête ne demande qu'une relecture : à rang égal, elle passe devant.
  const apres = (c: Candidat) => (c.mail === 'prete' ? 0 : 1);
  // Tri stable ; deux échéances absentes donnent NaN, donc l'ordre d'arrivée.
  return lignes
    .sort(
      (x, y) =>
        x.rang - y.rang || apres(x.candidat) - apres(y.candidat) || x.echeance - y.echeance || 0,
    )
    .map((l) => l.candidat);
}
