import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  BranchementRefuse,
  brancherAgendaInfomaniak,
  revenirAgendaGoogle,
} from '../connexions/brancher.js';
import type { Database } from '../db.js';
import type { Instance } from '../instances/schema.js';
import { getInstanceBySlug } from '../instances/service.js';

export type AgendaDeps = {
  db: Database;
  secretsDir: string;
  // Un autre serveur que celui d'Infomaniak (essais).
  agendaServeur?: string | undefined;
};

type SlugParams = { Params: { slug: string }; Body: unknown };

const compteSchema = z.object({
  identifiant: z.string().trim().min(1).max(320),
  motDePasse: z.string().trim().min(1).max(500),
});

export function registerAgendaRoutes(
  app: FastifyInstance,
  { db, secretsDir, agendaServeur }: AgendaDeps,
): void {
  const surInstance =
    (traiter: (i: Instance, request: FastifyRequest<SlugParams>, reply: FastifyReply) => unknown) =>
    async (request: FastifyRequest<SlugParams>, reply: FastifyReply) => {
      const instance = await getInstanceBySlug(db, request.params.slug);
      if (!instance) return reply.code(404).send({ error: 'Instance inconnue' });
      return traiter(instance, request, reply);
    };
  const brancher = async (reply: FastifyReply, geste: () => Promise<void>) => {
    try {
      await geste();
    } catch (erreur) {
      if (erreur instanceof BranchementRefuse)
        return reply.code(400).send({ error: erreur.message });
      throw erreur;
    }
    return { ok: true };
  };

  app.post<SlugParams>(
    '/api/i/:slug/connexions/infomaniak-agenda',
    surInstance((i, request, reply) => {
      const lu = compteSchema.safeParse(request.body);
      if (!lu.success)
        return reply.code(400).send({ error: 'Identifiant ou mot de passe manquant.' });
      return brancher(reply, () =>
        brancherAgendaInfomaniak(db, i, lu.data, secretsDir, { url: agendaServeur }),
      );
    }),
  );
  app.post<SlugParams>(
    '/api/i/:slug/connexions/agenda/google',
    surInstance((i, _request, reply) =>
      brancher(reply, () => revenirAgendaGoogle(db, i, secretsDir)),
    ),
  );
}
