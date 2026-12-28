import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Database } from '../db.js';
import { withInstance } from '../db/context.js';
import { getInstanceBySlug } from '../instances/service.js';
import { logEvent } from '../journal/service.js';
import { appliquer, CONVERSATIONS_MAX, remettre, type Avant } from './gestes.js';
import { boiteDe } from './passage.js';
import { PAS_CHEZ_GMAIL } from './reporter.js';

const SIMPLES = [
  'archiver',
  'boite',
  'corbeille',
  'restaurer',
  'spam',
  'pas_spam',
  'lu',
  'non_lu',
  'suivre',
  'ne_plus_suivre',
] as const;
const NOMS: Partial<Record<string, string>> = {
  archiver: 'archivés',
  boite: 'remis dans la boîte',
  corbeille: 'mis à la corbeille',
  restaurer: 'sortis de la corbeille',
  spam: 'signalés comme indésirables',
  pas_spam: 'sortis des indésirables',
  libeller: 'libellés',
  attente: 'mis en attente',
};
const libelles = z.array(z.uuid()).max(100).default([]);
const demandeSchema = z.object({ ids: z.array(z.uuid()).min(1).max(CONVERSATIONS_MAX) }).and(
  z.discriminatedUnion('geste', [
    z.object({ geste: z.enum(SIMPLES) }),
    z
      .object({ geste: z.literal('libeller'), ajouter: libelles, retirer: libelles })
      .refine((d) => d.ajouter.length + d.retirer.length > 0),
    z.object({
      geste: z.literal('attente'),
      jusqua: z.iso
        .datetime()
        .transform((d) => new Date(d))
        .refine((d) => d.getTime() > Date.now())
        .nullable(),
    }),
  ]),
);

const GARDER = 10 * 60_000;
const LOTS_MAX = 100;

export function registerGestesRoutes(app: FastifyInstance, { db }: { db: Database }): void {
  // De quoi annuler, le temps que l'écran le propose. Perdu au redémarrage : le geste, lui, reste.
  const lots = new Map<string, { instanceId: string; avant: Avant; jusqua: number }>();
  type Slug = { Params: { slug: string } };
  const surInstance =
    (
      faire: (
        instance: NonNullable<Awaited<ReturnType<typeof getInstanceBySlug>>>,
        body: unknown,
        reply: FastifyReply,
      ) => Promise<unknown>,
    ) =>
    async (request: FastifyRequest<Slug>, reply: FastifyReply) => {
      const instance = await getInstanceBySlug(db, request.params.slug);
      if (!instance) return reply.code(404).send({ error: 'Instance inconnue' });
      return faire(instance, request.body, reply);
    };

  app.post<Slug>(
    '/api/i/:slug/mails/gestes',
    surInstance(async (instance, body, reply) => {
      const demande = demandeSchema.safeParse(body);
      if (!demande.success) return reply.code(400).send({ error: 'Demande invalide' });
      const { ids, ...geste } = demande.data;
      const avant = await withInstance(db, instance.id, async (tx) => {
        const boite = await boiteDe(tx);
        if (boite?.fournisseur === 'gmail' && geste.geste !== 'attente') return 'gmail';
        const fait = await appliquer(tx, ids, geste, new Date());
        const n = fait.conversations.length;
        const nom = NOMS['jusqua' in geste && !geste.jusqua ? 'boite' : geste.geste];
        if (nom && n > 0)
          await logEvent(tx, {
            acteur: 'pilote',
            action: `Mails ${nom} : ${n} conversation${n > 1 ? 's' : ''}`,
          });
        return fait;
      });
      if (avant === 'gmail') return reply.code(409).send({ error: PAS_CHEZ_GMAIL });
      if (avant.conversations.length === 0)
        return reply.code(404).send({ error: 'Ces mails ne sont plus dans votre boîte.' });
      const lot = randomUUID();
      const maintenant = Date.now();
      for (const [cle, l] of lots)
        if (l.jusqua < maintenant || lots.size >= LOTS_MAX) lots.delete(cle);
      lots.set(lot, { instanceId: instance.id, avant, jusqua: maintenant + GARDER });
      return { lot, faits: avant.conversations.length };
    }),
  );

  app.post<Slug>(
    '/api/i/:slug/mails/gestes/annuler',
    surInstance(async (instance, body, reply) => {
      const demande = z.object({ lot: z.uuid() }).safeParse(body);
      if (!demande.success) return reply.code(400).send({ error: 'Demande invalide' });
      const lot = lots.get(demande.data.lot);
      if (!lot || lot.instanceId !== instance.id)
        return reply.code(410).send({ error: 'Ce geste ne peut plus être annulé.' });
      lots.delete(demande.data.lot);
      await withInstance(db, instance.id, (tx) => remettre(tx, lot.avant, new Date()));
      return reply.code(204).send();
    }),
  );
}
