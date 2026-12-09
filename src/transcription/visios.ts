import { and, eq, isNotNull, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { Database } from '../db.js';
import { withInstance } from '../db/context.js';
import { listInstances } from '../instances/service.js';
import { rendezVous } from '../crm/schema.js';
import { enregistrementsVisio } from '../visio/schema.js';
import type { Relire } from './relecture.js';

// La transaction ne reste pas ouverte pendant l'appel IA. Une retouche humaine invalide son résultat.
export async function relireVisios(db: Database, relire: Relire) {
  for (const instance of await listInstances(db)) {
    const travaux = await withInstance(db, instance.id, (tx) =>
      tx
        .select({
          id: enregistrementsVisio.id,
          texte: enregistrementsVisio.transcript,
          relecture: enregistrementsVisio.relecture,
          titre: rendezVous.titre,
        })
        .from(enregistrementsVisio)
        .innerJoin(rendezVous, eq(rendezVous.id, enregistrementsVisio.rendezVousId))
        .where(
          and(
            eq(enregistrementsVisio.statut, 'transcrit'),
            isNotNull(enregistrementsVisio.transcript),
            sql`${enregistrementsVisio.relecture}->>'etat' = 'attente'`,
          ),
        )
        .limit(3),
    );
    for (const t of travaux) {
      const pris = await withInstance(db, instance.id, (tx) =>
        tx
          .update(enregistrementsVisio)
          .set({ relecture: { etat: 'en_cours' } })
          .where(
            and(
              eq(enregistrementsVisio.id, t.id),
              eq(enregistrementsVisio.transcript, t.texte!),
              sql`${enregistrementsVisio.relecture}->>'etat' = 'attente'`,
            ),
          )
          .returning({ id: enregistrementsVisio.id }),
      );
      if (!pris.length) continue;
      try {
        const texte = await relire(t.texte!, { titre: t.titre, instance: instance.slug });
        await withInstance(db, instance.id, (tx) =>
          tx
            .update(enregistrementsVisio)
            .set({ transcript: texte, relecture: { etat: 'corrige' } })
            .where(
              and(
                eq(enregistrementsVisio.id, t.id),
                eq(enregistrementsVisio.transcript, t.texte!),
                sql`${enregistrementsVisio.relecture}->>'etat' = 'en_cours'`,
              ),
            ),
        );
      } catch {
        await withInstance(db, instance.id, (tx) =>
          tx
            .update(enregistrementsVisio)
            .set({ relecture: { etat: 'echec' } })
            .where(
              and(
                eq(enregistrementsVisio.id, t.id),
                sql`${enregistrementsVisio.relecture}->>'etat' = 'en_cours'`,
              ),
            ),
        );
      }
    }
  }
}
export async function registerRelectureVisios(
  app: FastifyInstance,
  db: Database,
  relire: Relire | null,
) {
  if (!relire) return;
  for (const instance of await listInstances(db))
    await withInstance(db, instance.id, (tx) =>
      tx
        .update(enregistrementsVisio)
        .set({ relecture: { etat: 'attente' } })
        .where(sql`${enregistrementsVisio.relecture}->>'etat' = 'en_cours'`),
    );
  let actif = false;
  const passer = async () => {
    if (actif) return;
    actif = true;
    try {
      await relireVisios(db, relire);
    } catch {
      app.log.warn('Relecture des visios différée ; les transcriptions sont conservées.');
    } finally {
      actif = false;
    }
  };
  let timer: ReturnType<typeof setInterval>;
  app.addHook('onListen', () => {
    timer = setInterval(() => void passer(), 2000);
    timer.unref();
    void passer();
    return Promise.resolve();
  });
  app.addHook('onClose', () => {
    clearInterval(timer);
    return Promise.resolve();
  });
}
