import Fastify from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import type { Instance } from '../instances/schema.js';
import { createInstance, setModule } from '../instances/service.js';
import { registerPlanActionRoutes } from './routes.js';
import { creerTacheLiee } from './taches.js';

describe("Plan d'action : route des tâches liées", () => {
  let t: TestApp;
  let mandat: Instance;
  const appel = (u: string, method: 'GET' | 'POST' = 'GET', payload?: object) => {
    const f = Fastify();
    registerPlanActionRoutes(f, { db: t.app.db });
    return f.inject({ method, url: u, ...(payload ? { payload } : {}) });
  };
  const url = (suite = '') => `/api/i/tr-ok/plans-action${suite}`;

  beforeAll(async () => {
    t = await setupTestApp();
    await createInstance(t.owner.db, { slug: 'tr-ok', nom: 'A', type: 'mandat' });
    mandat = await setModule(t.owner.db, 'tr-ok', 'plan-action', true);
    await createInstance(t.owner.db, { slug: 'tr-sans', nom: 'B', type: 'mandat' });
  });
  afterAll(async () => {
    await t.drop();
  });

  it('renvoie les tâches du plan par action, vide si aucune', async () => {
    const { id } = (await appel(url(), 'POST', { titre: 'Plan fictif', nature: 'formel' })).json<{
      id: string;
    }>();
    const { id: chantierId } = (
      await appel(url(`/${id}/chantiers`), 'POST', { titre: 'Méthode' })
    ).json<{ id: string }>();
    const { id: actionId } = (
      await appel(url(`/${id}/actions`), 'POST', { chantierId, titre: 'Grille' })
    ).json<{ id: string }>();
    expect((await appel(url(`/${id}/taches`))).json()).toEqual({});

    await creerTacheLiee(t.app.db, mandat, actionId, { titre: 'Préparer la grille' });
    const res = await appel(url(`/${id}/taches`));
    expect(res.statusCode).toBe(200);
    expect(res.json<Record<string, { titre: string; fait: boolean }[]>>()[actionId]).toMatchObject([
      { titre: 'Préparer la grille', fait: false },
    ]);
  });

  it('refuse un identifiant mal formé et un espace sans le module', async () => {
    expect((await appel(url('/pas-un-uuid/taches'))).statusCode).toBe(404);
    expect(
      (await appel('/api/i/tr-sans/plans-action/00000000-0000-4000-8000-000000000000/taches'))
        .statusCode,
    ).toBeGreaterThanOrEqual(400);
  });
});
