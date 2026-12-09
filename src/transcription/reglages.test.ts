import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mkdtemp, rm, stat, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import Fastify from 'fastify';
import { ReglagesRelecture } from './reglages.js';
import { registerAutisRoutes } from '../autis/routes.js';
import { NotesAutis } from '../autis/store.js';
import { registerOriginGuard } from '../origin-guard.js';
let dossier: string;
beforeEach(async () => {
  dossier = await mkdtemp(path.join(tmpdir(), 'autis-reglages-'));
});
afterEach(async () => {
  await rm(dossier, { recursive: true, force: true });
});
it('partage le choix après redémarrage, sans exposer les clés ni basculer en cas de panne', async () => {
  const env = {
    AUTIS_DATA_DIR: dossier,
    AUTIS_RELECTURE: 'on',
    OPENAI_API_KEY: 'cle-fictive-openai-existante',
  };
  const transport = vi
    .fn<typeof fetch>()
    .mockResolvedValue(new Response('secret fournisseur', { status: 500 }));
  const r = new ReglagesRelecture(env, transport);
  expect(await r.etat()).toMatchObject({
    fournisseur: 'openai',
    disponibles: { openai: true, anthropic: false },
  });
  await expect(r.sauver(0, 'anthropic')).rejects.toThrow('Ajoutez la clé');
  const publicConfig = await r.sauver(0, 'anthropic', 'cle-fictive-anthropic-dediee');
  expect(JSON.stringify(publicConfig)).not.toContain('cle-fictive');
  expect((await stat(r.fichier)).mode & 0o777).toBe(0o600);
  expect(JSON.parse(await readFile(r.fichier, 'utf8'))).toMatchObject({ fournisseur: 'anthropic' });
  expect((await new ReglagesRelecture(env).etat()).fournisseur).toBe('anthropic');
  await expect(r.relire('Texte fictif.')).rejects.toThrow('indisponible');
  expect(transport).toHaveBeenCalledTimes(1);
  expect(transport.mock.calls[0]?.[0]).toBe('https://api.anthropic.com/v1/messages');
  await expect(r.sauver(0, 'openai')).rejects.toMatchObject({ statut: 409 });
});
it('protège la configuration contre les écritures intersites et ne retourne jamais une clé', async () => {
  const app = Fastify();
  registerOriginGuard(app);
  registerAutisRoutes(
    app,
    new NotesAutis(dossier),
    () => ({ transcription: true, cerveau: false }),
    undefined,
    new ReglagesRelecture({
      AUTIS_DATA_DIR: dossier,
      OPENAI_API_KEY: 'cle-fictive-openai-existante',
    }),
  );
  const payload = { revision: 0, fournisseur: 'anthropic', cle: 'cle-fictive-anthropic-dediee' };
  expect(
    (
      await app.inject({
        method: 'PUT',
        url: '/api/autis/relecture',
        payload,
        headers: { origin: 'https://ailleurs.test' },
      })
    ).statusCode,
  ).toBe(403);
  const rep = await app.inject({ method: 'PUT', url: '/api/autis/relecture', payload });
  expect(rep.statusCode).toBe(200);
  expect(rep.body).not.toContain(payload.cle);
  expect((await app.inject('/api/autis/relecture')).body).not.toContain(payload.cle);
  expect(
    (
      await app.inject({
        method: 'PUT',
        url: '/api/autis/relecture',
        payload: { ...payload, fournisseur: 'inconnu' },
      })
    ).statusCode,
  ).toBe(400);
  await app.close();
});
