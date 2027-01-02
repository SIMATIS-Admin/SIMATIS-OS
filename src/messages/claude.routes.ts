import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Database } from '../db.js';
import { withInstance } from '../db/context.js';
import { getInstanceBySlug, listInstances } from '../instances/service.js';
import { aUneBoite } from './boite.js';
import {
  claudeDe,
  demanderAClaude,
  demandesAClaude,
  fermerClaude,
  nePlusAttendre,
  recevoirDeClaude,
  revenirAvantClaude,
} from './claude.js';

// Côté pilote : demander, ne plus attendre, revenir au texte d'avant.
export function registerClaudeMailRoutes(app: FastifyInstance, { db }: { db: Database }): void {
  type Route = { Params: { slug: string; id: string }; Querystring: { attente?: string } };
  const base = '/api/i/:slug/mails/conversations/:id/claude';
  const surConversation =
    (
      faire: (
        dans: <T>(fn: Parameters<typeof withInstance<T>>[2]) => Promise<T>,
        id: string,
        request: FastifyRequest<Route>,
        reply: FastifyReply,
      ) => Promise<unknown>,
    ) =>
    async (request: FastifyRequest<Route>, reply: FastifyReply) => {
      const instance = await getInstanceBySlug(db, request.params.slug);
      const id = z.uuid().safeParse(request.params.id);
      if (!instance || !id.success) return reply.code(404).send({ error: 'Introuvable' });
      return faire((fn) => withInstance(db, instance.id, fn), id.data, request, reply);
    };

  app.get<Route>(
    base,
    surConversation(async (dans, id) => ({ claude: await dans((tx) => claudeDe(tx, id)) })),
  );
  app.post<Route>(
    base,
    surConversation(async (dans, id, request, reply) => {
      const demande = z
        .object({ consigne: z.string().trim().min(1).max(4000) })
        .safeParse(request.body);
      if (!demande.success) return reply.code(400).send({ error: 'Écrivez une demande.' });
      const suite = await dans((tx) => demanderAClaude(tx, id, demande.data.consigne));
      if (suite === 'absente')
        return reply.code(404).send({ error: 'Cette conversation n’est plus dans votre boîte.' });
      if (suite === 'occupe')
        return reply.code(409).send({ error: 'Claude répond encore : patientez un instant.' });
      return { claude: await dans((tx) => claudeDe(tx, id)) };
    }),
  );
  app.delete<Route>(
    base,
    surConversation(async (dans, id, request) => {
      if (request.query.attente) return { claude: await dans((tx) => nePlusAttendre(tx, id)) };
      await dans((tx) => fermerClaude(tx, id));
      return { claude: null };
    }),
  );
  app.post<Route>(
    `${base}/avant`,
    surConversation(async (dans, id, _request, reply) =>
      (await dans((tx) => revenirAvantClaude(tx, id)))
        ? { claude: null }
        : reply.code(409).send({ error: 'Le texte d’avant n’est plus disponible.' }),
    ),
  );
}

// PostgreSQL refuse le caractère nul.
const texte = (max: number) =>
  z
    .string()
    .max(max)
    .transform((s) => s.replaceAll('\u0000', ''))
    .nullish();
const renduSchema = z
  .object({
    instance: z.string().min(1),
    conversation: z.uuid(),
    demandeLe: z.string().min(1),
    mot: texte(3000),
    reponse: texte(20_000),
    erreur: z.string().min(1).max(300).optional(),
  })
  .refine((r) => r.erreur ?? r.mot ?? r.reponse);

// Côté exécuteur : il lit les demandes en attente et rend le texte de Claude.
export function registerClaudeMailRunnerRoutes(
  app: FastifyInstance,
  {
    db,
    auth,
  }: { db: Database; auth: (request: FastifyRequest, reply: FastifyReply) => Promise<boolean> },
): void {
  app.get('/api/runner/mails-reponses', async (request, reply) => {
    if (!(await auth(request, reply))) return reply;
    const demandes = [];
    for (const instance of (await listInstances(db)).filter(aUneBoite))
      demandes.push(
        ...(await withInstance(db, instance.id, (tx) => demandesAClaude(tx, instance))),
      );
    return demandes;
  });
  app.post('/api/runner/mails-reponses', async (request, reply) => {
    if (!(await auth(request, reply))) return reply;
    const corps = renduSchema.safeParse(request.body);
    if (!corps.success) return reply.code(400).send({ error: 'Réponse invalide' });
    const { instance: slug, conversation, demandeLe, mot, reponse, erreur } = corps.data;
    const instance = await getInstanceBySlug(db, slug);
    if (!instance) return reply.code(404).send({ error: 'Instance inconnue' });
    const ok = await withInstance(db, instance.id, (tx) =>
      recevoirDeClaude(
        tx,
        conversation,
        demandeLe,
        erreur ? { erreur } : { mot: mot ?? null, reponse: reponse ?? null },
      ),
    );
    return { ok };
  });
}
