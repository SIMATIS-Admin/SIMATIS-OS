import type { BibliothequeAutis } from './bibliotheque.js';

/** Où se trouvait un enregistrement avant l’action : de quoi l’annuler. */
export type Etat = { id: string; dossierId: string | null; archive: boolean };
export type Bilan = { avant: Etat[]; echecs: string[]; erreur: string };

const message = (e: unknown) =>
  e instanceof Error ? e.message : 'La demande n’a pas abouti. Réessayez.';

// Une demande à la fois : un échec n’empêche pas les suivantes et reste identifiable.
async function appliquer(
  b: BibliothequeAutis,
  ids: string[],
  dejaFait: (etat: Etat) => boolean,
  action: (id: string) => Promise<void>,
): Promise<Bilan> {
  const bilan: Bilan = { avant: [], echecs: [], erreur: '' };
  for (const id of ids) {
    const n = b.notes.get(id);
    if (!n) continue;
    const etat = { id, dossierId: n.dossierId ?? null, archive: n.archive };
    if (dejaFait(etat)) continue;
    try {
      await action(id);
      bilan.avant.push(etat);
    } catch (e) {
      bilan.echecs.push(id);
      bilan.erreur = message(e);
    }
  }
  return bilan;
}
export const rangerNotes = (b: BibliothequeAutis, ids: string[], dossierId: string | null) =>
  appliquer(
    b,
    ids,
    (e) => e.dossierId === dossierId,
    (id) => b.deplacer(id, dossierId),
  );
export const archiverNotes = (b: BibliothequeAutis, ids: string[], archive: boolean) =>
  appliquer(
    b,
    ids,
    (e) => e.archive === archive,
    (id) => b.archiver(id, archive),
  );

export async function retablir(b: BibliothequeAutis, avant: Etat[]) {
  const restants: Etat[] = [];
  let erreur = '';
  for (const etat of avant) {
    const n = b.notes.get(etat.id);
    if (!n) continue;
    try {
      if (n.archive !== etat.archive) await b.archiver(etat.id, etat.archive);
      if ((n.dossierId ?? null) !== etat.dossierId) await b.deplacer(etat.id, etat.dossierId);
    } catch (e) {
      restants.push(etat);
      erreur = message(e);
    }
  }
  return { restants, erreur };
}
