import { and, desc, eq, gte, isNotNull, isNull, lte, ne } from 'drizzle-orm';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { lireEvenement } from '../agenda/lecture.js';
import { assurerRdv } from '../conversion/rdv.js';
import { rendezVous } from '../crm/schema.js';
import { currentInstance } from '../db/columns.js';
import type { Database } from '../db.js';
import { withInstance } from '../db/context.js';
import { getInstanceBySlug, listInstances } from '../instances/service.js';
import { logEvent } from '../journal/service.js';
import {
  assemblerTranscript,
  clore,
  creerRendezVousLibre,
  listerEnregistrements,
  modifierSession,
  supprimerSession,
  cloturerAbandonnees,
  FusionImpossible,
  fusionnerSession,
  marquerVu,
  garderTranscriptDansRdv,
  lireSession,
  ouvrirSession,
  poserTexte,
  recevoirMorceau,
  SessionCloseErreur,
  visiosCandidates,
  tropCourt,
} from './enregistrement.js';
import { finirCloses, finirSession } from './rangement.js';
import { recevoirSigne } from './pilotage.js';
import { rattacher } from './rattachement.js';
import { RESUME_MAX } from './resume.js';
import { enregistrementsVisio, morceauxVisio, PISTES } from './schema.js';

// Un morceau d'environ 30 s en webm/opus pèse une centaine de Ko : au-delà, c'est une erreur.
export const MORCEAU_MAX = 5_000_000;
const AVANT_MS = 4 * 3_600_000;
const APRES_MS = 2 * 3_600_000;
const PAR_PASSAGE = 10;

const pisteSchema = z.enum(PISTES);
const rangSchema = z.coerce.number().int().min(0).max(10_000);
const texteSchema = z.object({ texte: z.string().max(20_000), debutMs: z.number().int().min(0) });

type SlugParams = { slug: string };
type SessionParams = SlugParams & { id: string };

