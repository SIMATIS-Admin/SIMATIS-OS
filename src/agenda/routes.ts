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
import { taireErreurs } from '../messages/erreurs.js';
import { accesDe, agendaAJour, type AccesAgenda } from './acces.js';
import { manquants, passageEnCours } from './bascule.js';
import {
  ajouterAgendaGoogle,
  ChoixRefuse,
  confirmerPassage,
  creerAgendaOs,
  garderAgenda,
  reglerAgenda,
  suivreAgenda,
} from './choix.js';
import { listerAgendas } from './lecture.js';
import { relierLien } from './lien.js';
import { PanneAgenda } from './panne.js';
import { registerEvenementsRoutes } from './routes-evenements.js';

export type AgendaDeps = AccesAgenda & {
  db: Database;
  // Un autre serveur que celui d'Infomaniak (essais).
  agendaServeur?: string | undefined;
  realWrites?: boolean;
  // Le prénom de Marc dans les titres de ses créneaux (« B - Marc »).
  prenom?: string;
  // Son entreprise, dans le nom des visios (« V - Client x Hôte »).
  hote?: string;
};

type SlugParams = { Params: { slug: string }; Body: unknown };
type IdParams = { Params: { slug: string; id: string }; Body: unknown };

const compteSchema = z.object({
  identifiant: z.string().trim().min(1).max(320),
  motDePasse: z.string().trim().min(1).max(500),
});

const couleurSchema = z.string().regex(/^#[\da-f]{6}$/i);
const nomSchema = z.string().trim().max(100);
const ajoutSchema = z.union([
  z.object({ identifiant: z.string().trim().min(1).max(200) }).strict(),
  z.object({ lien: z.string().trim().min(1).max(2000), nom: nomSchema.optional() }).strict(),
  z
    .object({
      genre: z.enum(['simple', 'salle']),
      nom: nomSchema.min(1),
      couleur: couleurSchema.optional(),
    })
    .strict(),
  z.object({ genre: z.literal('feries'), alsaceMoselle: z.boolean() }).strict(),
]);
const choixSchema = z
  .object({
    suivi: z.boolean(),
    affiche: z.boolean(),
    nom: nomSchema,
    couleur: couleurSchema,
  })
  .partial()
  .strict()
  .refine((c) => Object.keys(c).length > 0);

const AUCUN: Awaited<ReturnType<typeof manquants>> = { de: 'google', n: 0, premiers: [] };

export type SurInstance = <P extends SlugParams>(
  traiter: (i: Instance, request: FastifyRequest<P>, reply: FastifyReply) => unknown,
) => (request: FastifyRequest<P>, reply: FastifyReply) => Promise<unknown>;

export function registerAgendaRoutes(racine: FastifyInstance, deps: AgendaDeps): void {
  void racine.register((app, _options, pret) => {
    taireErreurs(app);
    routes(app, deps);
    pret();
  });
}

function routes(app: FastifyInstance, deps: AgendaDeps): void {
  const { db, agendaServeur, secretsDir } = deps;
  const acces = accesDe(deps);
  const surInstance: SurInstance = (traiter) => async (request, reply) => {
    const instance = await getInstanceBySlug(db, (request.params as SlugParams['Params']).slug);
    if (!instance) return reply.code(404).send({ error: 'Instance inconnue' });
    return traiter(instance, request, reply);
  };
  registerEvenementsRoutes(app, deps, surInstance);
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
      return {
        ...etat,
        agendas: await withInstance(db, i.id, listerAgendas),
        manquants: AUCUN,
        passage: null,
      };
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
      if (erreur instanceof ChoixRefuse || erreur instanceof PanneAgenda)
        return reply.code(400).send({ error: erreur.message });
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
      if (!lu.success) return reply.code(400).send({ error: 'Agenda à compléter.' });
      const { data } = lu;
      return choisir(reply, async () => {
        if ('identifiant' in data) {
          await withInstance(db, i.id, (tx) => ajouterAgendaGoogle(tx, data.identifiant));
          return liste(i, true);
        }
        const id =
          'lien' in data
            ? await relierLien(db, i, data, { telecharger: deps.telecharger })
            : await withInstance(db, i.id, (tx) => creerAgendaOs(tx, data));
        return { ...(await liste(i)), id };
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
          (await withInstance(db, i.id, async (tx) => {
            const { suivi, ...reglages } = lu.data;
            return (
              (suivi === undefined || (await suivreAgenda(tx, id, suivi))) &&
              (Object.keys(reglages).length === 0 || (await reglerAgenda(tx, id, reglages)))
            );
          }));
        if (!connu) return reply.code(404).send({ error: 'Agenda inconnu.' });
        if (lu.data.suivi === undefined) return liste(i);
        // Un mandat ne copie que ses agendas choisis : celui-ci est à lire, ou à oublier. Et ce choix
        // peut être celui qui manquait pour changer d'agenda.
        const attendu = await withInstance(db, i.id, (tx) => passageEnCours(tx, new Date()));
        return liste(i, i.type !== 'propre' || attendu !== null);
      });
    }),
  );
  const garder = (present: boolean) =>
    surInstance<IdParams>((i, request, reply) =>
      choisir(reply, async () => {
        const { id } = request.params;
        const connu =
          z.uuid().safeParse(id).success &&
          (await withInstance(db, i.id, (tx) => garderAgenda(tx, id, present)));
        return connu ? liste(i) : reply.code(404).send({ error: 'Agenda inconnu.' });
      }),
    );
  app.delete<IdParams>('/api/i/:slug/agendas/:id', garder(false));
  app.post<IdParams>('/api/i/:slug/agendas/:id/retour', garder(true));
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
