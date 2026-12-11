import Fastify from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { createInstance, setModule } from '../instances/service.js';
import { registerPlanActionRoutes } from './routes.js';

describe("Plan d'action : routes des revues", () => {
  let t: TestApp;
  const app = () => {
    const f = Fastify();
    registerPlanActionRoutes(f, { db: t.app.db });
    return f;
  };
  const url = (suite = '') => `/api/i/rr-ok/plans-action${suite}`;
  const appel = (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', u: string, payload?: unknown) =>
    app().inject({
      method,
      url: u,
      ...(payload === undefined ? {} : { payload: payload as object }),
    });
  const inconnu = '00000000-0000-4000-8000-000000000000';

  beforeAll(async () => {
    t = await setupTestApp();
    await createInstance(t.owner.db, { slug: 'rr-ok', nom: 'A', type: 'mandat' });
    await setModule(t.owner.db, 'rr-ok', 'plan-action', true);
    await createInstance(t.owner.db, { slug: 'rr-sans', nom: 'B', type: 'mandat' });
  });
  afterAll(async () => {
    await t.drop();
  });

  const planValide = async () => {
    const { id } = (await appel('POST', url(), { titre: 'Plan fictif', nature: 'formel' })).json<{
      id: string;
    }>();
    const { id: chantierId } = (
      await appel('POST', url(`/${id}/chantiers`), { titre: 'Méthode' })
    ).json<{ id: string }>();
    await appel('POST', url(`/${id}/actions`), { chantierId, titre: 'Grille' });
    await appel('PATCH', url(`/${id}`), { statut: 'valide' });
    return id;
  };

  it('cycle complet : préparer, lister, écrire le compte rendu, demander les décisions, tenir', async () => {
    const id = await planValide();
    const crea = await appel('POST', url(`/${id}/revues`), { date: '2027-04-01' });
    expect(crea.statusCode).toBe(200);
    const revue = crea.json<{ id: string; statut: string; date: string }>();
    expect(revue).toMatchObject({ statut: 'preparee', date: '2027-04-01' });
    const liste = (await appel('GET', url(`/${id}/revues`))).json<{ id: string }[]>();
    expect(liste.map((r) => r.id)).toEqual([revue.id]);

    const ecrit = await appel('PATCH', url(`/${id}/revues/${revue.id}`), {
      compteRendu: 'Décaler la grille.',
    });
    expect(ecrit.json<{ compteRendu: string }>().compteRendu).toBe('Décaler la grille.');

    expect((await appel('POST', url(`/${id}/revues/${revue.id}/decisions`), {})).statusCode).toBe(
      200,
    );
    const plan = (await appel('GET', url(`/${id}`))).json<{
      plan: { conversation: { enCours: unknown; messages: { texte: string }[] } };
    }>();
    expect(plan.plan.conversation.enCours).not.toBeNull();
    expect(plan.plan.conversation.messages.at(-1)?.texte).toContain('Décaler la grille.');

    const tenue = await appel('PATCH', url(`/${id}/revues/${revue.id}`), { statut: 'tenue' });
    expect(tenue.json<{ statut: string }>().statut).toBe('tenue');
  });

  it('refuse avec un message : brouillon, jalon inconnu, compte rendu vide, revue tenue supprimée', async () => {
    const brouillon = (await appel('POST', url(), { titre: 'Brouillon', nature: 'formel' })).json<{
      id: string;
    }>().id;
    const r1 = await appel('POST', url(`/${brouillon}/revues`), {});
    expect(r1.statusCode).toBe(400);
    expect(r1.json<{ error: string }>().error).toBe('Validez le plan avant de préparer une revue.');

    const id = await planValide();
    expect((await appel('POST', url(`/${id}/revues`), { jalonId: inconnu })).statusCode).toBe(400);
    const { id: revueId } = (await appel('POST', url(`/${id}/revues`), {})).json<{ id: string }>();
    const vide = await appel('POST', url(`/${id}/revues/${revueId}/decisions`), {});
    expect(vide.statusCode).toBe(400);
    await appel('PATCH', url(`/${id}/revues/${revueId}`), { statut: 'tenue' });
    expect((await appel('DELETE', url(`/${id}/revues/${revueId}`))).statusCode).toBe(400);
  });

  it('corps invalide : 400 ; revue ou plan inconnus : 404 ; sans module : 403', async () => {
    const id = await planValide();
    expect((await appel('POST', url(`/${id}/revues`), { date: 'demain' })).statusCode).toBe(400);
    const { id: revueId } = (await appel('POST', url(`/${id}/revues`), {})).json<{ id: string }>();
    expect(
      (await appel('PATCH', url(`/${id}/revues/${revueId}`), { statut: 'preparee' })).statusCode,
    ).toBe(400);
    expect(
      (await appel('PATCH', url(`/${id}/revues/${inconnu}`), { compteRendu: 'x' })).statusCode,
    ).toBe(404);
    expect((await appel('GET', url(`/${inconnu}/revues`))).statusCode).toBe(404);
    expect((await appel('GET', url('/pas-un-id/revues'))).statusCode).toBe(404);
    expect((await appel('GET', `/api/i/rr-sans/plans-action/${inconnu}/revues`)).statusCode).toBe(
      403,
    );
  });

  it('supprimer une revue préparée', async () => {
    const id = await planValide();
    const { id: revueId } = (await appel('POST', url(`/${id}/revues`), {})).json<{ id: string }>();
    expect((await appel('DELETE', url(`/${id}/revues/${revueId}`))).statusCode).toBe(200);
    expect((await appel('GET', url(`/${id}/revues`))).json()).toEqual([]);
  });
});
