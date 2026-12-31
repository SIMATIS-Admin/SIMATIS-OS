import { afterEach, beforeEach, expect, it } from 'vitest';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ReglagesRelecture } from '../../transcription/reglages.js';
import { ReglagesScribe } from './reglages.js';

let dossier: string;
beforeEach(async () => {
  dossier = await mkdtemp(path.join(tmpdir(), 'autis-scribe-'));
});
afterEach(async () => {
  await rm(dossier, { recursive: true, force: true });
});

it('garde les clés sur le serveur, sans jamais les renvoyer, et refuse une version périmée', async () => {
  const r = new ReglagesScribe({ AUTIS_DATA_DIR: dossier }, null);
  expect(await r.etat()).toEqual({
    revision: 0,
    disponibles: { mistral: false, anthropic: false },
  });
  const etat = await r.sauver(0, { mistral: 'cle-fictive-mistral-dediee' });
  expect(etat).toEqual({ revision: 1, disponibles: { mistral: true, anthropic: false } });
  expect(JSON.stringify(etat)).not.toContain('cle-fictive');
  expect((await stat(r.fichier)).mode & 0o777).toBe(0o600);
  await expect(r.sauver(0, { mistral: 'cle-fictive-trop-ancienne' })).rejects.toMatchObject({
    statut: 409,
  });
  // Un redémarrage retrouve les clés, et l’ajout de l’une ne retire pas l’autre.
  const autre = new ReglagesScribe({ AUTIS_DATA_DIR: dossier }, null);
  await autre.sauver(1, { anthropic: 'cle-fictive-anthropic-dediee' });
  expect(await autre.cles()).toEqual({
    mistral: 'cle-fictive-mistral-dediee',
    anthropic: 'cle-fictive-anthropic-dediee',
  });
});

it('reprend la clé Claude de la relecture puis celles de l’environnement, sans toucher à la relecture', async () => {
  const env = {
    AUTIS_DATA_DIR: dossier,
    MISTRAL_API_KEY: 'cle-fictive-mistral-serveur',
    ANTHROPIC_API_KEY: 'cle-fictive-anthropic-serveur',
    OPENAI_API_KEY: 'cle-fictive-openai-serveur',
  };
  const relecture = new ReglagesRelecture(env);
  const r = new ReglagesScribe(env, relecture);
  expect(await r.cles()).toEqual({
    mistral: 'cle-fictive-mistral-serveur',
    anthropic: 'cle-fictive-anthropic-serveur',
  });
  await relecture.sauver(0, 'anthropic', 'cle-fictive-anthropic-relecture');
  expect((await r.cles()).anthropic).toBe('cle-fictive-anthropic-relecture');
  await relecture.sauver(1, 'openai');
  await r.sauver(0, { anthropic: 'cle-fictive-anthropic-scribe' });
  expect((await r.cles()).anthropic).toBe('cle-fictive-anthropic-scribe');
  expect((await relecture.etat()).fournisseur).toBe('openai');
});
