import type { FicheEvenement, Repetition, SaisieEvenement } from '../../agenda.js';
import type { AgendaOs } from '../../api.js';
import { plusJours } from '../taches/commun.js';
import { jourParis } from '../taches/creneaux.js';
import { instantDe, minutesDe } from './temps.js';

// Ce que le formulaire tient, à l'horloge de Paris.
export type Saisie = {
  genre: 'rdv' | 'creneau';
  agendaId: string | null;
  titre: string;
  invites: { adresse: string; nom: string | null }[];
  jour: string;
  de: number;
  duree: number;
  journee: boolean;
  // Dernier jour, compris, d'un événement en journées entières.
  jourFin: string;
  repetition: Repetition | null;
  lieu: string;
  lienVisio: string;
  description: string;
  rappelMin: number | null;
};
export const RAPPEL = 30;

const BALISE = /<\/?[a-z][^>]*>/i;
// Google rend la description en HTML ; elle s'affiche et se retouche en texte simple.
export function texteDe(description: string | null): string {
  if (!description || !BALISE.test(description)) return description ?? '';
  const lignes = description.replace(/<br\s*\/?>|<\/(p|div|li|h\d)>/gi, '\n');
  const texte = new DOMParser().parseFromString(lignes, 'text/html').body.textContent ?? '';
  return texte.replace(/\n{3,}/g, '\n\n').trim();
}

// Où un nouvel événement peut aller ; le premier est proposé.
export const agendasPossibles = (agendas: AgendaOs[]) =>
  agendas
    .filter((a) => a.droits === 'modification' && a.genre !== 'feries' && !a.attente)
    .sort((x, y) => Number(y.principal) - Number(x.principal));

export const nouvelleSaisie = (
  genre: Saisie['genre'],
  depart: { jour: string; de: number; duree?: number | undefined; agendaId?: string | undefined },
): Saisie => ({
  genre,
  agendaId: depart.agendaId ?? null,
  titre: '',
  invites: [],
  jour: depart.jour,
  de: depart.de,
  duree: depart.duree ?? 60,
  journee: false,
  jourFin: depart.jour,
  repetition: null,
  lieu: '',
  lienVisio: '',
  description: '',
  rappelMin: genre === 'creneau' ? null : RAPPEL,
});

export function saisieDe(f: FicheEvenement): Saisie {
  const jour = f.journee ? f.debut : jourParis(f.debut);
  return {
    genre: f.reserve ? 'creneau' : 'rdv',
    agendaId: f.agendaId,
    titre: f.titre,
    invites: f.participants.map(({ adresse, nom }) => ({ adresse, nom })),
    jour,
    de: f.journee ? 9 * 60 : minutesDe(f.debut),
    duree: f.journee ? 60 : Math.max(5, (Date.parse(f.fin) - Date.parse(f.debut)) / 60_000),
    journee: f.journee,
    jourFin: f.journee ? plusJours(f.fin, -1) : jour,
    repetition: f.repetition,
    lieu: f.lieu ?? '',
    lienVisio: f.lienVisio ?? '',
    description: texteDe(f.description),
    rappelMin: f.rappelMin,
  };
}

const vide = (s: string) => s.trim() || null;
export const versEvenement = (s: Saisie): SaisieEvenement => ({
  titre: s.titre.trim() || (s.genre === 'creneau' ? 'Créneau réservé' : 'Rendez-vous'),
  description: vide(s.description),
  lieu: vide(s.lieu),
  ...(s.journee
    ? { debut: s.jour, fin: plusJours(s.jourFin < s.jour ? s.jour : s.jourFin, 1) }
    : { debut: instantDe(s.jour, s.de), fin: finDe(s) }),
  journee: s.journee,
  repetition: s.repetition,
  invites: s.invites,
  rappelMin: s.rappelMin,
  occupe: s.genre === 'rdv',
  lienVisio: vide(s.lienVisio),
});
// Une durée se compte en vraies minutes : la nuit du changement d'heure n'en ajoute pas.
const finDe = (s: Saisie) =>
  new Date(Date.parse(instantDe(s.jour, s.de)) + s.duree * 60_000).toISOString();

const HORAIRE = ['debut', 'fin', 'journee'] as const;
// Seulement ce que Marc a changé : le reste garde ce que le fournisseur en sait.
export function changements(avant: Saisie, apres: Saisie): Partial<SaisieEvenement> {
  const [x, y] = [versEvenement(avant), versEvenement(apres)];
  const autres = JSON.stringify;
  const horaire = HORAIRE.some((c) => x[c] !== y[c]);
  return Object.fromEntries(
    Object.entries(y).filter(([cle, v]) =>
      (HORAIRE as readonly string[]).includes(cle)
        ? horaire
        : autres(v) !== autres(x[cle as keyof SaisieEvenement]),
    ),
  );
}
// Ce que Marc a changé, champ par champ : de quoi le remettre plus tard sur un rendez-vous relu.
export const retouches = (avant: Saisie, apres: Saisie): Partial<Saisie> =>
  Object.fromEntries(
    Object.entries(apres).filter(
      ([cle, v]) => JSON.stringify(v) !== JSON.stringify(avant[cle as keyof Saisie]),
    ),
  );
export const estCommencee = (s: Saisie) =>
  Boolean(s.titre.trim() || s.lieu.trim() || s.description.trim() || s.lienVisio.trim()) ||
  s.invites.length > 0;
