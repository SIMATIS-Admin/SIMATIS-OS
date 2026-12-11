import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Database } from '../db.js';
import { withInstance } from '../db/context.js';
import { getInstanceBySlug, listInstances } from '../instances/service.js';
import { brouillonsAPreparer, poserBrouillon } from './brouillon-demande.js';
import { propositionPlanSchema } from './brouillon.js';
import { planActionActif } from './service.js';

// Interface de l'exécuteur : il lit les demandes de premier jet et rend le plan rédigé par Claude.
export function registerPlanBrouillonRunnerRoutes(
  app: FastifyInstance,
  {
    db,
    auth,
  }: { db: Database; auth: (request: FastifyRequest, reply: FastifyReply) => Promise<boolean> },
): void {
  app.get('/api/runner/plan-brouillons', async (request, reply) => {
    if (!(await auth(request, reply))) return reply;
    const out = [];
    for (const instance of await listInstances(db)) {
      if (!planActionActif(instance)) continue;
      const rows = await withInstance(db, instance.id, (tx) => brouillonsAPreparer(tx));
      for (const r of rows) out.push({ ...r, instance: instance.slug });
    }
    return out;
  });

  const rendu = z.object({
    instance: z.string().min(1),
    propose: propositionPlanSchema.optional(),
    erreur: z.string().max(300).optional(),
  });
  app.post<{ Params: { id: string }; Body: unknown }>(
    '/api/runner/plan-brouillons/:id',
    async (request, reply) => {
      if (!(await auth(request, reply))) return reply;
      const corps = rendu.safeParse(request.body);
      if (!corps.success || !(corps.data.propose || corps.data.erreur))
        return reply.code(400).send({ error: 'Plan invalide' });
      const cible = await getInstanceBySlug(db, corps.data.instance);
      if (!cible) return reply.code(404).send({ error: 'Instance inconnue' });
      const { propose, erreur } = corps.data;
      const pose = await withInstance(db, cible.id, (tx) =>
        poserBrouillon(
          tx,
          cible,
          request.params.id,
          propose ? { propose } : { erreur: erreur ?? '' },
        ),
      );
      return { ok: pose };
    },
  );
}
