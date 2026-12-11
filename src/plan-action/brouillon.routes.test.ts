import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { buildApp } from '../app.js';
import { createInstance, setModule } from '../instances/service.js';
import { createToken } from '../mcp/tokens.js';
import { demanderBrouillon } from './brouillon-demande.js';
import { createPlan, getPlanComplet } from './service.js';

describe("Plan d'action : interface de l'exécuteur (premier jet)", () => {
  let t: TestApp;
  let app: ReturnType<typeof buildApp>;
  let runner: string;
  let mandat: Awaited<ReturnType<typeof setModule>>;
  const exec = (method: 'GET' | 'POST', url: string, payload?: object) =>
    app.inject({ method, url, headers: { authorization: `Bearer ${runner}` }, payload });

  beforeAll(async () => {
    t = await setupTestApp();
    await createInstance(t.owner.db, { slug: 'rb-a', nom: 'A', type: 'mandat' });
    mandat = await setModule(t.owner.db, 'rb-a', 'plan-action', true);
    await createInstance(t.owner.db, { slug: 'rb-sans', nom: 'B', type: 'mandat' });
    runner = (await createToken(t.owner.db, { nom: 'runner', portee: 'runner' })).token;
    app = buildApp({ pool: t.app.pool, db: t.app.db, version: 'test' });
  });
  afterAll(async () => {
    await app.close();
    await t.drop();
  });

  const demande = async (notes = 'Notes fictives.') => {
    const p = await createPlan(t.app.db, mandat, { titre: 'Plan fictif', nature: 'formel' });
    await demanderBrouillon(t.app.db, mandat, p.id, { source: 'notes', texte: notes });
    return p.id;
  };

  it('refuse sans jeton d’exécuteur', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/runner/plan-brouillons' });
    expect(r.statusCode).toBe(401);
  });

  it('propose les demandes en attente avec l’espace concerné', async () => {
    const id = await demande();
    const r = await exec('GET', '/api/runner/plan-brouillons');
    expect(r.statusCode).toBe(200);
    const trouve = r
      .json<{ id: string; instance: string; contexte: string }[]>()
      .find((x) => x.id === id);
    expect(trouve).toMatchObject({ instance: 'rb-a', contexte: 'Notes fictives.' });
  });

  it('un retour valide remplit le plan ; rejoué, il est ignoré', async () => {
    const id = await demande();
    const propose = {
      acteurs: [],
      chantiers: [{ titre: 'Rituel', actions: [{ titre: 'Point', debutMois: 1 }] }],
      jalons: [],
    };
    const r = await exec('POST', `/api/runner/plan-brouillons/${id}`, {
      instance: 'rb-a',
      propose,
    });
    expect(r.json()).toEqual({ ok: true });
    expect((await getPlanComplet(t.app.db, mandat, id)).chantiers.map((c) => c.titre)).toEqual([
      'Rituel',
    ]);
    const encore = await exec('POST', `/api/runner/plan-brouillons/${id}`, {
      instance: 'rb-a',
      propose,
    });
    expect(encore.json()).toEqual({ ok: false });
  });

  it('un échec rendu par l’exécuteur est conservé', async () => {
    const id = await demande();
    const r = await exec('POST', `/api/runner/plan-brouillons/${id}`, {
      instance: 'rb-a',
      erreur: 'Claude n’a pas pu rédiger le plan.',
    });
    expect(r.json()).toEqual({ ok: true });
    expect((await getPlanComplet(t.app.db, mandat, id)).plan.brouillon).toMatchObject({
      statut: 'echec',
    });
  });

  it('corps invalide : 400 ; instance inconnue : 404 ; module non activé : ignoré', async () => {
    const id = await demande();
    expect(
      (await exec('POST', `/api/runner/plan-brouillons/${id}`, { instance: 'rb-a' })).statusCode,
    ).toBe(400);
    expect(
      (
        await exec('POST', `/api/runner/plan-brouillons/${id}`, {
          instance: 'inconnue',
          erreur: 'x',
        })
      ).statusCode,
    ).toBe(404);
    const liste = await exec('GET', '/api/runner/plan-brouillons');
    expect(liste.json<{ instance: string }[]>().every((x) => x.instance !== 'rb-sans')).toBe(true);
  });
});
