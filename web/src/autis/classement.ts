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
export const typeNote = (n: Brouillon) =>
  n.sourceVisio
    ? 'Visio'
    : n.nature === 'session'
      ? 'Session'
      : n.nature === 'reunion'
        ? 'Réunion'
        : 'Idée';

/** Vrai tant que le nom est celui donné à la création : il ne distingue pas deux prises du même jour. */
export const nomAutomatique = (n: Brouillon) =>
  /^(Session|Réunion|Idée) du /.test(n.titre) &&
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
