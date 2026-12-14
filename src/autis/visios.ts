import { and, eq, isNotNull, sql } from 'drizzle-orm';
import type { Database } from '../db.js';
import { withInstance } from '../db/context.js';
import { currentInstance } from '../db/columns.js';
import { getInstanceBySlug } from '../instances/service.js';
import { rendezVous } from '../crm/schema.js';
import { enregistrementsVisio } from '../visio/schema.js';
import { empreinte, ErreurAutis, type NotesAutis } from './store.js';

type VisioAutis = { id: string; titre: string; texte: string; debut: Date };

// Une copie de lecture conserve l'original de réunion. Une correction du carnet prend ensuite
// priorité sur les mises à jour de la transcription, comme pour une note dictée sur téléphone.
export async function ajouterVisio(notes: NotesAutis, visio: VisioAutis) {
  const hash = empreinte(`${visio.titre}\n${visio.texte}`);
  await notes
    .modifier(visio.id, (n) => {
      if (n) {
        if (
          !n.sourceVisio ||
          n.sourceVisio.empreinte === hash ||
          empreinte(`${n.titre}\n${n.texte}`) !== n.sourceVisio.empreinte
        )
          return n;
        return {
          ...n,
          titre: visio.titre,
          texte: visio.texte,
          revision: n.revision + 1,
          modifieLe: new Date().toISOString(),
          sourceVisio: { empreinte: hash },
        };
      }
      return {
        id: visio.id,
        titre: visio.titre,
        texte: visio.texte,
        revision: 1,
        creeLe: visio.debut.toISOString(),
        modifieLe: visio.debut.toISOString(),
        archive: false,
        termine: true,
        morceaux: [],
        sourceVisio: { empreinte: hash },
      };
    })
    .catch((e: unknown) => {
      // Une suppression du carnet est définitive, y compris au prochain import des visios.
      if (!(e instanceof ErreurAutis && e.statut === 410)) throw e;
    });
}

export async function importerVisios(db: Database, notes: NotesAutis, slug: string) {
  const instance = await getInstanceBySlug(db, slug);
  if (!instance) return;
  const lignes = await withInstance(db, instance.id, (tx) =>
    tx
      .select({
        id: enregistrementsVisio.id,
        titre: rendezVous.titre,
        debut: enregistrementsVisio.debutAt,
        transcript: enregistrementsVisio.transcript,
        resume: enregistrementsVisio.resume,
      })
      .from(enregistrementsVisio)
      .innerJoin(rendezVous, eq(rendezVous.id, enregistrementsVisio.rendezVousId))
      .where(
        and(
          eq(enregistrementsVisio.instanceId, currentInstance),
          eq(enregistrementsVisio.statut, 'transcrit'),
          isNotNull(enregistrementsVisio.transcript),
          sql`(${enregistrementsVisio.relecture} IS NULL OR ${enregistrementsVisio.relecture}->>'etat' IN ('corrige', 'manuelle'))`,
        ),
      ),
  );
  for (const v of lignes) {
    if (!v.transcript?.trim()) continue;
    await ajouterVisio(notes, {
      ...v,
      texte: v.resume?.trim()
        ? `## Résumé\n\n${v.resume.trim()}\n\n## Transcription\n\n${v.transcript}`
        : v.transcript,
    });
  }
}
