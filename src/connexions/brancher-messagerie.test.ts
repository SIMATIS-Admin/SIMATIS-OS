import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { BOITE, startImap, type TestImap } from '../../test/imap.js';
import { buildApp } from '../app.js';
import '../connecteurs/infomaniak/index.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { createInstance } from '../instances/service.js';
import { commencerBascule } from '../messages/bascule.js';
import { creerBoite } from '../messages/passage.js';
import { writeGoogleToken } from '../secrets.js';
import { connexions } from './schema.js';
import { configureConnexion } from './service.js';

type Reponse = {
  connexions: { kind: string; fournisseur: string; derniereErreur: string | null }[];
  retourGmail: boolean;
};

describe('Changer de messagerie', () => {
  let t: TestApp;
  let app: FastifyInstance;
  let imap: TestImap;
  let secretsDir: string;
  let instance: Instance;
  const reglages = { frequence: 'manuel' as const, historiqueMois: 24, contenu: 'complet' };

  const poster = (quoi: string, payload: object = {}) =>
    app.inject({ method: 'POST', url: `/api/i/pilote/connexions/${quoi}`, payload });
  const brancherInfomaniak = (motDePasse = BOITE.password) =>
    poster('infomaniak', { email: BOITE.user, motDePasse });
  const lire = async () => {
    const r = (await app.inject('/api/i/pilote/connexions')).json<Reponse>();
    return {
      messagerie: r.connexions.find((c) => c.kind === 'messagerie'),
      retourGmail: r.retourGmail,
    };
  };

  beforeAll(async () => {
    [t, imap] = await Promise.all([setupTestApp(), startImap()]);
    instance = await createInstance(t.owner.db, { slug: 'pilote', nom: 'Pilote', type: 'propre' });
    secretsDir = await mkdtemp(path.join(tmpdir(), 'simatis-messagerie-'));
    app = buildApp({
      pool: t.app.pool,
      db: t.app.db,
      version: 'essai',
      secretsDir,
      imapServeur: imap.serveur,
    });
  });
  beforeEach(async () => {
    await t.owner.pool.query('delete from mail_boites');
    await withInstance(t.app.db, instance.id, (tx) =>
      configureConnexion(tx, { kind: 'messagerie', fournisseur: 'gmail', reglages }),
    );
    await writeGoogleToken(secretsDir, 'pilote', {
      refresh_token: 'jeton-fictif',
      scope: 'gmail',
    });
  });
  afterAll(async () => {
    await app.close();
    await Promise.all([t.drop(), imap.stop(), rm(secretsDir, { recursive: true })]);
  });

  it('de Gmail à Infomaniak, puis retour : les réglages suivent, l’ancien refus s’efface', async () => {
    expect(await lire()).toMatchObject({ retourGmail: false });
    await t.owner.db.update(connexions).set({ derniereErreur: 'Google 503' });

    expect((await brancherInfomaniak()).json()).toEqual({ ok: true });
    expect(await lire()).toMatchObject({
      messagerie: { fournisseur: 'infomaniak', etat: 'ok', reglages, derniereErreur: null },
      retourGmail: true,
    });

    await t.owner.db.update(connexions).set({ etat: 'erreur', derniereErreur: 'Refusé.' });
    expect((await poster('messagerie/gmail')).json()).toEqual({ ok: true });
    expect(await lire()).toMatchObject({
      messagerie: { fournisseur: 'gmail', etat: 'ok', reglages, derniereErreur: null },
      retourGmail: false,
    });
  });

  it('un mot de passe refusé laisse Gmail en place', async () => {
    expect((await brancherInfomaniak('faux')).statusCode).toBe(400);
    expect((await lire()).messagerie).toMatchObject({ fournisseur: 'gmail', etat: 'ok' });
  });

  it('pas de retour sans compte Google', async () => {
    await rm(path.join(secretsDir, 'pilote.google.json'));
    await brancherInfomaniak();
    expect((await lire()).retourGmail).toBe(false);
    const r = await poster('messagerie/gmail');
    expect(r.statusCode).toBe(400);
    expect(r.json<{ error: string }>().error).toMatch(/compte Google/);
    expect((await lire()).messagerie?.fournisseur).toBe('infomaniak');
  });

  it('une copie encore chez Gmail permet le retour, une copie passée ne le permet plus', async () => {
    await creerBoite(t.app.db, instance, BOITE.user);
    await brancherInfomaniak();
    expect((await lire()).retourGmail).toBe(true);

    await commencerBascule(t.app.db, instance, BOITE.user);
    expect((await lire()).retourGmail).toBe(false);
    const r = await poster('messagerie/gmail');
    expect(r.statusCode).toBe(400);
    expect(r.json<{ error: string }>().error).toMatch(/déjà passés/);
    expect((await lire()).messagerie?.fournisseur).toBe('infomaniak');
  });
});
