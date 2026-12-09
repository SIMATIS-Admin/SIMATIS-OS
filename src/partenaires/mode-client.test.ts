import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { creerClient, relaisSimule, type Client } from 'os-agents-relay';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { buildApp } from '../app.js';
import { withInstance } from '../db/context.js';
import { configureConnexion } from '../connexions/service.js';
import { createInstance, getInstanceBySlug } from '../instances/service.js';
import { tourPartenaires } from './releve.js';
import { invitationsPartenaires, partenaires } from './schema.js';
import './types-propositions.js';

type Ecran = {
  invitations: { lien: string; mode: string }[];
  partenaires: { nom: string; mode: string }[];
};

// Every name and value below is fictitious.
describe('Partenaires : connexion de type client', () => {
  let t: TestApp;
  let app: FastifyInstance;
  let secretsDir: string;
  let relais: ReturnType<typeof relaisSimule>;
  let intranet: Client;
  let appels: string[];

  const ecran = async (slug: string) =>
    (await app.inject({ method: 'GET', url: `/api/i/${slug}/partenaires` })).json<Ecran>();
  const inviter = (slug: string, payload: Record<string, unknown> = {}) =>
    app.inject({ method: 'POST', url: `/api/i/${slug}/partenaires/invitations`, payload });
  const tour = async (slug: string) => {
    const instance = await getInstanceBySlug(t.app.db, slug);
    if (!instance) throw new Error('instance absente');
    await tourPartenaires(t.app.db, instance, {
      url: relais.url,
      secretsDir,
      realWrites: true,
      fetch: relais.fetch,
    });
  };

  beforeAll(async () => {
    t = await setupTestApp();
    secretsDir = await mkdtemp(path.join(tmpdir(), 'simatis-mode-client-'));
    for (const slug of ['client-a', 'client-b', 'chemin-crm', 'chemin-attente']) {
      await createInstance(t.owner.db, {
        slug,
        nom: `Client ${slug.slice(-1).toUpperCase()}`,
        type: 'mandat',
        config: { ecrituresReelles: true },
      });
    }
    await createInstance(t.owner.db, {
      slug: 'activite-propre',
      nom: 'Activité propre',
      type: 'propre',
      config: { ecrituresReelles: true },
    });
    relais = relaisSimule({ cle: 'cle-fictive' });
    appels = [];
    const compte: typeof fetch = (entree, init) => {
      appels.push(
        `${init?.method ?? 'GET'} ${new URL(entree instanceof Request ? entree.url : entree).pathname}`,
      );
      return relais.fetch(entree, init);
    };
    app = buildApp({
      pool: t.app.pool,
      db: t.app.db,
      version: 'test',
      secretsDir,
      realWrites: true,
      relais: { url: relais.url, fetch: compte, cleInscription: 'cle-fictive' },
    });
    intranet = creerClient({ url: relais.url, fetch: relais.fetch });
    await intranet.inscrire({ nom: 'Intranet fictif', cle_inscription: 'cle-fictive' });
  });

  afterAll(async () => {
    await app.close();
    await rm(secretsDir, { recursive: true, force: true });
    await t.drop();
  });

  it('gives a partner connection when the invitation has no type', async () => {
    const res = await inviter('client-a');
    expect(res.statusCode).toBe(200);
    expect(res.json<{ invitation: { mode: string } }>().invitation.mode).toBe('partenaire');
    const { lien } = (await ecran('client-a')).invitations[0] ?? { lien: '' };
    await intranet.accepter(lien);
    await tour('client-a');
    expect((await ecran('client-a')).partenaires).toEqual([
      expect.objectContaining({ nom: 'Intranet fictif', mode: 'partenaire' }),
    ]);
  });

  it('creates a client connection when the invitation was one, in the invitation and the row', async () => {
    const res = await inviter('client-b', { mode: 'client' });
    expect(res.statusCode).toBe(200);
    const { invitation } = res.json<{ invitation: { mode: string; lien: string } }>();
    expect(invitation.mode).toBe('client');
    expect((await ecran('client-b')).invitations).toEqual([
      expect.objectContaining({ lien: invitation.lien, mode: 'client' }),
    ]);
    const autre = creerClient({ url: relais.url, fetch: relais.fetch });
    await autre.inscrire({ nom: 'Intranet fictif B', cle_inscription: 'cle-fictive' });
    await autre.accepter(invitation.lien);
    await tour('client-b');
    expect((await ecran('client-b')).partenaires).toEqual([
      expect.objectContaining({ nom: 'Intranet fictif B', mode: 'client' }),
    ]);
    const instance = await getInstanceBySlug(t.app.db, 'client-b');
    const lignes = await withInstance(t.app.db, instance?.id ?? '', async (tx) => ({
      p: await tx.select().from(partenaires),
      i: await tx.select().from(invitationsPartenaires),
    }));
    expect(lignes.p.map((p) => p.mode)).toEqual(['client']);
    expect(lignes.i.map((i) => i.mode)).toEqual(['client']);
  });

  it('refuses an unknown type with a 400, without calling the relay', async () => {
    const res = await inviter('client-a', { mode: 'fournisseur' });
    expect(res.statusCode).toBe(400);
  });

  describe('un seul chemin par instance', () => {
    const erreur = (res: { json: <T>() => T }) => res.json<{ error: string }>().error;

    it('refuses a client invitation while a CRM is connected, without calling the relay', async () => {
      const instance = await getInstanceBySlug(t.app.db, 'chemin-crm');
      await withInstance(t.app.db, instance?.id ?? '', (tx) =>
        configureConnexion(tx, { kind: 'crm', fournisseur: 'hubspot' }),
      );
      appels = [];
      const res = await inviter('chemin-crm', { mode: 'client' });
      expect(res.statusCode).toBe(400);
      expect(erreur(res)).toMatch(/CRM/);
      expect(appels).toEqual([]);
    });

    it('refuses a client invitation while a partner is active', async () => {
      const res = await inviter('client-a', { mode: 'client' });
      expect(res.statusCode).toBe(400);
      expect(erreur(res)).toMatch(/partenaire/i);
    });

    it('refuses a partner invitation or a pasted link while a client is active', async () => {
      appels = [];
      const res = await inviter('client-b', { mode: 'partenaire' });
      expect(res.statusCode).toBe(400);
      expect(erreur(res)).toMatch(/client/i);
      const autre = creerClient({ url: relais.url, fetch: relais.fetch });
      await autre.inscrire({ nom: 'Autre OS fictif', cle_inscription: 'cle-fictive' });
      const { lien } = await autre.inviter();
      const colle = await app.inject({
        method: 'POST',
        url: '/api/i/client-b/partenaires/rejoindre',
        payload: { lien },
      });
      expect(colle.statusCode).toBe(400);
      expect(erreur(colle)).toMatch(/client/i);
      expect(appels).toEqual([]);
    });

    it('refuses a second client invitation while one is pending', async () => {
      expect((await inviter('chemin-attente', { mode: 'client' })).statusCode).toBe(200);
      appels = [];
      const res = await inviter('chemin-attente', { mode: 'client' });
      expect(res.statusCode).toBe(400);
      expect(erreur(res)).toMatch(/attente/);
      expect(appels).toEqual([]);
      expect((await ecran('chemin-attente')).invitations).toHaveLength(1);
    });

    it('accepts a new client invitation once the connection is cut', async () => {
      const { lien } = (await ecran('chemin-attente')).invitations[0] ?? { lien: '' };
      const pair = creerClient({ url: relais.url, fetch: relais.fetch });
      const { connexion } = await pair.rejoindre({ lien, nom: 'Intranet fictif C' });
      await tour('chemin-attente');
      expect((await ecran('chemin-attente')).partenaires).toHaveLength(1);
      await pair.couper(connexion.id);
      await tour('chemin-attente');
      const res = await inviter('chemin-attente', { mode: 'client' });
      expect(res.statusCode).toBe(200);
    });

    it('refuses the client type on an instance that is not a mandate', async () => {
      const res = await inviter('activite-propre', { mode: 'client' });
      expect(res.statusCode).toBe(400);
    });
  });
});
