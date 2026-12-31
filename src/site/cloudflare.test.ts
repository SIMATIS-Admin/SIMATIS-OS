import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { buildApp } from '../app.js';
import { createInstance, setModule } from '../instances/service.js';
import { periodes } from './analytics.js';
import { lireVisites, messageCloudflare, moisLus, type RapportVisites } from './cloudflare.js';

const COMPTE = 'a'.repeat(32);
const HOTE = 'www.exemple.fr';
const CLE = 'cle-cloudflare-fictive-0000-1111';
const JOUR_S = 86_400;

const groupe = (vues: number, visites: number, dimensions = {}) => ({
  count: vues,
  sum: { visits: visites },
  dimensions,
});

// Answers the two calls (limits, then figures) like Cloudflare's GraphQL API, which reports its
// errors with a 200 status.
function faux(o: { notOlderThan?: number; donnees?: Record<string, unknown>; erreur?: string }) {
  const appels: { requete: string; variables: Record<string, string> }[] = [];
  const fetch = (_url: string, init: RequestInit) => {
    const { query, variables } = JSON.parse(init.body as string) as {
      query: string;
      variables: Record<string, string>;
    };
    appels.push({ requete: query, variables });
    if ((init.headers as Record<string, string>).authorization !== `Bearer ${CLE}`) {
      return Promise.resolve(
        Response.json({ errors: [{ message: 'Authentication error' }] }, { status: 403 }),
      );
    }
    if (o.erreur) {
      return Promise.resolve(Response.json({ data: null, errors: [{ message: o.erreur }] }));
    }
    const compte = query.includes('settings')
      ? {
          settings: {
            rumPageloadEventsAdaptiveGroups: { notOlderThan: o.notOlderThan ?? 184 * JOUR_S },
          },
        }
      : (o.donnees ?? {});
    return Promise.resolve(
      Response.json({ data: { viewer: { accounts: [compte] } }, errors: null }),
    );
  };
  return { fetch, appels };
}

const now = new Date('2026-12-31T10:00:00Z');
const acces = { compte: COMPTE, hote: HOTE, cle: CLE };
const demandes = { actuel: 1, precedent: 0 };

describe('months read', () => {
  it('takes six calendar months, the last one up to yesterday', () => {
    const mois = moisLus('2027-02-14', '2026-01-01');
    expect(mois.map((m) => m.mois)).toEqual([
      '2026-09',
      '2026-10',
      '2026-11',
      '2026-12',
      '2027-01',
      '2027-02',
    ]);
    expect(mois[0]).toMatchObject({ du: '2026-09-01', au: '2026-09-30' });
    expect(mois[5]).toMatchObject({ du: '2027-02-01', au: '2027-02-14' });
  });

  it('leaves out a month Cloudflare only keeps in part', () => {
    expect(moisLus('2026-12-30', '2026-10-12').map((m) => m.mois)).toEqual(['2026-11', '2026-12']);
  });
});

describe('visits read from Cloudflare', () => {
  it('turns the groups into the screen figures', async () => {
    const f = faux({
      donnees: {
        actuel: [groupe(90, 40)],
        precedent: [groupe(50, 25)],
        sources: [
          groupe(30, 22, { refererHost: '' }),
          groupe(12, 10, { refererHost: 'www.google.com' }),
          // Moving inside the site is a page view, never a visit.
          groupe(48, 0, { refererHost: HOTE }),
        ],
        pages: [
          groupe(60, 35, { requestPath: '/' }),
          groupe(20, 5, { requestPath: '/diagnostic' }),
        ],
        m0: [groupe(10, 4)],
        m5: [groupe(80, 36)],
      },
    });
    const r = await lireVisites(acces, periodes(now), demandes, f.fetch, now);
    expect(r).toMatchObject({
      source: 'cloudflare',
      hote: HOTE,
      periode: { du: '2026-12-03', au: '2026-12-30' },
      actuel: { visites: 40, pagesVues: 90 },
      precedent: { visites: 25, pagesVues: 50 },
      demandes,
      sources: [
        { source: '', visites: 22 },
        { source: 'www.google.com', visites: 10 },
      ],
      pages: [
        { chemin: '/', vues: 60, visites: 35 },
        { chemin: '/diagnostic', vues: 20, visites: 5 },
      ],
    });
    expect(r.mois).toHaveLength(6);
    expect(r.mois[0]).toEqual({ mois: '2026-07', visites: 4 });
    // A month without any visit has no group at all.
    expect(r.mois[1]).toEqual({ mois: '2026-08', visites: 0 });
    expect(r.mois[5]).toEqual({ mois: '2026-12', visites: 36 });

    const { requete, variables } = f.appels[1]!;
    expect(variables).toEqual({ compte: COMPTE, hote: HOTE });
    expect(requete).toContain('datetime_geq: "2026-12-03T00:00:00Z"');
    expect(requete).toContain('datetime_leq: "2026-12-30T23:59:59Z"');
    // Robots would swamp the figures of a small site.
    expect(requete).toContain('bot: 0');
  });

  it('never asks for days Cloudflare no longer keeps: it refuses the whole query', async () => {
    const f = faux({ notOlderThan: 31 * JOUR_S, donnees: { actuel: [groupe(9, 4)] } });
    const r = await lireVisites(acces, periodes(now), demandes, f.fetch, now);
    expect(f.appels[1]!.requete).not.toContain('precedent:');
    expect(r.precedent).toBeNull();
    expect(r.mois.map((m) => m.mois)).toEqual(['2026-12']);
  });

  it('puts its refusals into words Marc can act on', async () => {
    const lire = (cle: string, f: ReturnType<typeof faux>) =>
      lireVisites({ ...acces, cle }, periodes(now), demandes, f.fetch, now).then(
        () => '',
        (e: unknown) => messageCloudflare(e),
      );
    expect(await lire('mauvaise-cle-fictive-2222-3333', faux({}))).toMatch(/refuse cette clé/);
    expect(await lire(CLE, faux({ erreur: 'not authorized for that account' }))).toMatch(
      /refuse cette clé/,
    );
    expect(await lire(CLE, faux({ erreur: 'internal error' }))).toMatch(/injoignable.*internal/);
  });
});

