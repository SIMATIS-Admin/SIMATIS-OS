import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  BranchementRefuse,
  brancherAgendaInfomaniak,
  revenirAgendaGoogle,
} from '../connexions/brancher.js';
import type { Database } from '../db.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { getInstanceBySlug } from '../instances/service.js';
import { agendaAJour, type AccesAgenda } from './acces.js';
import { manquants, passageEnCours } from './bascule.js';
import { ajouterAgendaGoogle, ChoixRefuse, confirmerPassage, suivreAgenda } from './choix.js';
import { listerAgendas } from './lecture.js';

export type AgendaDeps = AccesAgenda & {
  db: Database;
  // Un autre serveur que celui d'Infomaniak (essais).
  agendaServeur?: string | undefined;
};

type SlugParams = { Params: { slug: string }; Body: unknown };
type IdParams = { Params: { slug: string; id: string }; Body: unknown };

const compteSchema = z.object({
  identifiant: z.string().trim().min(1).max(320),
  motDePasse: z.string().trim().min(1).max(500),
});

const ajoutSchema = z.object({ identifiant: z.string().trim().min(1).max(200) });
const choixSchema = z.object({ suivi: z.boolean() }).strict();

const AUCUN: Awaited<ReturnType<typeof manquants>> = { de: 'google', n: 0, premiers: [] };

export function registerAgendaRoutes(
  app: FastifyInstance,
  { db, agendaServeur, ...acces }: AgendaDeps,
): void {
  const { secretsDir } = acces;
  const surInstance =
    <P extends SlugParams>(
      traiter: (i: Instance, request: FastifyRequest<P>, reply: FastifyReply) => unknown,
    ) =>
    async (request: FastifyRequest<P>, reply: FastifyReply) => {
      const instance = await getInstanceBySlug(db, (request.params as SlugParams['Params']).slug);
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

  const liste = async (i: Instance, force = false) => {
    const etat = await agendaAJour(db, i, acces, { force });
    if (etat.etat === 'non_configure')
      return { ...etat, agendas: [], manquants: AUCUN, passage: null };
    return withInstance(db, i.id, async (tx) => ({
      ...etat,
      agendas: await listerAgendas(tx),
      manquants: await manquants(tx, new Date()),
      passage: await passageEnCours(tx, new Date()),
    }));
  };
  const choisir = async (reply: FastifyReply, geste: () => Promise<unknown>) => {
    try {
      return await geste();
    } catch (erreur) {
      if (erreur instanceof ChoixRefuse) return reply.code(400).send({ error: erreur.message });
      throw erreur;
    }
  };

  app.get<SlugParams>(
    '/api/i/:slug/agendas',
    surInstance((i) => liste(i)),
  );
  app.post<SlugParams>(
    '/api/i/:slug/agendas',
    surInstance((i, request, reply) => {
      const lu = ajoutSchema.safeParse(request.body);
      if (!lu.success) return reply.code(400).send({ error: 'Identifiant manquant.' });
      return choisir(reply, async () => {
        await withInstance(db, i.id, (tx) => ajouterAgendaGoogle(tx, lu.data.identifiant));
        return liste(i, true);
      });
    }),
  );
  // Marc passe au nouvel agenda même s'il y manque des rendez-vous.
  app.post<SlugParams>(
    '/api/i/:slug/agendas/passage',
    surInstance(async (i) => {
      await withInstance(db, i.id, confirmerPassage);
      return liste(i, true);
    }),
  );
  app.patch<IdParams>(
    '/api/i/:slug/agendas/:id',
    surInstance<IdParams>((i, request, reply) => {
      const lu = choixSchema.safeParse(request.body);
      if (!lu.success) return reply.code(400).send({ error: 'Choix invalide.' });
      const { id } = request.params;
      return choisir(reply, async () => {
        const connu =
          z.uuid().safeParse(id).success &&
          (await withInstance(db, i.id, (tx) => suivreAgenda(tx, id, lu.data.suivi)));
        if (!connu) return reply.code(404).send({ error: 'Agenda inconnu.' });
        // Un mandat ne copie que ses agendas choisis : celui-ci est à lire, ou à oublier. Et ce choix
        // peut être celui qui manquait pour changer d'agenda.
        const attendu = await withInstance(db, i.id, (tx) => passageEnCours(tx, new Date()));
        return liste(i, i.type !== 'propre' || attendu !== null);
      });
    }),
  );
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
