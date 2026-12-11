import Fastify from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { createInstance, setModule } from '../instances/service.js';
import { registerPlanActionRoutes } from './routes.js';

describe("Plan d'action : routes des dates du contrat", () => {
  let t: TestApp;
  const appel = (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', u: string, payload?: unknown) => {
    const f = Fastify();
    registerPlanActionRoutes(f, { db: t.app.db });
    return f.inject({
      method,
      url: u,
      ...(payload === undefined ? {} : { payload: payload as object }),
    });
  };
  const url = (suite = '') => `/api/i/ctr-ok/plans-action${suite}`;
  const inconnu = '00000000-0000-4000-8000-000000000000';

  beforeAll(async () => {
    t = await setupTestApp();
    await createInstance(t.owner.db, { slug: 'ctr-ok', nom: 'A', type: 'mandat' });
    await setModule(t.owner.db, 'ctr-ok', 'plan-action', true);
    await createInstance(t.owner.db, { slug: 'ctr-sans', nom: 'B', type: 'mandat' });
  });
  afterAll(async () => {
    await t.drop();
  });

  const creerPlan = async () =>
    (await appel('POST', url(), { titre: 'Plan fictif', nature: 'formel' })).json<{ id: string }>()
      .id;

  it('ajoute, liste, modifie et supprime une date du contrat', async () => {
    const id = await creerPlan();
    const crea = await appel('POST', url(`/${id}/contrat`), {
      libelle: 'Fin de phase 1',
      date: '2027-06-30',
    });
    expect(crea.statusCode).toBe(200);
    const d = crea.json<{ id: string; date: string }>();
    expect(d.date).toBe('2027-06-30');

    const liste = (await appel('GET', url(`/${id}/contrat`))).json<{ id: string }[]>();
    expect(liste.map((x) => x.id)).toEqual([d.id]);

    const modif = await appel('PATCH', url(`/${id}/contrat/${d.id}`), { date: '2027-07-31' });
    expect(modif.json<{ date: string }>().date).toBe('2027-07-31');

    expect((await appel('DELETE', url(`/${id}/contrat/${d.id}`))).statusCode).toBe(200);
    expect((await appel('GET', url(`/${id}/contrat`))).json()).toEqual([]);
  });

  it('refuse les entrées invalides et les identifiants inconnus', async () => {
    const id = await creerPlan();
    expect(
      (await appel('POST', url(`/${id}/contrat`), { libelle: '', date: '2027-06-30' })).statusCode,
    ).toBe(400);
    expect(
      (await appel('POST', url(`/${id}/contrat`), { libelle: 'Fin', date: 'demain' })).statusCode,
    ).toBe(400);
    expect((await appel('GET', url('/pas-un-uuid/contrat'))).statusCode).toBe(404);
    expect((await appel('GET', url(`/${inconnu}/contrat`))).statusCode).toBe(404);
    expect(
      (await appel('PATCH', url(`/${id}/contrat/${inconnu}`), { date: '2027-01-01' })).statusCode,
    ).toBe(404);
    expect((await appel('DELETE', url(`/${id}/contrat/pas-un-uuid`))).statusCode).toBe(404);
  });

  it('refuse un espace sans le module', async () => {
    const res = await appel('GET', `/api/i/ctr-sans/plans-action/${inconnu}/contrat`);
    expect(res.statusCode).toBe(403);
  });
});
