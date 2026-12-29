import type { EvenementVu } from '../../agenda.js';
import type { AgendaOs } from '../../api.js';
import { teinteLibelle } from '../messages/textes.js';
import { plusJours } from '../taches/commun.js';
import { jourParis } from '../taches/creneaux.js';
import { heureDite, JOURNEE, jourDit, minutesDe } from './temps.js';

// La part d'un rendez-vous qui tombe un jour donné, en minutes depuis minuit.
export type Part = { de: number; a: number };
type Horaire = Pick<EvenementVu, 'debut' | 'fin' | 'journee'>;

// Au-delà d'une journée, il n'a plus sa place dans la grille des heures.
export const enBandeau = (e: Horaire) =>
  e.journee || Date.parse(e.fin) - Date.parse(e.debut) >= JOURNEE * 60_000;

export function partDuJour(e: Horaire, jour: string): Part | null {
  const [premier, dernier] = [jourParis(e.debut), jourParis(e.fin)];
  if (premier > jour || dernier < jour) return null;
  const de = premier === jour ? minutesDe(e.debut) : 0;
  const a = dernier === jour ? minutesDe(e.fin) : JOURNEE;
  // Fini à minuit pile : rien le lendemain.
  if (a === 0 && premier !== jour) return null;
  return { de, a: Math.max(a, de) };
}

export function joursCouverts(e: Horaire): string[] {
  const premier = e.journee ? e.debut : jourParis(e.debut);
  const dernier = e.journee
    ? plusJours(e.fin, -1)
    : jourParis(new Date(Date.parse(e.fin) - 1).toISOString());
  const jours = [premier];
  for (let j = plusJours(premier, 1); j <= dernier && jours.length < 370; j = plusJours(j, 1))
    jours.push(j);
  return jours;
}
export const auJour = (e: Horaire, jour: string) => joursCouverts(e).includes(jour);

export const MARINE = '#0c376b';
const VISIO = '#1f7a6d';
const FERIES = '#96402d';
const TEINTES = ['#656a17', '#0f6c89', '#7b5a48', '#6d2f55', '#ab4430', '#3b7a3f', '#6d4fa8'];

export function teinteAgenda(a: AgendaOs | undefined): string {
  if (!a) return MARINE;
  if (a.couleur) return teinteLibelle(a.couleur);
  if (a.principal) return MARINE;
  if (a.genre === 'feries') return FERIES;
  let n = 0;
  for (const c of a.id) n = (n * 31 + c.charCodeAt(0)) >>> 0;
  return TEINTES[n % TEINTES.length]!;
}
// Chez Marc, une visio se reconnaît à sa couleur.
export const teinteDe = (e: EvenementVu, a: AgendaOs | undefined) =>
  e.lienVisio && (!a || (a.principal && !a.couleur)) ? VISIO : teinteAgenda(a);

// Ceux des autres et les salles : ils se voient, sans prendre la place des siens.
export const estAutrui = (a: AgendaOs | undefined) =>
  a !== undefined && (a.sorte === 'relie' || a.genre === 'salle');

// « Point d'étape » se lit après l'heure ; un sigle garde ses capitales.
const adoucir = (texte: string) =>
  /^\p{Lu}\p{Ll}/u.test(texte) ? texte.charAt(0).toLowerCase() + texte.slice(1) : texte;

export const heureDe = (e: Horaire) => heureDite(minutesDe(e.debut));
export const plage = (e: Horaire) => `${heureDe(e)} – ${heureDite(minutesDe(e.fin) || JOURNEE)}`;
export const nomDe = (e: Pick<EvenementVu, 'client' | 'titre'>) => e.client?.nom ?? e.titre;
export const motifDe = (e: Pick<EvenementVu, 'client' | 'motif'>) =>
  e.client && e.motif ? adoucir(e.motif) : null;
export const detailDe = (e: EvenementVu) => {
  if (!e.client) return plage(e);
  const motif = motifDe(e);
  return motif ? `${heureDe(e)}, ${motif}` : heureDe(e);
};

export function quandDe(e: Horaire): string {
  if (!enBandeau(e))
    return `${jourDit(jourParis(e.debut))}, ${heureDe(e)} à ${plage(e).split(' – ')[1]}`;
  const jours = joursCouverts(e);
  const [du, au] = [jours[0]!, jours.at(-1)!];
  if (du === au) return `${jourDit(du)}, toute la journée`;
  return e.journee
    ? `du ${jourDit(du)} au ${jourDit(au)}`
    : `du ${jourDit(du)}, ${heureDe(e)}, au ${jourDit(jourParis(e.fin))}, ${heureDite(minutesDe(e.fin))}`;
}

// Ce que dit un pavé à qui ne le voit pas.
export const annonceDe = (e: EvenementVu, de?: string): string =>
  [
    nomDe(e),
    motifDe(e),
    quandDe(e),
    e.lieu,
    e.lienVisio && 'visio',
    e.reserve && 'créneau réservé',
    e.maReponse === 'attente' && 'sans réponse de votre part',
    e.statut === 'a_trier' && 'à trier',
    de && `agenda ${de}`,
  ]
    .filter(Boolean)
    .join(', ');

export function dansCombien(iso: string, maintenant: Date): string {
  const minutes = Math.ceil((Date.parse(iso) - maintenant.getTime()) / 60_000);
  if (minutes <= 0) return 'En cours';
  return minutes < 60 ? `Dans ${minutes}\u00a0min` : 'Dans 1\u00a0h';
}
// La visio de Marc en cours, ou sa prochaine dans l'heure.
export const prochaineVisio = (
  liste: EvenementVu[],
  agendas: AgendaOs[],
  maintenant: Date,
): EvenementVu | null =>
  liste
    .filter(
      (e) =>
        e.lienVisio &&
        agendas.find((a) => a.id === e.agendaId)?.sorte !== 'relie' &&
        !enBandeau(e) &&
        Date.parse(e.fin) > maintenant.getTime() &&
        Date.parse(e.debut) - maintenant.getTime() <= 60 * 60_000,
    )
    .sort((a, b) => Date.parse(a.debut) - Date.parse(b.debut))
    // Celle qui commence l'emporte sur celle qui se termine.
    .reduce<EvenementVu | null>(
      (gardee, e) =>
        gardee && Date.parse(e.debut) - maintenant.getTime() > 10 * 60_000 ? gardee : e,
      null,
    );
