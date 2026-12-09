import type { Relire } from '../transcription/relecture.js';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { AUDIO_MAX, type FileDictees } from './file.js';

type Params = { slug: string; id: string };
const audioSchema = z
  .object({
    mime: z.string().regex(/^audio\/(webm|mp4|mpeg|ogg|wav|x-wav|m4a|aac)(;[^\r\n]{0,80})?$/i),
    audio: z
      .string()
      .min(4)
      .max(10_666_668)
      // Une répétition de groupes par quartet épuise la pile RegExp près de 8 Mo.
      .regex(/^[A-Za-z0-9+/]+={0,2}$/)
      .refine((audio) => audio.length % 4 === 0),
  })
  .strict();

export function registerDicteeRoutes(
  app: FastifyInstance,
  { file, existe }: { file: FileDictees; existe: (slug: string) => Promise<boolean> },
): void {
  const instance = async (slug: string, reply: FastifyReply) => {
    if (await existe(slug)) return true;
    await reply.code(404).send({ error: 'Instance inconnue' });
    return false;
  };
  app.get<{ Params: Params }>('/api/i/:slug/dictees/disponibilite', async (r, reply) => {
    if (!(await instance(r.params.slug, reply))) return reply;
    return { disponible: file.disponible() };
  });
  app.post<{ Params: Params }>(
    '/api/i/:slug/dictees',
    { bodyLimit: 11_000_000 },
    async (r, reply) => {
      if (!(await instance(r.params.slug, reply))) return reply;
      if (!file.disponible())
        return reply.code(503).send({
          error: 'La dictée est indisponible. Vérifiez que le transcripteur local est démarré.',
        });
      const data = audioSchema.safeParse(r.body);
      if (!data.success) return reply.code(400).send({ error: 'Audio de dictée invalide' });
      const son = Buffer.from(data.data.audio, 'base64');
      if (son.length > AUDIO_MAX)
        return reply.code(413).send({ error: 'Dictée trop volumineuse (8 Mo maximum).' });
      try {
        return reply.code(202).send({ id: file.ajouter(r.params.slug, data.data.mime, son) });
      } catch (e) {
        return reply
          .code(429)
          .send({ error: e instanceof Error ? e.message : 'Transcription occupée' });
      }
    },
  );
  app.get<{ Params: Params }>('/api/i/:slug/dictees/:id', async (r, reply) => {
    if (!(await instance(r.params.slug, reply))) return reply;
    const d = file.lire(r.params.slug, r.params.id);
    return d ?? reply.code(404).send({ error: 'Cette dictée a expiré. Réessayez.' });
  });
  app.delete<{ Params: Params }>('/api/i/:slug/dictees/:id', async (r, reply) => {
    if (!(await instance(r.params.slug, reply))) return reply;
    file.supprimer(r.params.slug, r.params.id);
    return reply.code(204).send();
  });
  const timer = setInterval(() => file.purger(), 30_000);
  timer.unref();
  app.addHook('onClose', () => {
    clearInterval(timer);
    return Promise.resolve();
  });
}

export function registerDicteeRunnerRoutes(
  app: FastifyInstance,
  {
    file,
    auth,
    relire = null,
  }: {
    file: FileDictees;
    relire?: Relire | null;
    auth: (r: FastifyRequest, reply: FastifyReply) => Promise<boolean>;
  },
): void {
  app.get<{ Querystring: { disponible?: string; prendre?: string } }>(
    '/api/runner/dictees',
    async (r, reply) => {
      if (!(await auth(r, reply))) return reply;
      const pret = r.query.disponible === '1';
      file.signaler(pret);
      const travail = pret && r.query.prendre !== '0' ? file.prendre() : null;
      return travail ? [travail] : [];
    },
  );
  app.post<{ Params: { id: string } }>('/api/runner/dictees/:id', async (r, reply) => {
    if (!(await auth(r, reply))) return reply;
    const data = z
      .object({
        jeton: z.string().uuid(),
        texte: z.string().max(50_000),
        erreur: z.string().max(300).optional(),
      })
      .strict()
      .safeParse(r.body);
    if (!data.success) return reply.code(400).send({ error: 'Résultat de dictée invalide' });
    let texte = data.data.texte;
    let erreur = data.data.erreur;
    const instance = file.prendreResultat(r.params.id, data.data.jeton);
    if (!instance) return reply.code(409).send({ error: 'Dictée terminée, annulée ou expirée' });
    if (relire && !erreur) {
      try {
        texte = await relire(texte, { instance });
      } catch {
        erreur = 'La relecture IA n’a pas abouti. Réessayez la dictée.';
      }
    }
    return file.finir(r.params.id, data.data.jeton, texte, erreur, data.data.texte)
      ? { ok: true }
      : reply.code(409).send({ error: 'Dictée terminée, annulée ou expirée' });
  });
}
