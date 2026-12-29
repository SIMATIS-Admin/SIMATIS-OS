import { cumul, lireSequence, sauverSequence, schemaSequence } from './sequence.js';
import {
  lireRoutineBrouillons,
  sauverRoutineBrouillons,
  schemaRoutineBrouillons,
} from './quotidienne.js';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import { ConnexionAbsente, type ConnexionDeps } from '../connexions/service.js';
import { EnvoiRefuse } from '../connecteurs/envoi-refuse.js';
import { GoogleError } from '../connecteurs/google/oauth.js';
import type { Database } from '../db.js';
import { withInstance } from '../db/context.js';
import { getInstanceBySlug } from '../instances/service.js';
import { canWriteReal } from '../propositions/service.js';
import {
  CampagneIntrouvable,
  CampagneInvalide,
  campagnesRecentes,
  reglageParDefaut,
  creerCampagneRelance,
  lireCampagne,
  tachesRelance,
} from './campagnes.js';
import { envoyerMailRelance } from './envoi-relance.js';
import { finaliserCampagne, modifierBrouillon } from './finalisation.js';
import {
  compterFroid,
  confirmerEpuises,
  contactsAConfirmer,
  creerCampagneFroid,
  echantillonFroid,
  garderContacts,
} from './froid.js';
import { rapprocherInstance } from './rapprochement.js';
import { creerCampagneReponse, reponseDeSujet } from './reponses.js';
import {
  abandonnerCampagnes,
  abandonnerCampagnesEnCours,
  CONSIGNE_MAX,
  demanderReformulation,
  demanderReformulations,
  relancerCampagne,
} from './redaction.js';
import {
  ajouterSignature,
  definirDefaut,
  imageSignature,
  listerSignatures,
  reglerObjectif,
  reglerSignature,
  remplacerImage,
  renommerSignature,
  SignatureIntrouvable,
  SignatureInvalide,
  supprimerSignature,
} from './signatures.js';
import { statsProspection } from './stats.js';

export type ProspectionRoutesDeps = { db: Database; connexionDeps: ConnexionDeps };

const imageSchema = z.object({
  typeMime: z.string().max(40),
  imageBase64: z.string().max(700_000),
});
const creationSchema = imageSchema.extend({ nom: z.string().max(200) });
const modificationSchema = z.object({
  nom: z.string().max(200).optional(),
  defaut: z.boolean().optional(),
  defautReponse: z.boolean().optional(),
  largeur: z.number().optional(),
  lien: z.string().max(500).nullable().optional(),
  alt: z.string().max(500).optional(),
});
const objectifSchema = z.object({ objectif: z.number() });
const reglageSchema = z.object({
  offre: z.enum(['vma', 'diagnostic', 'les-deux', 'kairos']),
  creneaux: z.boolean(),
  signatureId: z.uuid().nullable(),
  suivi: z.object({
    type: z.enum(['courte', 'longue', 'date']),
    date: z.string().max(10).optional(),
  }),
  touchesMax: z.number().int(),
  style: z.string().max(2000).optional(),
});
const campagneSchema = z.discriminatedUnion('mode', [
  z.object({
    mode: z.literal('relance'),
    tacheIds: z.array(z.uuid()).max(200),
    reglage: reglageSchema,
    liens: z.record(z.uuid(), z.uuid()).optional(),
  }),
  z.object({
    mode: z.literal('froid'),
    baseIds: z.array(z.uuid()).max(200),
    reglage: reglageSchema,
  }),
]);
const idsSchema = z.object({ ids: z.array(z.uuid()).max(500) });
const reformulationSchema = z.object({ consigne: z.string().max(CONSIGNE_MAX) });
// Sans `ids` : tous les mails de la campagne qui peuvent encore être reformulés.
const reformulationLotSchema = reformulationSchema.extend({
  ids: z.array(z.uuid()).min(1).max(500).optional(),
});
const finalisationSchema = z.object({
  mode: z.enum(['brouillons', 'envoi']).optional(),
  ids: z.array(z.uuid()).min(1).max(100).optional(),
});
const mailRelanceSchema = z.object({
  to: z.string().max(320),
  objet: z.string().max(300),
  corps: z.string().max(50_000),
  signatureId: z.uuid().nullable(),
  threadId: z.string().max(200).optional(),
  mode: z.enum(['brouillon', 'envoi']),
});
const brouillonSchema = z.object({
  objet: z.string().max(300).optional(),
  corps: z.string().max(50_000).optional(),
  etat: z.enum(['pret', 'ecarte']).optional(),
  suiviType: z.enum(['delai', 'citee', 'clos']).optional(),
  suiviDate: z.string().max(10).nullable().optional(),
});

