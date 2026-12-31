import type { Brouillon, DossierAutis } from './types.js';

/** Ce que la liste affiche : `ACCUEIL`, `TOUS`, `ARCHIVES` ou l’identifiant d’un dossier. */
export type Lieu = string;
export const ACCUEIL = '';
export const TOUS = 'tous';
export const ARCHIVES = 'archives';

export const sansAccents = (texte: string) =>
  texte
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLocaleLowerCase();

export function quand(iso: string, maintenant = new Date()) {
  const date = new Date(iso);
  const jour = date.toLocaleDateString('fr-FR', {
    day: 'numeric',
    month: 'short',
    ...(date.getFullYear() === maintenant.getFullYear() ? {} : { year: 'numeric' }),
  });
  return `${jour} ${date.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}`;
}
export function dureeLisible(secondes: number) {
  if (secondes < 60) return `${secondes} s`;
  const minutes = Math.round(secondes / 60);
  if (minutes < 60) return `${minutes} min`;
  const reste = minutes % 60;
  return `${Math.floor(minutes / 60)} h${reste ? ` ${String(reste).padStart(2, '0')}` : ''}`;
}
export function chrono(secondes: number) {
  const deux = (n: number) => String(n).padStart(2, '0');
  const heures = Math.floor(secondes / 3600);
  return `${heures ? `${heures}:` : ''}${deux(Math.floor(secondes / 60) % 60)}:${deux(secondes % 60)}`;
}
export const dureeNote = (n: Brouillon) => n.ecoute?.secondes ?? n.sourceVisio?.secondes;

/** Ce qui a un son, ou va en avoir un ; le reste est une note écrite, ou gardée du scribe. */
export const estEnregistrement = (n: Brouillon) =>
  !!n.morceaux.length ||
  !!n.capture ||
  !!n.sourceVisio ||
  n.nature === 'session' ||
  n.nature === 'reunion';

/** Ce qui situe une note sous son nom : une visio ou un écrit se signale, le reste se reconnaît à sa durée. */
export function contexteNote(n: Brouillon) {
  const duree = dureeNote(n);
  return [
    n.sourceVisio ? 'Visio' : !estEnregistrement(n) && 'Note',
    quand(n.creeLe),
    duree && dureeLisible(duree),
  ]
    .filter(Boolean)
    .join(' · ');
}

/** Vrai tant que le nom est celui donné à la création : il ne distingue pas deux prises du même jour. */
export const nomAutomatique = (n: Brouillon) =>
  /^(Note|Session|Réunion|Idée) du /.test(n.titre) &&
  n.titre.endsWith(` du ${new Date(n.creeLe).toLocaleDateString('fr-FR')}`);
export const nomAffiche = (n: Brouillon) =>
  nomAutomatique(n) ? `${n.titre.split(' du ')[0]} · ${quand(n.creeLe)}` : n.titre || 'Sans titre';

export const enTraitement = (n: Brouillon) =>
  n.relecture?.etat === 'attente' ||
  n.relecture?.etat === 'en_cours' ||
  !!n.capture ||
  !n.termine ||
  n.morceaux.some((m) => m.etat === 'attente' || m.etat === 'en_cours');

export function etatNote(n: Brouillon): string {
  if (n.conflit) return 'Brouillon à récupérer';
  if (n.capture && !n.capture.terminee) return 'Enregistrement en cours';
  if (enTraitement(n))
    return n.termine && (n.relecture?.etat === 'attente' || n.relecture?.etat === 'en_cours')
      ? 'Relecture IA'
      : 'Transcription';
  if (n.envoi?.etat === 'envoye')
    return !n.local && n.envoi.revision === n.revision ? 'Envoyée' : 'À renvoyer';
  return n.local ? 'Sur l’appareil' : '';
}

export function notesDu(notes: Iterable<Brouillon>, lieu: Lieu): Brouillon[] {
  const toutes = [...notes];
  const reunies = new Set(
    toutes.filter((n) => !n.archive).flatMap((n) => n.parties?.map((p) => p.id) ?? []),
  );
  return toutes.filter(
    (n) =>
      !reunies.has(n.id) &&
      n.archive === (lieu === ARCHIVES) &&
      (lieu === ARCHIVES || lieu === TOUS || (n.dossierId ?? ACCUEIL) === lieu),
  );
}

export function dossiersRecents(
  notes: Iterable<Brouillon>,
  dossiers: DossierAutis[],
  max = 4,
): string[] {
  const connus = new Set(dossiers.map((d) => d.id));
  const ids = [...notes]
    .filter((n) => n.dossierId && connus.has(n.dossierId))
    .sort((a, b) => b.modifieLe.localeCompare(a.modifieLe))
    .map((n) => n.dossierId!);
  return [...new Set(ids)].slice(0, max);
}
