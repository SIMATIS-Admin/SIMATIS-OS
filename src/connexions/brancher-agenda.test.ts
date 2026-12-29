import { mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { comptes, startCaldav, type TestCaldav } from '../../test/caldav.js';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { buildApp } from '../app.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { createInstance } from '../instances/service.js';
import { writeGoogleToken } from '../secrets.js';
import { brancherGoogle } from './brancher.js';
import { configureConnexion } from './service.js';

type Connexions = {
  connexions: {
    kind: string;
    fournisseur: string;
    etat: string;
    reglages: Record<string, unknown>;
    secret: { present: boolean } | null;
  }[];
};
const saisie = {
  identifiant: ` ${comptes.marc.identifiant} `,
  motDePasse: comptes.marc.motDePasse,
};

describe('Brancher l’agenda Infomaniak', () => {
  let t: TestApp;
  let app: FastifyInstance;
  let serveur: TestCaldav;
  let secretsDir: string;
  let instance: Instance;
  const reglages = { frequence: 'manuel' as const, calendriers: ['primary', 'x@y'], tamponMin: 30 };

  const poster = (quoi: string, payload: object = {}) =>
    app.inject({ method: 'POST', url: `/api/i/pilote/connexions/${quoi}`, payload });
  const agenda = async () => {
    const r = await app.inject('/api/i/pilote/connexions');
    return r.json<Connexions>().connexions.find((c) => c.kind === 'agenda');
  };

  beforeAll(async () => {
    [t, serveur] = await Promise.all([setupTestApp(), startCaldav()]);
    secretsDir = await mkdtemp(path.join(tmpdir(), 'simatis-agenda-'));
    instance = await createInstance(t.owner.db, { slug: 'pilote', nom: 'Pilote', type: 'propre' });
    app = buildApp({
      pool: t.app.pool,
      db: t.app.db,
      version: 'essai',
      secretsDir,
      agendaServeur: serveur.url,
    });
    await withInstance(t.app.db, instance.id, (tx) =>
      configureConnexion(tx, { kind: 'agenda', fournisseur: 'google-agenda', reglages }),
    );
  });
  afterAll(async () => {
    await app.close();
    await Promise.all([t.drop(), serveur.stop(), rm(secretsDir, { recursive: true })]);
  });

  it('un compte refusé ou sans agenda ne change rien', async () => {
    const refus = await poster('infomaniak-agenda', { ...saisie, motDePasse: 'autre' });
    expect(refus.statusCode).toBe(400);
    expect(refus.json()).toEqual({
      error: 'Infomaniak refuse cet identifiant ou ce mot de passe d’application.',
    });
    const vide = await poster('infomaniak-agenda', saisie);
    expect(vide.json()).toEqual({ error: 'Aucun agenda dans ce compte.' });
    expect((await poster('infomaniak-agenda', { identifiant: ' ' })).statusCode).toBe(400);
    expect((await agenda())?.fournisseur).toBe('google-agenda');
    expect(await readdir(secretsDir)).toEqual([]);
  });

  it('brancher garde les réglages, et le mot de passe ne ressort jamais', async () => {
    await serveur.creerAgenda('Marc');
    expect((await poster('infomaniak-agenda', saisie)).json()).toEqual({ ok: true });
    expect(await agenda()).toMatchObject({
      fournisseur: 'infomaniak-agenda',
      etat: 'ok',
      reglages,
      secret: { present: true },
    });
    const fichier = path.join(secretsDir, 'pilote.agenda.json');
    expect(JSON.parse(await readFile(fichier, 'utf8'))).toMatchObject({
      identifiant: 'marc',
      motDePasse: comptes.marc.motDePasse,
    });
    expect((await stat(fichier)).mode & 0o777).toBe(0o600);
    const r = await app.inject('/api/i/pilote/connexions');
    expect(r.body).not.toContain(comptes.marc.motDePasse);
  });

  it('reconnecter Google pour les mails ou Drive ne reprend pas l’agenda', async () => {
    await withInstance(t.app.db, instance.id, brancherGoogle);
    expect((await agenda())?.fournisseur).toBe('infomaniak-agenda');
  });

  it('revenir à Google Agenda, seulement si Google est connecté', async () => {
    const sans = await poster('agenda/google');
    expect(sans.statusCode).toBe(400);
    expect(sans.json()).toEqual({ error: 'Connectez d’abord le compte Google.' });
    await writeGoogleToken(secretsDir, 'pilote', {
      refresh_token: 'jeton-fictif',
      scope: 'calendar.events',
    });
    expect((await poster('agenda/google')).json()).toEqual({ ok: true });
    expect(await agenda()).toMatchObject({ fournisseur: 'google-agenda', etat: 'ok', reglages });
  });
});
