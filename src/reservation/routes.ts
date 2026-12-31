import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Database } from '../db.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { getInstanceBySlug } from '../instances/service.js';
import { lireReservation, reglerReservation } from './passage.js';

type Requete = { Params: { slug: string }; Body: unknown };

const reglageSchema = z.object({ active: z.boolean() }).strict();

// L'interrupteur de la page de rendez-vous du site, et ce qu'elle propose en ce moment.
export function registerReservationRoutes(
  app: FastifyInstance,
  { db, siteRelie }: { db: Database; siteRelie: boolean },
): void {
  const lire = async (i: Instance) => {
    const r =
      siteRelie && i.type === 'propre' ? await withInstance(db, i.id, lireReservation) : null;
    return r ? { possible: true, active: r.active, ...r.etat } : { possible: false };
  };

  app.get<Requete>('/api/i/:slug/reservation', async (request, reply) => {
    const i = await getInstanceBySlug(db, request.params.slug);
    return i ? lire(i) : reply.code(404).send({ error: 'Instance inconnue' });
  });

  app.put<Requete>('/api/i/:slug/reservation', async (request, reply) => {
    const i = await getInstanceBySlug(db, request.params.slug);
    if (!i) return reply.code(404).send({ error: 'Instance inconnue' });
    const lu = reglageSchema.safeParse(request.body);
    if (!lu.success) return reply.code(400).send({ error: 'Réglage incomplet.' });
    if (!(await lire(i)).possible)
      return reply
        .code(400)
        .send({ error: 'La page de rendez-vous n’est pas reliée à cet espace.' });
    await withInstance(db, i.id, (tx) =>
      reglerReservation(tx, { reservationActive: lu.data.active }),
    );
    return lire(i);
  });
}
