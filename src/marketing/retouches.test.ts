import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { buildApp } from '../app.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { createInstance, getInstanceBySlug, setModule } from '../instances/service.js';
import { createToken } from '../mcp/tokens.js';
import { marketingPublications } from './schema.js';

describe('Marketing : retouches demandées', () => {
  let t: TestApp;
  let app: FastifyInstance;
  let moi: Instance;
  let jeton: string;
  let id: string;
  const api = (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: object) =>
    app.inject({
      method,
      url,
      headers: url.startsWith('/api/runner') ? { authorization: `Bearer ${jeton}` } : {},
      ...(payload ? { payload } : {}),
    });
  const base = () => `/api/i/moi/marketing/publications/${id}`;
  const lire = async () => {
    const [p] = await withInstance(t.app.db, moi.id, (tx) =>
      tx.select().from(marketingPublications).where(eq(marketingPublications.id, id)),
    );
    return p!;
  };
  const attente = async () =>
    (await api('GET', '/api/runner/marketing-retouches')).json<
      { id: string; instance: string; texte: string; theme: string; matiere: string }[]
    >();
  const rendre = (corps: object) =>
    api('POST', `/api/runner/marketing-retouches/${id}`, { instance: 'moi', ...corps });

  beforeAll(async () => {
    t = await setupTestApp();
    await createInstance(t.owner.db, { slug: 'moi', nom: 'Mon activité', type: 'propre' });
    await setModule(t.owner.db, 'moi', 'marketing', true);
    moi = (await getInstanceBySlug(t.app.db, 'moi'))!;
    jeton = (await createToken(t.owner.db, { nom: 'runner', portee: 'runner' })).token;
    app = buildApp({ pool: t.app.pool, db: t.app.db, version: 'test', lectureRole: t.lectureRole });
    await app.ready();
    const [p] = await withInstance(t.app.db, moi.id, (tx) =>
      tx
        .insert(marketingPublications)
        .values({
          instanceId: moi.id,
          jour: '2099-01-05',
          theme: 'Terrain',
          texte: 'Texte initial',
          matiere: 'Faits fictifs',
          origine: 'claude',
        })
        .returning(),
    );
    id = p!.id;
  });
  afterAll(async () => {
    await app.close();
    await t.drop();
  });

  it('enregistre une seule demande et la donne à l’exécuteur', async () => {
    await api('POST', `${base()}/retouche`, { genre: 'raccourcir' });
    await api('POST', `${base()}/retouche`, { genre: 'autre' });
    expect((await lire()).retouche).toMatchObject({ statut: 'demandee', genre: 'raccourcir' });
    expect(await attente()).toMatchObject([
      { id, instance: 'moi', texte: 'Texte initial', theme: 'Terrain', matiere: 'Faits fictifs' },
    ]);
  });

  it('pose la proposition sans rien écraser, même si le texte a changé', async () => {
    await api('PATCH', base(), { texte: 'Retouché à la main' });
    await rendre({ propose: 'Plus court' });
    const p = await lire();
    expect(p.texte).toBe('Retouché à la main');
    expect(p.retouche).toMatchObject({
      statut: 'prete',
      base: 'Texte initial',
      propose: 'Plus court',
    });
    expect(await attente()).toEqual([]);
  });

  it('applique ou écarte la proposition', async () => {
    expect((await api('POST', `${base()}/retouche/appliquer`, {})).statusCode).toBe(200);
    expect(await lire()).toMatchObject({ texte: 'Plus court', modifiee: true, retouche: null });
    await api('POST', `${base()}/retouche`, { genre: 'direct' });
    await api('DELETE', `${base()}/retouche`);
    expect((await lire()).retouche).toBeNull();
    expect((await api('POST', `${base()}/retouche/appliquer`, {})).statusCode).toBe(400);
  });

  it('note un échec', async () => {
    await api('POST', `${base()}/retouche`, { genre: 'direct' });
    await rendre({ erreur: 'Claude n’a pas répondu : réessayez.' });
    expect((await lire()).retouche).toMatchObject({ statut: 'echec' });
  });

  it('ignore le résultat d’une publication publiée entre-temps, et refuse d’en demander', async () => {
    await api('POST', `${base()}/retouche`, { genre: 'autre' });
    await api('PATCH', base(), { publiee: true });
    expect(await attente()).toEqual([]);
    expect((await rendre({ propose: 'Trop tard' })).json()).toEqual({ ok: false });
    expect((await api('POST', `${base()}/retouche`, { genre: 'autre' })).statusCode).toBe(400);
  });

  it('refuse l’exécuteur sans jeton', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/runner/marketing-retouches' });
    expect(r.statusCode).toBe(401);
  });
});
