import path from 'node:path';
import { Readable } from 'node:stream';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { ErreurAutis } from '../store.js';
import { repondre } from './claude.js';
import { direPhrase, transcrireQuestion, VOIX, VOIX_DEFAUT } from './mistral.js';
import type { RechercheScribe } from './recherche.js';
import type { ClesScribe, ReglagesScribe } from './reglages.js';

const mimes = /^audio\/(mp4|webm|ogg|wav|x-wav|mpeg)(?:;.*)?$/i;
const cle = z.string().trim().min(20).max(500).optional();
const clesSchema = z
  .object({ revision: z.number().int().min(0), mistral: cle, anthropic: cle })
  .strict()
  .refine((c) => c.mistral || c.anthropic);
const reponseSchema = z.object({
  echanges: z
    .array(
      z.object({ role: z.enum(['vous', 'scribe']), texte: z.string().trim().min(1).max(8000) }),
    )
    .max(40)
    .refine((e) => e.at(-1)?.role === 'vous'),
});
const voixSchema = z.object({
  voix: z.string().refine((id) => VOIX.some((v) => v.id === id)),
  texte: z.string().trim().min(1).max(1000),
});

export function registerScribeRoutes(
  app: FastifyInstance,
  o: {
    reglages: ReglagesScribe;
    recherche: RechercheScribe;
    vocabulaire: () => Promise<string[]>;
    modele: string;
    cerveau: boolean;
    fetchFn?: typeof fetch;
  },
) {
  const exiger = async (fournisseur: keyof ClesScribe) => {
    const valeur = (await o.reglages.cles())[fournisseur];
    if (!valeur)
      throw new ErreurAutis(
        `Il manque la clé ${fournisseur === 'mistral' ? 'Mistral' : 'Claude'}. Ajoutez-la dans les réglages, à la rubrique « Le scribe ».`,
        503,
      );
    return valeur;
  };
  void app.register(
    (a) => {
      a.addHook('onSend', (_r, reply, payload) => {
        reply.header('Cache-Control', 'no-store');
        return Promise.resolve(payload);
      });
      a.setErrorHandler((e, r, reply) => {
        if (e instanceof ErreurAutis) {
          // Le message ne dit que la panne : ni question, ni réponse, ni extrait.
          if (e.statut >= 500) r.log.warn(`Scribe : ${e.message}`);
          return reply.code(e.statut).send({ error: e.message });
        }
        const statut =
          e instanceof z.ZodError
            ? 400
            : typeof e === 'object' && e && 'statusCode' in e
              ? Number(e.statusCode)
              : 500;
        if (statut >= 400 && statut < 500)
          return reply.code(statut).send({ error: 'Cette demande au scribe est invalide.' });
        r.log.error(`Scribe : erreur inattendue (${e instanceof Error ? e.name : 'inconnue'})`);
        return reply
          .code(500)
          .send({ error: 'Le scribe a rencontré un problème. Réessayez dans un instant.' });
      });
      a.addContentTypeParser(
        mimes,
        { parseAs: 'buffer', bodyLimit: 12_000_000 },
        (_r, body, done) => done(null, body),
      );
      a.get('/', async () => ({
        ...(await o.reglages.etat()),
        voix: VOIX,
        voixDefaut: VOIX_DEFAUT,
        cerveau: o.cerveau,
      }));
      a.put('/cles', { bodyLimit: 2048 }, (r) => {
        const c = clesSchema.safeParse(r.body);
        if (!c.success)
          throw new ErreurAutis('Vérifiez la clé saisie : elle semble vide ou incomplète.');
        const { revision, ...cles } = c.data;
        return o.reglages.sauver(revision, cles);
      });
      a.post('/ecoute', async (r) => {
        if (!Buffer.isBuffer(r.body) || !r.body.length)
          throw new ErreurAutis('La question est vide. Réessayez.');
        const mistral = await exiger('mistral');
        // Sans vocabulaire, la question reste utilisable : seules des graphies peuvent manquer.
        const vocabulaire = await o.vocabulaire().catch(() => []);
        return {
          texte: await transcrireQuestion(
            mistral,
            { mime: r.headers['content-type']!, audio: r.body },
            vocabulaire,
            o.fetchFn,
          ),
        };
      });
      a.post('/reponse', { bodyLimit: 200_000 }, async (r, reply) => {
        const { echanges } = reponseSchema.parse(r.body);
        const anthropic = await exiger('anthropic');
        const extraits = await o.recherche.chercher(
          echanges.filter((e) => e.role === 'vous').map((e) => e.texte),
        );
        // Un appareil parti ne doit pas laisser Claude écrire, donc facturer, dans le vide.
        const abandon = new AbortController();
        reply.raw.on('close', () => abandon.abort());
        const { modele, fetchFn } = o;
        async function* lignes() {
          // Un index aide Claude à se repérer, mais n’apprend rien à qui voudrait vérifier.
          const fiches = extraits.filter((e) => path.basename(e.chemin) !== 'index.md');
          yield { sources: fiches.map(({ chemin, titre }) => ({ chemin, titre })) };
          try {
            for await (const texte of repondre(
              { cle: anthropic, modele, echanges, extraits, signal: abandon.signal },
              fetchFn,
            ))
              yield { texte };
            yield { fin: true };
          } catch (e) {
            if (abandon.signal.aborted) return;
            const erreur =
              e instanceof ErreurAutis
                ? e.message
                : 'Le scribe a rencontré un problème. Réessayez.';
            r.log.warn(`Scribe : ${erreur}`);
            yield { erreur };
          }
        }
        async function* ndjson() {
          for await (const l of lignes()) yield `${JSON.stringify(l)}\n`;
        }
        return reply
          .header('Content-Type', 'application/x-ndjson; charset=utf-8')
          .send(Readable.from(ndjson()));
      });
      a.post('/voix', { bodyLimit: 16_000 }, async (r, reply) => {
        const { voix, texte } = voixSchema.parse(r.body);
        const son = await direPhrase(await exiger('mistral'), voix, texte, o.fetchFn);
        return reply.header('Content-Type', 'audio/mpeg').send(son);
      });
      return Promise.resolve();
    },
    { prefix: '/api/autis/scribe' },
  );
}
