import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Database } from '../db.js';
import { withInstance } from '../db/context.js';
import { getInstanceBySlug, listInstances } from '../instances/service.js';
import { conversationsAPreparer, poserReponse, reponseClaudeSchema } from './conversation.js';
import { planActionActif } from './service.js';

// Interface de l'exécuteur : il lit les demandes de modification et rend la réponse de Claude.
export function registerPlanConversationRunnerRoutes(
  app: FastifyInstance,
  {
    db,
    auth,
  }: { db: Database; auth: (request: FastifyRequest, reply: FastifyReply) => Promise<boolean> },
): void {
  app.get('/api/runner/plan-conversations', async (request, reply) => {
    if (!(await auth(request, reply))) return reply;
    const out = [];
    for (const instance of await listInstances(db)) {
      if (!planActionActif(instance)) continue;
      const rows = await withInstance(db, instance.id, (tx) =>
        conversationsAPreparer(tx, instance.id),
      );
      for (const r of rows) out.push({ ...r, instance: instance.slug });
    }
    return out;
  });

  const rendu = z.object({
    instance: z.string().min(1),
    reponse: z.unknown().optional(),
    erreur: z.string().max(300).optional(),
  });
  app.post<{ Params: { id: string }; Body: unknown }>(
    '/api/runner/plan-conversations/:id',
    async (request, reply) => {
      if (!(await auth(request, reply))) return reply;
      const corps = rendu.safeParse(request.body);
      if (!corps.success || !(corps.data.reponse !== undefined || corps.data.erreur))
        return reply.code(400).send({ error: 'Réponse invalide' });
      const cible = await getInstanceBySlug(db, corps.data.instance);
      if (!cible) return reply.code(404).send({ error: 'Instance inconnue' });
      const { reponse, erreur } = corps.data;
      // Une réponse hors format n'est pas refusée ici : elle devient l'échec de la demande, que
      // Marc voit et peut refaire (voir poserReponse).
      const pose = await withInstance(db, cible.id, (tx) =>
        poserReponse(
          tx,
          cible,
          request.params.id,
          reponse !== undefined
            ? { reponse: reponse as z.input<typeof reponseClaudeSchema> }
            : { erreur: erreur ?? '' },
        ),
      );
      return { ok: pose };
    },
  );
}
