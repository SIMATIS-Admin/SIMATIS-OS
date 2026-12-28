import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { ConnexionDeps } from '../connexions/service.js';
import type { Database } from '../db.js';
import type { Instance } from '../instances/schema.js';
import { getInstanceBySlug } from '../instances/service.js';
import { mettreEnAttente } from './attente.js';
import { corrigerSujet, type Correction } from './corriger.js';
import { LOT_MAX } from './lot.js';
import { ranger, remettre } from './ranger.js';
import { TYPES_SUJET, type TypeSujet } from './schema.js';
import { SujetRefuse } from './service.js';

const instant = z.iso.datetime({ offset: true }).transform((d) => new Date(d));
const titre = z.string().trim().min(1).max(300);
const ids = z.array(z.uuid()).min(1).max(LOT_MAX);

const correctionSchema = z
  .object({
    titre: titre.optional(),
    type: z
      .enum(TYPES_SUJET.filter((t): t is Exclude<TypeSujet, 'a_valider'> => t !== 'a_valider'))
      .optional(),
    contactId: z.uuid().nullable().optional(),
    entrepriseId: z.uuid().nullable().optional(),
    echeance: instant.nullable().optional(),
    suivi: z.boolean().optional(),
    ouverte: z.literal(true).optional(),
    brouillon: z.string().max(20_000).nullable().optional(),
    copiee: z.boolean().optional(),
  })
  .strict()
  .refine((c) => Object.keys(c).length > 0);

const attenteSchema = z.object({ ids, jusqua: instant.nullable() }).strict();

const rangementSchema = z
  .object({
    lignes: z
      .array(
        z.discriminatedUnion('rangement', [
          z
            .object({
              id: z.uuid(),
              rangement: z.literal('tache'),
              titre: titre.optional(),
              echeance: instant.nullable().optional(),
            })
            .strict(),
          z.object({ id: z.uuid(), rangement: z.literal('attente'), jusqua: instant }).strict(),
          z.object({ id: z.uuid(), rangement: z.enum(['sans_suite', 'fait', 'garder']) }).strict(),
        ]),
      )
      .min(1)
      .max(LOT_MAX),
  })
  .strict();

const remiseSchema = z.union([z.object({ ids }).strict(), z.object({ lot: z.uuid() }).strict()]);

export function registerInboxRoutes(
  app: FastifyInstance,
  { db, connexionDeps }: { db: Database; connexionDeps: ConnexionDeps },
): void {
  type Route = { Params: { slug: string; id: string }; Body: unknown };
  const sur =
    <T>(
      schema: z.ZodType<T>,
      invalide: string,
      faire: (instance: Instance, corps: T, id: string) => Promise<unknown>,
    ) =>
    async (request: FastifyRequest<Route>, reply: FastifyReply) => {
      const instance = await getInstanceBySlug(db, request.params.slug);
      if (!instance) return reply.code(404).send({ error: 'Instance inconnue' });
      const corps = schema.safeParse(request.body);
      if (!corps.success) return reply.code(400).send({ error: invalide });
      try {
        const rendu = await faire(instance, corps.data, request.params.id);
        return rendu ?? reply.code(404).send({ error: 'Entrée introuvable dans cet espace.' });
      } catch (error) {
        if (error instanceof SujetRefuse) return reply.code(409).send({ error: error.message });
        throw error;
      }
    };

  app.patch<Route>(
    '/api/i/:slug/sujets/:id/corriger',
    sur(correctionSchema, 'Correction invalide', async (i, corps: Correction, id) =>
      z.uuid().safeParse(id).success ? corrigerSujet(db, i, id, corps) : null,
    ),
  );
  app.post<Route>(
    '/api/i/:slug/inbox/attente',
    sur(attenteSchema, 'Mise en attente invalide', (i, c) =>
      mettreEnAttente(db, i, c.ids, c.jusqua),
    ),
  );
  app.post<Route>(
    '/api/i/:slug/inbox/ranger',
    sur(rangementSchema, 'Rangement invalide', (i, c) => ranger(db, i, c.lignes, connexionDeps)),
  );
  app.post<Route>(
    '/api/i/:slug/inbox/remettre',
    sur(remiseSchema, 'Remise invalide', (i, c) => remettre(db, i, c)),
  );
}
