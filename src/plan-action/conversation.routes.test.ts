import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { buildApp } from '../app.js';
import { createInstance, setModule } from '../instances/service.js';
import { createToken } from '../mcp/tokens.js';
import { remplirPlan } from './brouillon.js';
import { ajouterQuestion } from './conversation.js';
import { createPlan, getPlanComplet } from './service.js';

describe("Plan d'action : interface de l'exécuteur (conversation)", () => {
  let t: TestApp;
  let app: ReturnType<typeof buildApp>;
  let runner: string;
  let mandat: Awaited<ReturnType<typeof setModule>>;
  const exec = (method: 'GET' | 'POST', url: string, payload?: object) =>
    app.inject({ method, url, headers: { authorization: `Bearer ${runner}` }, payload });

  beforeAll(async () => {
    t = await setupTestApp();
    await createInstance(t.owner.db, { slug: 'cr-a', nom: 'A', type: 'mandat' });
    mandat = await setModule(t.owner.db, 'cr-a', 'plan-action', true);
    await createInstance(t.owner.db, { slug: 'cr-sans', nom: 'B', type: 'mandat' });
    runner = (await createToken(t.owner.db, { nom: 'runner', portee: 'runner' })).token;
    app = buildApp({ pool: t.app.pool, db: t.app.db, version: 'test' });
  });
  afterAll(async () => {
    await app.close();
    await t.drop();
  });

  const enAttente = async () => {
    const p = await createPlan(t.app.db, mandat, {
      titre: 'Plan fictif',
      nature: 'formel',
      demarrage: '2027-01-04',
    });
    await remplirPlan(t.app.db, mandat, p.id, {
      acteurs: [],
      chantiers: [{ titre: 'Rituel', actions: [{ titre: 'Grille', debutMois: 1 }] }],
    });
    await ajouterQuestion(t.app.db, mandat, p.id, 'Décale la grille d’un mois');
    return p.id;
  };

  it('refuse sans jeton d’exécuteur', async () => {
    expect(
      (await app.inject({ method: 'GET', url: '/api/runner/plan-conversations' })).statusCode,
    ).toBe(401);
  });

  it('propose les demandes avec le plan en texte', async () => {
    const id = await enAttente();
    const r = await exec('GET', '/api/runner/plan-conversations');
    const trouve = r
      .json<{ id: string; instance: string; plan: string }[]>()
      .find((x) => x.id === id);
    expect(trouve).toMatchObject({ instance: 'cr-a' });
    expect(trouve!.plan).toContain('1.1 | Grille');
  });

  it('un retour valide ajoute la réponse ; rejoué, il est ignoré', async () => {
    const id = await enAttente();
    const reponse = { texte: 'Voici.', operations: [{ op: 'decaler', action: '1.1', mois: 1 }] };
    const r = await exec('POST', `/api/runner/plan-conversations/${id}`, {
      instance: 'cr-a',
      reponse,
    });
    expect(r.json()).toEqual({ ok: true });
    const m = (await getPlanComplet(t.app.db, mandat, id)).plan.conversation!.messages.at(-1)!;
    expect(m).toMatchObject({ de: 'claude', statut: 'en_attente' });
    const encore = await exec('POST', `/api/runner/plan-conversations/${id}`, {
      instance: 'cr-a',
      reponse,
    });
    expect(encore.json()).toEqual({ ok: false });
  });

  it('un échec rendu par l’exécuteur est conservé ; corps invalide 400 ; instance inconnue 404', async () => {
    const id = await enAttente();
    const r = await exec('POST', `/api/runner/plan-conversations/${id}`, {
      instance: 'cr-a',
      erreur: 'Claude n’a pas pu répondre. Réessayez.',
    });
    expect(r.json()).toEqual({ ok: true });
    expect((await getPlanComplet(t.app.db, mandat, id)).plan.conversation!.erreur).toMatch(
      /Réessayez/,
    );
    expect(
      (await exec('POST', `/api/runner/plan-conversations/${id}`, { instance: 'cr-a' })).statusCode,
    ).toBe(400);
    expect(
      (
        await exec('POST', `/api/runner/plan-conversations/${id}`, {
          instance: 'inconnue',
          erreur: 'x',
        })
      ).statusCode,
    ).toBe(404);
    const liste = await exec('GET', '/api/runner/plan-conversations');
    expect(liste.json<{ instance: string }[]>().every((x) => x.instance !== 'cr-sans')).toBe(true);
  });
});