export function registerProspectionRoutes(app: FastifyInstance, deps: ProspectionRoutesDeps): void {
  const { db, connexionDeps } = deps;

  const erreur = (e: unknown, reply: FastifyReply) => {
    if (e instanceof SignatureIntrouvable || e instanceof CampagneIntrouvable) {
      return reply.code(404).send({ error: e.message });
    }
    if (e instanceof SignatureInvalide || e instanceof CampagneInvalide) {
      return reply.code(400).send({ error: e.message });
    }
    throw e;
  };
  const invalide = (reply: FastifyReply, issue?: string) =>
    reply.code(400).send({ error: issue ?? 'Requête invalide' });

  // Résout l'instance du chemin, puis exécute `fn` dans son contexte (cloisonnement par Postgres).
  async function dansInstance<T>(
    slug: string,
    reply: FastifyReply,
    fn: Parameters<typeof withInstance<T>>[2],
  ) {
    const instance = await getInstanceBySlug(db, slug);
    if (!instance) return reply.code(404).send({ error: 'Instance inconnue' });
    try {
      return await withInstance(db, instance.id, fn);
    } catch (e) {
      return erreur(e, reply);
    }
  }

  app.get<{ Params: { slug: string } }>(
    '/api/i/:slug/prospection/routine',
    async (request, reply) => {
      const instance = await getInstanceBySlug(db, request.params.slug);
      if (!instance) return reply.code(404).send({ error: 'Instance inconnue' });
      return lireRoutineBrouillons(db, instance.id);
    },
  );
  app.put<{ Params: { slug: string }; Body: unknown }>(
    '/api/i/:slug/prospection/routine',
    async (request, reply) => {
      const instance = await getInstanceBySlug(db, request.params.slug);
      if (!instance) return reply.code(404).send({ error: 'Instance inconnue' });
      const r = schemaRoutineBrouillons.safeParse(request.body);
      if (!r.success) return reply.code(400).send({ error: 'Réglages invalides' });
      return sauverRoutineBrouillons(db, instance.id, r.data);
    },
  );

  app.get<{ Params: { slug: string } }>('/api/i/:slug/prospection', async (request, reply) => {
    const instance = await getInstanceBySlug(db, request.params.slug);
    if (!instance) return reply.code(404).send({ error: 'Instance inconnue' });
    return withInstance(db, instance.id, async (tx) => ({
      stats: await statsProspection(tx),
      signatures: await listerSignatures(tx),
      ...(await campagnesRecentes(tx)),
      froid: await compterFroid(tx),
      // « Valider et envoyer » n'est proposé que si les deux verrous sont ouverts.
      envoiPossible: canWriteReal(instance, connexionDeps.realWrites),
    }));
  });

  // Les délais entre les touches de la séquence à froid (J+4, J+9, J+15 par défaut).
  app.get<{ Params: { slug: string } }>(
    '/api/i/:slug/prospection/sequence',
    async (request, reply) => {
      const instance = await getInstanceBySlug(db, request.params.slug);
      if (!instance) return reply.code(404).send({ error: 'Instance inconnue' });
      const { delais } = await lireSequence(db, instance.id);
      return { delais, cumul: cumul(delais) };
    },
  );

  app.put<{ Params: { slug: string }; Body: unknown }>(
    '/api/i/:slug/prospection/sequence',
    async (request, reply) => {
      const instance = await getInstanceBySlug(db, request.params.slug);
      if (!instance) return reply.code(404).send({ error: 'Instance inconnue' });
      const p = schemaSequence.safeParse(request.body);
      if (!p.success)
        return invalide(reply, 'Délais invalides : de 1 à 60 jours, 5 touches au plus.');
      const { delais } = await sauverSequence(db, instance.id, p.data);
      return { delais, cumul: cumul(delais) };
    },
  );

  app.put<{ Params: { slug: string }; Body: unknown }>(
    '/api/i/:slug/prospection/objectif',
    (request, reply) => {
      const p = objectifSchema.safeParse(request.body);
      if (!p.success) return invalide(reply, "L'objectif doit être un nombre.");
      return dansInstance(request.params.slug, reply, async (tx) => {
        await reglerObjectif(tx, p.data.objectif);
        return { ok: true };
      });
    },
  );

  app.get<{ Params: { slug: string } }>('/api/i/:slug/prospection/signatures', (request, reply) =>
    dansInstance(request.params.slug, reply, (tx) => listerSignatures(tx)),
  );
  app.post<{ Params: { slug: string }; Body: unknown }>(
    '/api/i/:slug/prospection/signatures',
    async (request, reply) => {
      const p = creationSchema.safeParse(request.body);
      if (!p.success) return invalide(reply, p.error.issues[0]?.message);
      const s = await dansInstance(request.params.slug, reply, (tx) =>
        ajouterSignature(tx, p.data),
      );
      return reply.sent ? undefined : reply.code(201).send(s);
    },
  );

  app.patch<{ Params: { slug: string; id: string }; Body: unknown }>(
    '/api/i/:slug/prospection/signatures/:id',
    (request, reply) => {
      const p = modificationSchema.safeParse(request.body);
      if (!p.success) return invalide(reply, p.error.issues[0]?.message);
      return dansInstance(request.params.slug, reply, async (tx) => {
        const { id } = request.params;
        const { nom, defaut, defautReponse, largeur, lien, alt } = p.data;
        if (nom !== undefined) await renommerSignature(tx, id, nom);
        if (defaut !== undefined) await definirDefaut(tx, defaut ? id : null);
        if (defautReponse !== undefined)
          await definirDefaut(tx, defautReponse ? id : null, 'defautReponse');
        if (largeur !== undefined || lien !== undefined || alt !== undefined)
          await reglerSignature(tx, id, {
            ...(largeur === undefined ? {} : { largeur }),
            ...(lien === undefined ? {} : { lien }),
            ...(alt === undefined ? {} : { alt }),
          });
        return { ok: true };
      });
    },
  );

  app.put<{ Params: { slug: string; id: string }; Body: unknown }>(
    '/api/i/:slug/prospection/signatures/:id/image',
    (request, reply) => {
      const p = imageSchema.safeParse(request.body);
      if (!p.success) return invalide(reply, p.error.issues[0]?.message);
      return dansInstance(request.params.slug, reply, async (tx) => {
        await remplacerImage(tx, request.params.id, p.data);
        return { ok: true };
      });
    },
  );

  app.delete<{ Params: { slug: string; id: string } }>(
    '/api/i/:slug/prospection/signatures/:id',
    (request, reply) =>
      dansInstance(request.params.slug, reply, async (tx) => {
        await supprimerSignature(tx, request.params.id);
        return { ok: true };
      }),
  );

  app.get<{ Params: { slug: string }; Querystring: { nombre?: string; filtre?: string } }>(
    '/api/i/:slug/prospection/echantillon',
    (request, reply) => {
      const nombre = Math.min(100, Math.max(1, Number(request.query.nombre) || 30));
      const filtre = request.query.filtre?.slice(0, 80);
      return dansInstance(request.params.slug, reply, (tx) =>
        echantillonFroid(tx, { nombre, ...(filtre ? { filtre } : {}) }),
      );
    },
  );

  app.get<{ Params: { slug: string } }>('/api/i/:slug/prospection/epuises', (request, reply) =>
    dansInstance(request.params.slug, reply, (tx) => contactsAConfirmer(tx)),
  );
  for (const [chemin, action] of [
    ['confirmer', confirmerEpuises],
    ['garder', garderContacts],
  ] as const) {
    app.post<{ Params: { slug: string }; Body: unknown }>(
      `/api/i/:slug/prospection/epuises/${chemin}`,
      (request, reply) => {
        const p = idsSchema.safeParse(request.body);
        if (!p.success) return invalide(reply, p.error.issues[0]?.message);
        return dansInstance(request.params.slug, reply, async (tx) => ({
          modifies: await action(tx, p.data.ids),
        }));
      },
    );
  }

  // L'entrée de l'Inbox répond-elle à une campagne ? Et, si oui, brouillon de réponse.
  app.get<{ Params: { slug: string; sujetId: string } }>(
    '/api/i/:slug/prospection/reponses/:sujetId',
    (request, reply) =>
      dansInstance(request.params.slug, reply, async (tx) => ({
        reponse: await reponseDeSujet(tx, request.params.sujetId),
      })),
  );
  app.post<{ Params: { slug: string; sujetId: string } }>(
    '/api/i/:slug/prospection/reponses/:sujetId/rediger',
    (request, reply) =>
      dansInstance(request.params.slug, reply, (tx) =>
        // Signature : aucune, Marc signe lui-même ; l'offre n'a pas de rôle pour une réponse.
        creerCampagneReponse(tx, {
          sujetId: request.params.sujetId,
          reglage: { ...reglageParDefaut(), signatureId: null },
        }),
      ),
  );

  app.get<{ Params: { slug: string } }>(
    '/api/i/:slug/prospection/taches-relance',
    (request, reply) => dansInstance(request.params.slug, reply, (tx) => tachesRelance(tx)),
  );

  app.post<{ Params: { slug: string }; Body: unknown }>(
    '/api/i/:slug/prospection/campagnes',
    async (request, reply) => {
      const p = campagneSchema.safeParse(request.body);
      if (!p.success) return invalide(reply, p.error.issues[0]?.message);
      const donnees = p.data;
      const r = await dansInstance<{ campagneId: string; refusees: { raison: string }[] }>(
        request.params.slug,
        reply,
        (tx) =>
          donnees.mode === 'froid'
            ? creerCampagneFroid(tx, { baseIds: donnees.baseIds, reglage: donnees.reglage })
            : creerCampagneRelance(tx, {
                tacheIds: donnees.tacheIds,
                reglage: donnees.reglage,
                ...(donnees.liens ? { liens: donnees.liens } : {}),
              }),
      );
      return reply.sent ? undefined : reply.code(201).send(r);
    },
  );

  // Interrogée par l'écran d'attente : une campagne que l'exécuteur n'a pas prise passe en erreur.
  app.get<{ Params: { slug: string; id: string } }>(
    '/api/i/:slug/prospection/campagnes/:id',
    (request, reply) =>
      dansInstance(request.params.slug, reply, async (tx) => {
        await abandonnerCampagnes(tx);
        return lireCampagne(tx, request.params.id);
      }),
  );

  app.patch<{ Params: { slug: string; id: string; bid: string }; Body: unknown }>(
    '/api/i/:slug/prospection/campagnes/:id/brouillons/:bid',
    (request, reply) => {
      const p = brouillonSchema.safeParse(request.body);
      if (!p.success) return invalide(reply, p.error.issues[0]?.message);
      return dansInstance(request.params.slug, reply, (tx) =>
        modifierBrouillon(tx, request.params.bid, p.data),
      );
    },
  );

  app.post<{ Params: { slug: string; id: string; bid: string }; Body: unknown }>(
    '/api/i/:slug/prospection/campagnes/:id/brouillons/:bid/reformuler',
    (request, reply) => {
      const p = reformulationSchema.safeParse(request.body);
      if (!p.success) return invalide(reply, p.error.issues[0]?.message);
      return dansInstance(request.params.slug, reply, async (tx) => {
        await demanderReformulation(tx, request.params.id, request.params.bid, p.data.consigne);
        return { ok: true };
      });
    },
  );

  app.post<{ Params: { slug: string; id: string }; Body: unknown }>(
    '/api/i/:slug/prospection/campagnes/:id/reformuler',
    (request, reply) => {
      const p = reformulationLotSchema.safeParse(request.body);
      if (!p.success) return invalide(reply, p.error.issues[0]?.message);
      return dansInstance(request.params.slug, reply, async (tx) => ({
        reformules: await demanderReformulations(
          tx,
          request.params.id,
          p.data.consigne,
          p.data.ids,
        ),
      }));
    },
  );

  // Marc renonce à la campagne restée en cours (et aux autres campagnes inachevées).
  app.delete<{ Params: { slug: string } }>(
    '/api/i/:slug/prospection/campagnes-en-cours',
    (request, reply) =>
      dansInstance(request.params.slug, reply, async (tx) => ({
        abandonnees: await abandonnerCampagnesEnCours(tx),
      })),
  );

  app.delete<{ Params: { slug: string; id: string } }>(
    '/api/i/:slug/prospection/campagnes/:id',
    (request, reply) =>
      dansInstance(request.params.slug, reply, async (tx) => ({
        abandonnees: await abandonnerCampagnesEnCours(tx, request.params.id),
      })),
  );

  app.post<{ Params: { slug: string; id: string }; Body: unknown }>(
    '/api/i/:slug/prospection/campagnes/:id/finaliser',
    async (request, reply) => {
      const instance = await getInstanceBySlug(db, request.params.slug);
      if (!instance) return reply.code(404).send({ error: 'Instance inconnue' });
      const corps = finalisationSchema.safeParse(request.body ?? {});
      if (!corps.success) return invalide(reply, corps.error.issues[0]?.message);
      try {
        return await finaliserCampagne(db, instance, request.params.id, connexionDeps, {
          envoi: corps.data.mode === 'envoi',
          ids: corps.data.ids,
        });
      } catch (e) {
        return erreur(e, reply);
      }
    },
  );

  // Un mail d'une action de la séquence « À faire maintenant », avec la signature choisie.
  app.post<{ Params: { slug: string }; Body: unknown }>(
    '/api/i/:slug/prospection/mail-relance',
    async (request, reply) => {
      const instance = await getInstanceBySlug(db, request.params.slug);
      if (!instance) return reply.code(404).send({ error: 'Instance inconnue' });
      const p = mailRelanceSchema.safeParse(request.body);
      if (!p.success) return invalide(reply, p.error.issues[0]?.message);
      try {
        const { threadId, ...reste } = p.data;
        return await envoyerMailRelance(
          db,
          instance,
          { ...reste, ...(threadId ? { threadId } : {}) },
          connexionDeps,
        );
      } catch (e) {
        // Un refus net : rien n'est parti, et sa raison se lit à l'écran. Le reste laisse un doute.
        if (e instanceof ConnexionAbsente) return reply.code(409).send({ error: e.message });
        const net =
          (e instanceof EnvoiRefuse && e.suite !== 'verifier') ||
          (e instanceof GoogleError && e.status < 500 && e.status !== 408);
        if (net) return reply.code(424).send({ error: e.message });
        // Laissé tel quel, un délai dépassé chez Google (408) se lirait comme un refus.
        if (e instanceof GoogleError) return reply.code(502).send({ error: e.message });
        return erreur(e, reply);
      }
    },
  );

  app.post<{ Params: { slug: string; id: string } }>(
    '/api/i/:slug/prospection/campagnes/:id/relancer',
    (request, reply) =>
      dansInstance(request.params.slug, reply, async (tx) => {
        await relancerCampagne(tx, request.params.id);
        return { ok: true };
      }),
  );

  // Constate les envois faits depuis la messagerie (les brouillons que Marc a envoyés).
  app.post<{ Params: { slug: string } }>(
    '/api/i/:slug/prospection/rapprocher',
    async (request, reply) => {
      const instance = await getInstanceBySlug(db, request.params.slug);
      if (!instance) return reply.code(404).send({ error: 'Instance inconnue' });
      try {
        return { envoyes: await rapprocherInstance(db, instance, connexionDeps) };
      } catch {
        // La messagerie peut être indisponible : l'écran s'affiche quand même, sans mise à jour.
        return { envoyes: 0 };
      }
    },
  );

  app.get<{ Params: { slug: string; id: string } }>(
    '/api/i/:slug/prospection/signatures/:id/image',
    async (request, reply) => {
      const img = await dansInstance(request.params.slug, reply, (tx) =>
        imageSignature(tx, request.params.id),
      );
      if (reply.sent) return undefined;
      if (!img) return reply.code(404).send({ error: 'Signature introuvable.' });
      return reply
        .header('Content-Type', img.typeMime)
        .header('Cache-Control', 'private, no-cache')
        .header('X-Content-Type-Options', 'nosniff')
        .send(img.octets);
    },
  );
}
