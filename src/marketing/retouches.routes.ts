import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Database } from '../db.js';
import { withInstance } from '../db/context.js';
import { getInstanceBySlug, listInstances } from '../instances/service.js';
import { marketingActif } from './actif.js';
import { poserRetouche, retouchesAFaire } from './retouches.js';

// Interface de l'exécuteur : il lit les retouches demandées et rend la proposition.
export function registerMarketingRunnerRoutes(
  app: FastifyInstance,
  {
    db,
    auth,
  }: { db: Database; auth: (request: FastifyRequest, reply: FastifyReply) => Promise<boolean> },
): void {
  app.get('/api/runner/marketing-retouches', async (request, reply) => {
    if (!(await auth(request, reply))) return reply;
    const out = [];
    for (const instance of await listInstances(db)) {
      if (!marketingActif(instance)) continue;
      const rows = await withInstance(db, instance.id, (tx) => retouchesAFaire(tx));
      for (const { retouche, ...r } of rows)
        out.push({ ...r, genre: retouche?.genre, instance: instance.slug });
    }
    return out;
  });

  const rendu = z.object({
    instance: z.string().min(1),
    propose: z.string().trim().min(1).max(3000).optional(),
    erreur: z.string().max(300).optional(),
  });
  app.post<{ Params: { id: string }; Body: unknown }>(
    '/api/runner/marketing-retouches/:id',
    async (request, reply) => {
      if (!(await auth(request, reply))) return reply;
      const corps = rendu.safeParse(request.body);
      const id = z.uuid().safeParse(request.params.id);
      if (!id.success || !corps.success || !(corps.data.propose || corps.data.erreur))
        return reply.code(400).send({ error: 'Proposition invalide' });
      const cible = await getInstanceBySlug(db, corps.data.instance);
      if (!cible || !marketingActif(cible))
        return reply.code(404).send({ error: 'Instance inconnue' });
      const { propose, erreur } = corps.data;
      const ok = await withInstance(db, cible.id, (tx) =>
        poserRetouche(tx, id.data, propose ? { propose } : { erreur: erreur ?? '' }),
      );
      return { ok };
    },
  );
}