describe('Site web routes with Cloudflare', () => {
  let t: TestApp;
  let app: FastifyInstance;
  let secretsDir: string;
  const f = faux({ donnees: { actuel: [groupe(90, 40)], precedent: [groupe(50, 25)] } });

  beforeAll(async () => {
    t = await setupTestApp();
    secretsDir = await mkdtemp(path.join(tmpdir(), 'simatis-cloudflare-'));
    await createInstance(t.app.db, { slug: 'simatis', nom: 'SIMATIS', type: 'propre' });
    await createInstance(t.app.db, { slug: 'mandat-a', nom: 'Mandat A', type: 'mandat' });
    await setModule(t.app.db, 'simatis', 'site-web', true);
    app = buildApp({
      pool: t.app.pool,
      db: t.app.db,
      version: 'test',
      secretsDir,
      googleFetch: f.fetch,
    });
  });

  afterAll(async () => {
    await app.close();
    await t.drop();
    await rm(secretsDir, { recursive: true, force: true });
  });

  const relier = (slug: string, payload: object) =>
    app.inject({ method: 'PUT', url: `/api/i/${slug}/site-web/cloudflare`, payload });
  const lire = (chemin = '') =>
    app.inject({ method: 'GET', url: `/api/i/simatis/site-web${chemin}` });

  it('exists only where the site-web brick is on', async () => {
    expect((await relier('mandat-a', acces)).statusCode).toBe(404);
  });

  it('keeps nothing when the key or the address is wrong', async () => {
    expect((await relier('simatis', { ...acces, compte: 'x' })).statusCode).toBe(400);
    expect((await relier('simatis', { ...acces, hote: 'https://x/"}' })).statusCode).toBe(400);
    const refus = await relier('simatis', { ...acces, cle: 'mauvaise-cle-fictive-2222-3333' });
    expect(refus.statusCode).toBe(409);
    expect(refus.json<{ error: string }>().error).toMatch(/refuse cette clé/);
    expect((await lire()).json()).toMatchObject({ cloudflare: null });
    await expect(stat(path.join(secretsDir, 'simatis.env'))).rejects.toThrow();
  });

  it('checks the key, stores it out of the database, then reads the visits', async () => {
    const ok = await relier('simatis', acces);
    expect(ok.statusCode).toBe(200);
    expect(ok.body).not.toContain(CLE);
    const fichier = path.join(secretsDir, 'simatis.env');
    expect((await stat(fichier)).mode & 0o777).toBe(0o600);
    expect(await readFile(fichier, 'utf8')).toContain(CLE);
    const { rows } = await t.owner.pool.query<{ config: unknown }>('select config from instances');
    expect(JSON.stringify(rows)).not.toContain(CLE);

    const etat = await lire();
    expect(etat.json()).toMatchObject({ cloudflare: { compte: COMPTE, hote: HOTE } });
    expect(etat.body).not.toContain(CLE);

    const rapport = await lire('/rapport');
    expect(rapport.statusCode).toBe(200);
    expect(rapport.json<RapportVisites>()).toMatchObject({
      source: 'cloudflare',
      actuel: { visites: 40, pagesVues: 90 },
      demandes: { actuel: 0, precedent: 0 },
    });

    // Kept an hour, unless a refresh is asked.
    const lus = f.appels.length;
    await lire('/rapport');
    expect(f.appels).toHaveLength(lus);
    await lire('/rapport?frais=1');
    expect(f.appels.length).toBeGreaterThan(lus);
  });
});
