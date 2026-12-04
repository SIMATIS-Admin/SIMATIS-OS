import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { AUDIO_MAX, FileDictees } from './file.js';
import { registerDicteeRoutes, registerDicteeRunnerRoutes } from './routes.js';

const apps: FastifyInstance[] = [];
afterEach(async () => {
  await Promise.all(apps.map((a) => a.close()));
  apps.length = 0;
});
function creer() {
  const app = Fastify();
  apps.push(app);
  const file = new FileDictees();
  registerDicteeRoutes(app, {
    file,
    existe: (s) => Promise.resolve(['alpha', 'beta'].includes(s)),
  });
  registerDicteeRunnerRoutes(app, {
    file,
    auth: async (r, reply) => {
      if (r.headers.authorization === 'Bearer fictif') return true;
      await reply.code(401).send();
      return false;
    },
  });
  return { app, file };
}
const son = { mime: 'audio/webm;codecs=opus', audio: Buffer.from('son-fictif').toString('base64') };
const auth = { authorization: 'Bearer fictif' };
describe('API de dictée', () => {
  it('exige un runner authentifié et disponible', async () => {
    const { app } = creer();
    expect((await app.inject('/api/runner/dictees?disponible=1')).statusCode).toBe(401);
    expect(
      (await app.inject({ method: 'POST', url: '/api/i/alpha/dictees', payload: son })).statusCode,
    ).toBe(503);
    expect((await app.inject('/api/i/inconnue/dictees/disponibilite')).statusCode).toBe(404);
  });
  it('transcrit et efface une dictée, sans exposer celle d’une autre instance', async () => {
    const { app } = creer();
    await app.inject({ url: '/api/runner/dictees?disponible=1', headers: auth });
    const r = await app.inject({ method: 'POST', url: '/api/i/alpha/dictees', payload: son });
    expect(r.statusCode).toBe(202);
    const { id } = r.json<{ id: string }>();
    expect((await app.inject(`/api/i/beta/dictees/${id}`)).statusCode).toBe(404);
    const [travail] = (
      await app.inject({ url: '/api/runner/dictees?disponible=1', headers: auth })
    ).json<{ id: string; jeton: string }[]>();
    expect(travail?.id).toBe(id);
    const rendu = await app.inject({
      method: 'POST',
      url: `/api/runner/dictees/${id}`,
      headers: auth,
      payload: { jeton: travail!.jeton, texte: 'Commentaire dicté.' },
    });
    expect(rendu.statusCode).toBe(200);
    expect((await app.inject(`/api/i/alpha/dictees/${id}`)).json()).toMatchObject({
      statut: 'terminee',
      texte: 'Commentaire dicté.',
    });
    await app.inject({ method: 'DELETE', url: `/api/i/alpha/dictees/${id}` });
    expect((await app.inject(`/api/i/alpha/dictees/${id}`)).statusCode).toBe(404);
  });
  it('refuse les formats non audio et le base64 corrompu', async () => {
    const { app, file } = creer();
    file.signaler(true);
    for (const payload of [
      { ...son, mime: 'text/html' },
      { ...son, audio: '!invalide!' },
    ])
      expect(
        (await app.inject({ method: 'POST', url: '/api/i/alpha/dictees', payload })).statusCode,
      ).toBe(400);
  });
  it('accepte la limite de 8 Mo sans dépasser la pile et refuse un octet de plus', async () => {
    const { app, file } = creer();
    file.signaler(true);
    for (const [taille, statut] of [
      [AUDIO_MAX, 202],
      [AUDIO_MAX + 1, 413],
    ] as const) {
      const r = await app.inject({
        method: 'POST',
        url: '/api/i/alpha/dictees',
        payload: { mime: 'audio/mp4', audio: Buffer.alloc(taille).toString('base64') },
      });
      expect(r.statusCode).toBe(statut);
    }
  });
});
