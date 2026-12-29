import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import { RdvIndisponible } from '../conversion/rdv.js';
import type { Database, Tx } from '../db.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { getInstanceBySlug } from '../instances/service.js';
import { lireVolet, NOTES_MAX, noterVisio, quitterVisio, revenirEnVisio } from './notes.js';
import { commander, lireDirect } from './pilotage.js';
import { COMMANDES_AUTIS } from './schema.js';

type Params = { Params: { slug: string; rdvId: string }; Body: unknown };
const ABSENT = { error: 'Ce rendez-vous n’est plus dans l’agenda.' };

const noterSchema = z
  .object({
    notes: z.string().max(NOTES_MAX, 'Ces notes sont trop longues.'),
    points: z.array(z.string().max(60)).max(50),
    connues: z.array(z.string().max(2 * NOTES_MAX)).max(6),
  })
  .partial()
  .strict()
  .refine((n) => n.notes !== undefined || n.points !== undefined);

// Ce que Marc a sous les yeux pendant une visio : lui seul le voit.
export function registerNotesVisioRoutes(
  app: FastifyInstance,
  { db, prenom = 'Marc' }: { db: Database; prenom?: string | undefined },
): void {
  async function sur<T>(
    { slug }: { slug: string },
    reply: FastifyReply,
    faire: (tx: Tx, instance: Instance) => Promise<T | null>,
  ) {
    const instance = await getInstanceBySlug(db, slug);
    if (!instance) return reply.code(404).send({ error: 'Instance inconnue' });
    try {
      const fait = await withInstance(db, instance.id, (tx) => faire(tx, instance));
      return fait ?? reply.code(404).send(ABSENT);
    } catch (erreur) {
      if (erreur instanceof RdvIndisponible) return reply.code(404).send(ABSENT);
      throw erreur;
    }
  }
  const base = '/api/i/:slug/visio/rendez-vous/:rdvId';

  app.get<Params>(`${base}/volet`, ({ params }, reply) =>
    sur(params, reply, (tx, i) => lireVolet(tx, i, params.rdvId, prenom)),
  );
  app.patch<Params>(`${base}/volet`, ({ params, body }, reply) => {
    const lu = noterSchema.safeParse(body);
    if (!lu.success)
      return reply.code(400).send({ error: lu.error.issues[0]?.message ?? 'Notes invalides.' });
    return sur(params, reply, async (tx, i) => {
      if (!(await lireVolet(tx, i, params.rdvId, prenom))) return null;
      return { notes: await noterVisio(tx, params.rdvId, lu.data) };
    });
  });
  // Relu toutes les quelques secondes : l'enregistrement en cours, et ce qui s'en écrit.
  app.get<Params>(`${base}/direct`, ({ params }, reply) =>
    sur(params, reply, async (tx) => ({ direct: await lireDirect(tx, params.rdvId) })),
  );
  app.post<Params>(`${base}/commande`, ({ params, body }, reply) => {
    const lu = z.object({ commande: z.enum(COMMANDES_AUTIS) }).safeParse(body);
    if (!lu.success) return reply.code(400).send({ error: 'Commande inconnue.' });
    return sur(params, reply, async (tx) => ({
      direct: await commander(tx, params.rdvId, lu.data.commande),
    }));
  });
  app.post<Params>(`${base}/quitter`, ({ params }, reply) =>
    sur(params, reply, (tx, i) => quitterVisio(tx, i, params.rdvId, prenom)),
  );
  app.delete<Params>(`${base}/quitter`, ({ params }, reply) =>
    sur(params, reply, async (tx) => {
      await revenirEnVisio(tx, params.rdvId);
      return { ok: true };
    }),
  );
}
