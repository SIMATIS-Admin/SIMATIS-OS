import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Database } from '../db.js';
import { getInstanceBySlug, listInstances } from '../instances/service.js';
import { demandeAssistant, poserReponseAssistant } from './assistant.js';

// Interface de l'exécuteur : il lit les consignes en attente et rend la réponse de Claude.
export function registerInboxAssistantRunnerRoutes(
  app: FastifyInstance,
  {
    db,
    auth,
  }: { db: Database; auth: (request: FastifyRequest, reply: FastifyReply) => Promise<boolean> },
): void {
  app.get('/api/runner/inbox-assistant', async (request, reply) => {
    if (!(await auth(request, reply))) return reply;
    const out = [];
    for (const instance of await listInstances(db)) {
      const demande = await demandeAssistant(db, instance);
      if (demande) out.push(demande);
    }
    return out;
  });

  const rendu = z.object({
    instance: z.string().min(1),
    demandeLe: z.string().min(1),
    reponse: z.unknown().optional(),
    erreur: z.string().max(300).optional(),
  });
  app.post<{ Body: unknown }>('/api/runner/inbox-assistant', async (request, reply) => {
    if (!(await auth(request, reply))) return reply;
    const corps = rendu.safeParse(request.body);
    if (!corps.success || !(corps.data.reponse !== undefined || corps.data.erreur))
      return reply.code(400).send({ error: 'Réponse invalide' });
    const cible = await getInstanceBySlug(db, corps.data.instance);
    if (!cible) return reply.code(404).send({ error: 'Instance inconnue' });
    const { reponse, erreur, demandeLe } = corps.data;
    // Une réponse hors format n'est pas refusée ici : elle devient l'échec de la demande, que le
    // pilote voit et peut refaire (voir poserReponseAssistant).
    const pose = await poserReponseAssistant(
      db,
      cible,
      demandeLe,
      reponse !== undefined ? { reponse } : { erreur: erreur ?? '' },
    );
    return { ok: pose };
  });
}