// Interface de la capture (bouton du navigateur, plus tard appli à part) : elle ne connaît que ces
// routes, jamais les tables.
export function registerEnregistrementRoutes(
  app: FastifyInstance,
  {
    db,
    relecture = false,
    prenom = 'Marc',
  }: { db: Database; relecture?: boolean; prenom?: string | undefined },
): void {
  // Le son arrive tel quel dans le corps de la requête.
  app.addContentTypeParser(
    /^audio\//,
    { parseAs: 'buffer', bodyLimit: MORCEAU_MAX },
    (_r, body, done) => done(null, body),
  );

  async function instanceDe(slug: string, reply: FastifyReply) {
    const instance = await getInstanceBySlug(db, slug);
    if (!instance) void reply.code(404).send({ error: 'Instance inconnue' });
    return instance;
  }

  app.get<{ Params: SlugParams }>('/api/i/:slug/visio/rendez-vous', async (request, reply) => {
    const instance = await instanceDe(request.params.slug, reply);
    if (!instance) return reply;
    const maintenant = Date.now();
    return withInstance(db, instance.id, async (tx) =>
      (
        await tx
          .select()
          .from(rendezVous)
          .where(
            and(
              eq(rendezVous.instanceId, currentInstance),
              ne(rendezVous.statut, 'ignore'),
              gte(rendezVous.debut, new Date(maintenant - AVANT_MS)),
              lte(rendezVous.debut, new Date(maintenant + APRES_MS)),
            ),
          )
          .orderBy(rendezVous.debut)
      ).map((r) => ({
        id: r.eventId,
        titre: r.titre,
        debut: r.debut,
        fin: r.fin,
        lienVisio: r.lienVisio,
      })),
    );
  });

  app.post<{ Params: SlugParams; Body: unknown }>(
    '/api/i/:slug/visio/sessions',
    async (request, reply) => {
      const instance = await instanceDe(request.params.slug, reply);
      if (!instance) return reply;
      // Sans rendez-vous : un enregistrement libre, l'OS crée le rendez-vous.
      const parsed = z
        .object({ rdvId: z.string().min(1).max(300).optional() })
        .safeParse(request.body);
      if (!parsed.success) return reply.code(400).send({ error: 'Rendez-vous invalide' });
      const session = await withInstance(db, instance.id, async (tx) => {
        if (parsed.data.rdvId === undefined) {
          return ouvrirSession(tx, await creerRendezVousLibre(tx));
        }
        const [r] = await tx
          .select({ id: rendezVous.id })
          .from(rendezVous)
          .where(
            and(
              eq(rendezVous.instanceId, currentInstance),
              eq(rendezVous.eventId, parsed.data.rdvId),
            ),
          );
        if (r) return ouvrirSession(tx, r.id);
        // Refusé, l'enregistrement resterait sur le Mac : sa fiche se crée ici.
        return (await lireEvenement(tx, parsed.data.rdvId))
          ? ouvrirSession(tx, await assurerRdv(tx, parsed.data.rdvId))
          : null;
      });
      if (!session) return reply.code(404).send({ error: 'Rendez-vous introuvable' });
      return reply.code(201).send(session);
    },
  );

  app.get<{ Params: SlugParams }>('/api/i/:slug/visio/enregistrements', async (request, reply) => {
    const instance = await instanceDe(request.params.slug, reply);
    if (!instance) return reply;
    return withInstance(db, instance.id, (tx) => listerEnregistrements(tx));
  });

  app.put<{ Params: SessionParams & { piste: string; rang: string }; Body: unknown }>(
    '/api/i/:slug/visio/sessions/:id/morceaux/:piste/:rang',
    { bodyLimit: MORCEAU_MAX },
    async (request, reply) => {
      const instance = await instanceDe(request.params.slug, reply);
      if (!instance) return reply;
      const piste = pisteSchema.safeParse(request.params.piste);
      const rang = rangSchema.safeParse(request.params.rang);
      if (!piste.success || !rang.success)
        return reply.code(400).send({ error: 'Morceau invalide' });
      const brut = Buffer.isBuffer(request.body) ? request.body : null;
      const json = brut ? null : texteSchema.safeParse(request.body);
      if (json && !json.success) return reply.code(400).send({ error: 'Morceau invalide' });
      const debutMs = brut
        ? Number(request.headers['x-debut-ms'] ?? 0)
        : (json?.data?.debutMs ?? 0);
      if (!Number.isInteger(debutMs) || debutMs < 0) {
        return reply.code(400).send({ error: 'Début du morceau invalide' });
      }
      try {
        const existe = await withInstance(db, instance.id, async (tx) => {
          if (!(await lireSession(tx, request.params.id))) return false;
          await recevoirMorceau(tx, request.params.id, {
            piste: piste.data,
            rang: rang.data,
            debutMs,
            ...(brut
              ? { audio: brut, mime: String(request.headers['content-type'] ?? 'audio/webm') }
              : { texte: json?.data?.texte ?? '' }),
          });
          return true;
        });
        if (!existe) return reply.code(404).send({ error: 'Session introuvable' });
      } catch (e) {
        if (e instanceof SessionCloseErreur) return reply.code(409).send({ error: e.message });
        throw e;
      }
      return reply.code(204).send();
    },
  );

  const signeSchema = z.object({
    enPause: z.boolean(),
    secondes: z.number().int().min(0).max(864_000),
  });
  app.post<{ Params: SessionParams; Body: unknown }>(
    '/api/i/:slug/visio/sessions/:id/signe',
    async (request, reply) => {
      const instance = await instanceDe(request.params.slug, reply);
      if (!instance) return reply;
      const signe = signeSchema.safeParse(request.body);
      if (!signe.success) return reply.code(400).send({ error: 'Signe invalide' });
      const recu = await withInstance(db, instance.id, (tx) =>
        recevoirSigne(tx, request.params.id, signe.data),
      );
      return recu ?? reply.code(404).send({ error: 'Session introuvable' });
    },
  );

  app.post<{ Params: SessionParams }>(
    '/api/i/:slug/visio/sessions/:id/fin',
    async (request, reply) => {
      const instance = await instanceDe(request.params.slug, reply);
      if (!instance) return reply;
      const session = await withInstance(db, instance.id, async (tx) => {
        if (!(await lireSession(tx, request.params.id))) return null;
        await clore(tx, request.params.id);
        await finirSession(tx, request.params.id, { instance, prenom, relire: relecture });
        return lireSession(tx, request.params.id);
      });
      if (!session) return reply.code(404).send({ error: 'Session introuvable' });
      return { statut: session.statut };
    },
  );

  app.post<{ Params: SessionParams }>(
    '/api/i/:slug/visio/sessions/:id/relecture',
    async (request, reply) => {
      if (!relecture) return reply.code(503).send({ error: 'La relecture IA n’est pas activée.' });
      const instance = await instanceDe(request.params.slug, reply);
      if (!instance) return reply;
      const session = await withInstance(db, instance.id, async (tx) => {
        const s = await lireSession(tx, request.params.id);
        if (!s || s.statut !== 'transcrit') return null;
        if (s.relecture?.etat === 'en_cours' || s.relecture?.etat === 'attente') return s;
        await tx
          .update(enregistrementsVisio)
          .set({ transcriptBrut: s.transcriptBrut ?? s.transcript, relecture: { etat: 'attente' } })
          .where(eq(enregistrementsVisio.id, s.id));
        return lireSession(tx, s.id);
      });
      return session
        ? resume(session)
        : reply.code(409).send({ error: 'Terminez la transcription avant la relecture.' });
    },
  );

  app.get<{ Params: SessionParams }>('/api/i/:slug/visio/sessions/:id', async (request, reply) => {
    const instance = await instanceDe(request.params.slug, reply);
    if (!instance) return reply;
    const session = await withInstance(db, instance.id, (tx) => lireSession(tx, request.params.id));
    if (!session) return reply.code(404).send({ error: 'Session introuvable' });
    return resume(session);
  });

  app.delete<{ Params: SessionParams }>(
    '/api/i/:slug/visio/sessions/:id',
    async (request, reply) => {
      const instance = await instanceDe(request.params.slug, reply);
      if (!instance) return reply;
      const fait = await withInstance(db, instance.id, (tx) =>
        supprimerSession(tx, request.params.id),
      );
      return fait ? reply.code(204).send() : reply.code(404).send({ error: 'Session introuvable' });
    },
  );

  const modification = z
    .object({
      transcript: z.string().max(500_000).optional(),
      resume: z.string().max(RESUME_MAX).optional(),
      // Identifiant (eventId) du rendez-vous auquel rattacher l'enregistrement.
      rdvId: z.string().min(1).max(300).optional(),
    })
    .strict();
  app.patch<{ Params: SessionParams; Body: unknown }>(
    '/api/i/:slug/visio/sessions/:id',
    async (request, reply) => {
      const instance = await instanceDe(request.params.slug, reply);
      if (!instance) return reply;
      const parsed = modification.safeParse(request.body);
      if (!parsed.success) return reply.code(400).send({ error: 'Modification invalide' });
      const { rdvId, ...modifs } = parsed.data;
      const rattache = await withInstance(db, instance.id, async (tx) => {
        if (rdvId === undefined) return undefined;
        return rattacher(tx, instance, request.params.id, rdvId);
      });
      if (rattache === null) {
        return reply.code(404).send({ error: 'Session ou rendez-vous introuvable' });
      }
      const session = await withInstance(db, instance.id, async (tx) =>
        (await modifierSession(tx, request.params.id, modifs))
          ? lireSession(tx, request.params.id)
          : null,
      );
      if (!session) return reply.code(404).send({ error: 'Session introuvable' });
      return { ...resume(session), ...(rattache ? { rdvId: rattache.rdvId } : {}) };
    },
  );

  // Fusion avec un rendez-vous existant : le contenu passe dans le rendez-vous, l'enregistrement disparaît.
  app.post<{ Params: SessionParams; Body: unknown }>(
    '/api/i/:slug/visio/sessions/:id/fusion',
    async (request, reply) => {
      const instance = await instanceDe(request.params.slug, reply);
      if (!instance) return reply;
      const parsed = z
        .object({ rdvId: z.string().min(1).max(300) })
        .strict()
        .safeParse(request.body);
      if (!parsed.success) return reply.code(400).send({ error: 'Rendez-vous invalide' });
      try {
        const r = await withInstance(db, instance.id, (tx) =>
          fusionnerSession(tx, request.params.id, parsed.data.rdvId),
        );
        return r ?? reply.code(404).send({ error: 'Session ou rendez-vous introuvable' });
      } catch (e) {
        if (e instanceof FusionImpossible) return reply.code(409).send({ error: e.message });
        throw e;
      }
    },
  );

  // Marc a vu l'enregistrement : il quitte les « à revoir » du cockpit pour l'archive.
  app.post<{ Params: SessionParams }>(
    '/api/i/:slug/visio/sessions/:id/vu',
    async (request, reply) => {
      const instance = await instanceDe(request.params.slug, reply);
      if (!instance) return reply;
      const fait = await withInstance(db, instance.id, (tx) => marquerVu(tx, request.params.id));
      return fait ? reply.code(204).send() : reply.code(404).send({ error: 'Session introuvable' });
    },
  );

  // Les visios de l'agenda auxquelles relier un enregistrement, de la plus proche à la plus lointaine.
  app.get<{ Params: SessionParams }>(
    '/api/i/:slug/visio/sessions/:id/candidates',
    async (request, reply) => {
      const instance = await instanceDe(request.params.slug, reply);
      if (!instance) return reply;
      const liste = await withInstance(db, instance.id, (tx) =>
        visiosCandidates(tx, request.params.id),
      );
      return liste ?? reply.code(404).send({ error: 'Session introuvable' });
    },
  );

  // Marc garde le transcript dans le rendez-vous de l'enregistrement.
  app.post<{ Params: SessionParams }>(
    '/api/i/:slug/visio/sessions/:id/transcript-rdv',
    async (request, reply) => {
      const instance = await instanceDe(request.params.slug, reply);
      if (!instance) return reply;
      const fait = await withInstance(db, instance.id, (tx) =>
        garderTranscriptDansRdv(tx, request.params.id),
      );
      return fait
        ? { ok: true }
        : reply.code(404).send({ error: 'Session introuvable ou sans transcript' });
    },
  );

  // Dernière session d'un rendez-vous : la fiche y retrouve le transcript après un rechargement.
  app.get<{ Params: SlugParams & { rdvId: string } }>(
    '/api/i/:slug/visio/rendez-vous/:rdvId/session',
    async (request, reply) => {
      const instance = await instanceDe(request.params.slug, reply);
      if (!instance) return reply;
      const session = await withInstance(db, instance.id, async (tx) => {
        const [r] = await tx
          .select({ id: enregistrementsVisio.id })
          .from(enregistrementsVisio)
          .innerJoin(rendezVous, eq(rendezVous.id, enregistrementsVisio.rendezVousId))
          .where(
            and(
              eq(enregistrementsVisio.instanceId, currentInstance),
              eq(rendezVous.eventId, request.params.rdvId),
            ),
          )
          .orderBy(desc(enregistrementsVisio.debutAt))
          .limit(1);
        return r ? lireSession(tx, r.id) : null;
      });
      return session ? resume(session) : reply.code(404).send({ error: 'Aucune session' });
    },
  );
}

