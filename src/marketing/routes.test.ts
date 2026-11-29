import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { buildApp } from '../app.js';
import { createInstance, setModule } from '../instances/service.js';
import type { ContenuPlan } from './contenu.js';

type Publication = {
  id: string;
  jour: string;
  theme: string;
  texte: string;
  origine: string;
  modifiee: boolean;
  etat: string;
};
type Vue = {
  semaine: string;
  plan: { cible: string } | null;
  brouillon: { cible: string } | null;
  planEchu: boolean;
  publications: Publication[];
};

const plan: ContenuPlan = {
  cible: 'Dirigeants fictifs',
  objectif: 'Des rendez-vous',
  debut: '2026-12-01',
  fin: '2099-12-31',
  themes: [{ nom: 'Terrain', message: 'Une scène', jour: 1, mois: ['2099-01'] }],
};

describe('Marketing : plan et publications', () => {
  let t: TestApp;
  let app: FastifyInstance;
  const url = (chemin = '', slug = 'moi') => `/api/i/${slug}/marketing${chemin}`;
  const api = (method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', u: string, payload?: object) =>
    app.inject({ method, url: u, ...(payload ? { payload } : {}) });
  const vue = async (semaine = '2099-01-05') =>
    (await api('GET', url(`?semaine=${semaine}`))).json<Vue>();

  beforeAll(async () => {
    t = await setupTestApp();
    await createInstance(t.owner.db, { slug: 'moi', nom: 'Mon activité', type: 'propre' });
    await createInstance(t.owner.db, { slug: 'sans', nom: 'Sans module', type: 'propre' });
    await createInstance(t.owner.db, { slug: 'mandat', nom: 'Mandat fictif', type: 'mandat' });
    await setModule(t.owner.db, 'moi', 'marketing', true);
    await setModule(t.owner.db, 'mandat', 'marketing', true);
    app = buildApp({ pool: t.app.pool, db: t.app.db, version: 'test', lectureRole: t.lectureRole });
    await app.ready();
  });
  afterAll(async () => {
    await app.close();
    await t.drop();
  });

  it("n'existe que dans Mon activité avec le module", async () => {
    for (const slug of ['sans', 'mandat']) {
      const r = await api('GET', url('', slug));
      expect(r.statusCode).toBe(404);
      expect(r.json()).toEqual({ error: 'Pas de marketing dans cette instance' });
    }
  });

  it('enregistre le plan actif et refuse un jour hors semaine', async () => {
    expect((await vue()).plan).toBeNull();
    expect((await api('PUT', url('/plan'), plan)).statusCode).toBe(200);
    expect((await api('PUT', url('/plan'), { ...plan, cible: 'PME' })).statusCode).toBe(200);
    expect(await vue()).toMatchObject({ plan: { cible: 'PME' }, planEchu: false });
    const refus = await api('PUT', url('/plan'), {
      ...plan,
      themes: [{ ...plan.themes[0], jour: 6 }],
    });
    expect(refus.statusCode).toBe(400);
  });

  it("importe, ne remplace qu'après confirmation, et protège le publié", async () => {
    const jour = '2099-01-06';
    expect(
      (await api('PUT', url(`/publications/${jour}/import`), { texte: 'Un' })).statusCode,
    ).toBe(200);
    const [p] = (await vue()).publications;
    expect(p).toMatchObject({ jour, origine: 'importee', theme: '', texte: 'Un' });
    const pris = await api('PUT', url(`/publications/${jour}/import`), { texte: 'Deux' });
    expect(pris.statusCode).toBe(409);
    await api('PUT', url(`/publications/${jour}/import`), { texte: 'Deux', remplacer: true });
    expect((await vue()).publications[0]?.texte).toBe('Deux');

    await api('PATCH', url(`/publications/${p?.id}`), { texte: 'Trois' });
    expect((await vue()).publications[0]).toMatchObject({ texte: 'Trois', modifiee: true });
    await api('PATCH', url(`/publications/${p?.id}`), { publiee: true });
    expect((await vue()).publications[0]?.etat).toBe('publiee');
    const surPubliee = await api('PUT', url(`/publications/${jour}/import`), {
      texte: 'Quatre',
      remplacer: true,
    });
    expect(surPubliee.statusCode).toBe(400);
    await api('PATCH', url(`/publications/${p?.id}`), { publiee: false });
    expect((await vue()).publications[0]?.etat).toBe('a_relire');
  });

  it('refuse un identifiant inconnu et une date mal formée', async () => {
    expect((await api('PATCH', url('/publications/pas-un-id'), { texte: 'x' })).statusCode).toBe(
      400,
    );
    expect((await api('GET', url('?semaine=bientot'))).statusCode).toBe(400);
  });

  it('adopte ou écarte un brouillon de plan', async () => {
    const { deposerBrouillon } = await import('./service.js');
    const { getInstanceBySlug } = await import('../instances/service.js');
    const { withInstance } = await import('../db/context.js');
    const moi = await getInstanceBySlug(t.app.db, 'moi');
    await withInstance(t.app.db, moi!.id, (tx) =>
      deposerBrouillon(tx, { ...plan, cible: 'Brouillon' }),
    );
    expect((await vue()).brouillon?.cible).toBe('Brouillon');
    await api('POST', url('/plan/adopter'), {});
    expect(await vue()).toMatchObject({ plan: { cible: 'Brouillon' }, brouillon: null });
    await withInstance(t.app.db, moi!.id, (tx) => deposerBrouillon(tx, plan));
    await api('DELETE', url('/plan/brouillon'), {});
    expect(await vue()).toMatchObject({ plan: { cible: 'Brouillon' }, brouillon: null });
  });
});
