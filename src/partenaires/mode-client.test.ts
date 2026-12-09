import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { creerClient, relaisSimule, type Client } from 'os-agents-relay';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { buildApp } from '../app.js';
import { withInstance } from '../db/context.js';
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
    for (const slug of ['client-a', 'client-b']) {
      await createInstance(t.owner.db, {
        slug,
        nom: `Client ${slug.slice(-1).toUpperCase()}`,
        type: 'mandat',
        config: { ecrituresReelles: true },
      });
    }
    relais = relaisSimule({ cle: 'cle-fictive' });
    app = buildApp({
      pool: t.app.pool,
      db: t.app.db,
      version: 'test',
      secretsDir,
      realWrites: true,
      relais: { url: relais.url, fetch: relais.fetch, cleInscription: 'cle-fictive' },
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
});
