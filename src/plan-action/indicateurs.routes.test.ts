import Fastify from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { createInstance, setModule } from '../instances/service.js';
import { registerPlanActionRoutes } from './routes.js';

describe("Plan d'action : routes des indicateurs", () => {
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
  const url = (suite = '') => `/api/i/ir-ok/plans-action${suite}`;
  const inconnu = '00000000-0000-4000-8000-000000000000';

  beforeAll(async () => {
    t = await setupTestApp();
    await createInstance(t.owner.db, { slug: 'ir-ok', nom: 'A', type: 'mandat' });
    await setModule(t.owner.db, 'ir-ok', 'plan-action', true);
    await createInstance(t.owner.db, { slug: 'ir-sans', nom: 'B', type: 'mandat' });
  });
  afterAll(async () => {
    await t.drop();
  });

  const planValide = async () => {
    const { id } = (await appel('POST', url(), { titre: 'Plan fictif', nature: 'formel' })).json<{
      id: string;
    }>();
    await appel('PATCH', url(`/${id}`), { statut: 'valide' });
    return id;
  };

  it('cycle complet : créer, lister avec le catalogue, relever, saisir, supprimer', async () => {
    const id = await planValide();
    const crea = await appel('POST', url(`/${id}/indicateurs`), {
      libelle: 'Rendez-vous',
      mesure: 'rdv',
      frequence: 'mois',
      cible: 8,
    });
    expect(crea.statusCode).toBe(200);
    const ind = crea.json<{ id: string; unite: string }>();
    expect(ind.unite).toBe('nombre');

    const liste = (await appel('GET', url(`/${id}/indicateurs`))).json<{
      catalogue: { mesure: string; libelle: string; unite: string; nature: string }[];
      indicateurs: { id: string; releves: { origine: string }[] }[];
    }>();
    expect(liste.catalogue.map((c) => c.mesure)).toContain('pipeline');
    expect(liste.catalogue.find((c) => c.mesure === 'pipeline')).toMatchObject({
      libelle: 'Pipeline ouvert',
      unite: 'euros',
      nature: 'instant',
    });
    expect(liste.indicateurs.map((i) => i.id)).toEqual([ind.id]);
    expect(liste.indicateurs[0]!.releves[0]!.origine).toBe('auto');

    const relevee = await appel('POST', url(`/${id}/indicateurs/relever`), {});
    expect(relevee.statusCode).toBe(200);
    expect(relevee.json<{ indicateurs: unknown[] }>().indicateurs).toHaveLength(1);

    const modif = await appel('PATCH', url(`/${id}/indicateurs/${ind.id}`), { cible: 12 });
    expect(modif.json<{ cible: number }>().cible).toBe(12);

    const saisi = await appel('POST', url(`/${id}/indicateurs/${ind.id}/releves`), {
      periode: '2027-01-17',
      valeur: 5,
    });
    expect(saisi.json()).toEqual({ periode: '2027-01-01', valeur: 5, origine: 'manuel' });
    expect(
      (await appel('DELETE', url(`/${id}/indicateurs/${ind.id}/releves/2027-01-01`))).statusCode,
    ).toBe(200);
    expect((await appel('DELETE', url(`/${id}/indicateurs/${ind.id}`))).statusCode).toBe(200);
    expect(
      (await appel('GET', url(`/${id}/indicateurs`))).json<{ indicateurs: [] }>().indicateurs,
    ).toEqual([]);
  });

  it('refuse les entrées invalides et les identifiants inconnus', async () => {
    const id = await planValide();
    expect(
      (await appel('POST', url(`/${id}/indicateurs`), { libelle: '', mesure: 'rdv' })).statusCode,
    ).toBe(400);
    expect(
      (await appel('POST', url(`/${id}/indicateurs`), { libelle: 'X', mesure: 'zzz' })).statusCode,
    ).toBe(400);
    expect((await appel('GET', url('/pas-un-uuid/indicateurs'))).statusCode).toBe(404);
    expect((await appel('GET', url(`/${inconnu}/indicateurs`))).statusCode).toBe(404);
    expect(
      (await appel('PATCH', url(`/${id}/indicateurs/${inconnu}`), { cible: 1 })).statusCode,
    ).toBe(404);
    expect((await appel('DELETE', url(`/${id}/indicateurs/pas-un-uuid`))).statusCode).toBe(404);
    const ind = (
      await appel('POST', url(`/${id}/indicateurs`), { libelle: 'Manuel', mesure: 'manuelle' })
    ).json<{ id: string }>();
    expect(
      (
        await appel('POST', url(`/${id}/indicateurs/${ind.id}/releves`), {
          periode: 'hier',
          valeur: 1,
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (await appel('DELETE', url(`/${id}/indicateurs/${ind.id}/releves/2027-01-01`))).statusCode,
    ).toBe(404);
    expect(
      (await appel('DELETE', url(`/${id}/indicateurs/${ind.id}/releves/pas-un-jour`))).statusCode,
    ).toBe(404);
  });

  it('refuse un espace sans le module', async () => {
    expect(
      (await appel('GET', `/api/i/ir-sans/plans-action/${inconnu}/indicateurs`)).statusCode,
    ).toBe(403);
  });
});
