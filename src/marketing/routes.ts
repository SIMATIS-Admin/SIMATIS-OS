import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { ConnexionDeps } from '../connexions/service.js';
import { ChangementInvalide } from '../crm/pipeline.js';
import type { Database } from '../db.js';
import type { Instance } from '../instances/schema.js';
import { getInstanceBySlug } from '../instances/service.js';
import { DejaEnCours } from '../routines/service.js';
import { marketingActif } from './actif.js';
import { contenuPlanSchema, jourSchema, visuelSchema } from './contenu.js';
import { lirePhoto, poserPhoto } from './photos.js';
import {
  envoyerAuRadar,
  noterReaction,
  reactionSchema,
  retirerReaction,
  vueRetombees,
} from './retombees.js';
import { appliquerRetouche, demanderRetouche, ecarterRetouche } from './retouches.js';
import {
  adopterBrouillon,
  demanderPreparation,
  ecarterBrouillon,
  importerPublication,
  JourPris,
  MarketingRefuse,
  modifierPublication,
  sauverPlan,
  vueMarketing,
} from './service.js';

type Slug = { Params: { slug: string } };
type ParId = { Params: { slug: string; id: string } };
type ParJour = { Params: { slug: string; jour: string } };

const texte = z.string().trim().min(1).max(3000);
const changement = z.object({
  texte: texte.optional(),
  publiee: z.boolean().optional(),
  validee: z.boolean().optional(),
  visuel: visuelSchema.optional(),
});
const photo = z.object({ typeMime: z.string(), imageBase64: z.string().min(1) });
const importe = z.object({ texte, remplacer: z.boolean().optional() });
const identifiant = z.uuid();
const genre = z.object({ genre: z.enum(['raccourcir', 'direct', 'autre']) });
const preparation = z.object({
  semaine: jourSchema.optional(),
  plan: z.boolean().optional(),
  auto: z.boolean().optional(),
});

export function registerMarketingRoutes(
  app: FastifyInstance,
  { db, connexionDeps }: { db: Database; connexionDeps: ConnexionDeps },
): void {
  const surMarketing =
    <R extends Slug>(handler: (i: Instance, request: FastifyRequest<R>) => Promise<unknown>) =>
    async (request: FastifyRequest<R>, reply: FastifyReply) => {
      const instance = await getInstanceBySlug(db, (request.params as Slug['Params']).slug);
      if (!instance || !marketingActif(instance))
        return reply.code(404).send({ error: 'Pas de marketing dans cette instance' });
      try {
        return await handler(instance, request);
      } catch (error) {
        if (error instanceof DejaEnCours) return reply.code(409).send({ error: error.message });
        if (error instanceof JourPris) return reply.code(409).send({ error: error.message });
        if (error instanceof ChangementInvalide)
          return reply.code(400).send({ error: error.message });
        if (error instanceof MarketingRefuse) return reply.code(400).send({ error: error.message });
        if (error instanceof z.ZodError) return reply.code(400).send({ error: 'Demande invalide' });
        throw error;
      }
    };

  const racine = '/api/i/:slug/marketing';
  app.get<Slug>(
    `${racine}/retombees`,
    surMarketing<Slug>((i) => vueRetombees(db, i)),
  );
  app.post<Slug>(
    `${racine}/reactions`,
    surMarketing<Slug>((i, r) => noterReaction(db, i, reactionSchema.parse(r.body))),
  );
  app.delete<ParId>(
    `${racine}/reactions/:id`,
    surMarketing<ParId>((i, r) => retirerReaction(db, i, identifiant.parse(r.params.id))),
  );
  app.post<ParId>(
    `${racine}/reactions/:id/radar`,
    surMarketing<ParId>((i, r) =>
      envoyerAuRadar(db, i, identifiant.parse(r.params.id), connexionDeps),
    ),
  );
  app.get<Slug & { Querystring: { semaine?: string } }>(
    racine,
    surMarketing<Slug & { Querystring: { semaine?: string } }>((i, r) =>
      vueMarketing(db, i, jourSchema.optional().parse(r.query.semaine)),
    ),
  );
  app.post<Slug>(
    `${racine}/preparer`,
    surMarketing<Slug>((i, r) => demanderPreparation(db, i, preparation.parse(r.body))),
  );
  app.put<Slug>(
    `${racine}/plan`,
    surMarketing<Slug>((i, r) => sauverPlan(db, i, contenuPlanSchema.parse(r.body))),
  );
  app.post<Slug>(
    `${racine}/plan/adopter`,
    surMarketing<Slug>((i) => adopterBrouillon(db, i)),
  );
  app.delete<Slug>(
    `${racine}/plan/brouillon`,
    surMarketing<Slug>((i) => ecarterBrouillon(db, i)),
  );
  app.patch<ParId>(
    `${racine}/publications/:id`,
    surMarketing<ParId>((i, r) =>
      modifierPublication(db, i, identifiant.parse(r.params.id), changement.parse(r.body)),
    ),
  );
  // 5 Mo de photo, soit environ 7 Mo une fois encodée.
  app.put<ParId>(
    `${racine}/publications/:id/photo`,
    { bodyLimit: 7_500_000 },
    surMarketing<ParId>((i, r) =>
      poserPhoto(db, i, identifiant.parse(r.params.id), photo.parse(r.body)),
    ),
  );
  app.get<ParId>(`${racine}/publications/:id/photo`, async (request, reply) => {
    const instance = await getInstanceBySlug(db, request.params.slug);
    const id = identifiant.safeParse(request.params.id);
    const image =
      instance && marketingActif(instance) && id.success
        ? await lirePhoto(db, instance, id.data)
        : null;
    if (!image) return reply.code(404).send({ error: 'Pas de photo' });
    return reply
      .header('content-type', image.typeMime)
      .header('x-content-type-options', 'nosniff')
      .send(image.octets);
  });
  app.post<ParId>(
    `${racine}/publications/:id/retouche`,
    surMarketing<ParId>((i, r) =>
      demanderRetouche(db, i, identifiant.parse(r.params.id), genre.parse(r.body).genre),
    ),
  );
  app.post<ParId>(
    `${racine}/publications/:id/retouche/appliquer`,
    surMarketing<ParId>((i, r) => appliquerRetouche(db, i, identifiant.parse(r.params.id))),
  );
  app.delete<ParId>(
    `${racine}/publications/:id/retouche`,
    surMarketing<ParId>((i, r) => ecarterRetouche(db, i, identifiant.parse(r.params.id))),
  );
  app.put<ParJour>(
    `${racine}/publications/:jour/import`,
    surMarketing<ParJour>((i, r) => {
      const corps = importe.parse(r.body);
      return importerPublication(
        db,
        i,
        jourSchema.parse(r.params.jour),
        corps.texte,
        corps.remplacer === true,
      );
    }),
  );
}