const resume = (s: NonNullable<Awaited<ReturnType<typeof lireSession>>>) => ({
  id: s.id,
  relecture: s.relecture,
  transcriptBrut: s.transcriptBrut,
  statut: s.statut,
  debutAt: s.debutAt,
  // Tant que la session n'est pas finalisée : le texte déjà transcrit, pour l'affichage en direct.
  transcript: s.transcript ?? (assemblerTranscript(s.morceaux) || null),
  resume: s.resume,
  // Le compte rendu du rendez-vous contient ce résumé, tel quel.
  range: s.texteRange !== null && s.texteRange === s.resume,
  // Rien à rédiger : il n'a duré qu'un instant.
  court: s.statut === 'transcrit' && !s.libre && tropCourt(s),
  morceaux: s.morceaux.length,
  transcrits: s.morceaux.filter((m) => m.texte !== null).length,
});

// Interface de l'exécuteur du poste : il lit les morceaux à transcrire et rend leur texte.
export function registerTranscriptionRunnerRoutes(
  app: FastifyInstance,
  {
    db,
    auth,
    relecture = false,
    prenom = 'Marc',
  }: {
    db: Database;
    relecture?: boolean;
    prenom?: string | undefined;
    auth: (request: FastifyRequest, reply: FastifyReply) => Promise<boolean>;
  },
): void {
  app.get('/api/runner/transcriptions', async (request, reply) => {
    if (!(await auth(request, reply))) return reply;
    const out = [];
    for (const instance of await listInstances(db)) {
      const rows = await withInstance(db, instance.id, async (tx) => {
        await cloturerAbandonnees(tx, new Date());
        await finirCloses(tx, { instance, prenom, relire: relecture });
        return tx
          .select({
            enregistrementId: morceauxVisio.enregistrementId,
            piste: morceauxVisio.piste,
            rang: morceauxVisio.rang,
            mime: morceauxVisio.mime,
            audio: morceauxVisio.audio,
          })
          .from(morceauxVisio)
          .where(
            and(
              eq(morceauxVisio.instanceId, currentInstance),
              isNotNull(morceauxVisio.audio),
              isNull(morceauxVisio.texte),
            ),
          )
          .orderBy(morceauxVisio.createdAt)
          .limit(PAR_PASSAGE);
      });
      for (const m of rows) {
        out.push({
          instance: instance.slug,
          enregistrementId: m.enregistrementId,
          piste: m.piste,
          rang: m.rang,
          mime: m.mime,
          audio: (m.audio ?? Buffer.alloc(0)).toString('base64'),
        });
      }
    }
    return out;
  });

  const rendu = z.object({
    instance: z.string().min(1),
    texte: z.string().max(100_000),
    erreur: z.string().max(500).optional(),
  });
  app.post<{ Params: { id: string; piste: string; rang: string }; Body: unknown }>(
    '/api/runner/transcriptions/:id/:piste/:rang',
    async (request, reply) => {
      if (!(await auth(request, reply))) return reply;
      const corps = rendu.safeParse(request.body);
      const piste = pisteSchema.safeParse(request.params.piste);
      const rang = rangSchema.safeParse(request.params.rang);
      if (!corps.success || !piste.success || !rang.success) {
        return reply.code(400).send({ error: 'Texte invalide' });
      }
      const instance = await getInstanceBySlug(db, corps.data.instance);
      if (!instance) return reply.code(404).send({ error: 'Instance inconnue' });
      const statut = await withInstance(db, instance.id, async (tx) => {
        if (corps.data.erreur) {
          await logEvent(tx, {
            acteur: 'os',
            action: `Transcription d'un morceau de visio impossible : ${corps.data.erreur}`,
          });
        }
        await poserTexte(tx, request.params.id, piste.data, rang.data, corps.data.texte);
        await finirSession(tx, request.params.id, { instance, prenom, relire: relecture });
        return (await lireSession(tx, request.params.id))?.statut ?? null;
      });
      return { statut };
    },
  );
}
