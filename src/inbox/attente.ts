import { inArray } from 'drizzle-orm';
import type { Executor } from '../db.js';
import type { Instance } from '../instances/schema.js';
import { logEvent } from '../journal/service.js';
import type { ResultatLot } from './lot.js';
import { sujets } from './schema.js';
import { SujetRefuse } from './service.js';
import { parEspace } from './tri.js';

export { lendemainOuvre } from './depot.js';

// L'entrée quitte la liste jusqu'à `jusqua`, ou y revient (`null`). Son échéance et ce que Claude
// propose ne bougent pas ; `updatedAt` non plus, sinon le tri relirait l'entrée.
export async function mettreEnAttente(
  db: Executor,
  instance: Instance,
  ids: string[],
  jusqua: Date | null,
): Promise<ResultatLot> {
  if (jusqua && jusqua.getTime() <= Date.now())
    throw new SujetRefuse('Choisissez une date à venir.');
  return parEspace(db, instance, ids, async (tx, _i, lignes, r) => {
    const ouvertes = lignes.filter((s) => s.statut === 'a_traiter').map((s) => s.id);
    for (const s of lignes)
      if (s.statut !== 'a_traiter') r.refuses.push({ id: s.id, raison: 'Entrée déjà traitée.' });
    if (ouvertes.length === 0) return;
    await tx.update(sujets).set({ revientLe: jusqua }).where(inArray(sujets.id, ouvertes));
    await logEvent(tx, {
      acteur: 'pilote',
      action: `Inbox : ${ouvertes.length} entrée(s) ${jusqua ? 'mises en attente' : 'revenues'}`,
      details: { sujets: ouvertes, jusqua: jusqua?.toISOString() ?? null },
    });
    r.faits.push(...ouvertes);
  });
}
