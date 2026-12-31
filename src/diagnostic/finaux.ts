import { withInstance } from '../db/context.js';
import type { Executor } from '../db.js';
import type { Instance } from '../instances/schema.js';
import type { GoogleLectureDeps } from './drive.js';
import { texteDuRapport } from './rapport-fichiers.js';
import { diagnosticProjets } from './schema.js';

// Un rapport final relu comme modèle. Le nom est neutre : le texte relu sert de modèle de structure
// et de ton, jamais de source de faits sur une autre entreprise.
export type RapportFinal = { nom: string; version: number | null; texte: string | null };

export const FINAUX_MAX = 2;
export const TEXTE_FINAL_MAX = 30_000;

// Les deux derniers rapports finaux de l'instance, hors projet courant, du plus récent au plus
// ancien, lus dans l'OS. Un texte illisible reste à null : la production continue.
export async function rapportsFinauxPour(
  db: Executor,
  instance: Instance,
  projetId: string,
  google?: GoogleLectureDeps,
): Promise<RapportFinal[]> {
  const projets = await withInstance(db, instance.id, (tx) =>
    tx
      .select({ id: diagnosticProjets.id, liens: diagnosticProjets.rapportLiens })
      .from(diagnosticProjets),
  );
  const finales = projets
    .filter((p) => p.id !== projetId)
    .flatMap((p) => p.liens.filter((l) => l.finale).map((l) => ({ projet: p.id, l })))
    .sort((a, b) => b.l.le.localeCompare(a.l.le))
    .slice(0, FINAUX_MAX);
  return Promise.all(
    finales.map(async ({ projet, l }, i) => ({
      nom: `Rapport final ${i + 1}`,
      version: l.version ?? null,
      texte:
        (await texteDuRapport(db, instance, projet, l, google))?.slice(0, TEXTE_FINAL_MAX) ?? null,
    })),
  );
}
