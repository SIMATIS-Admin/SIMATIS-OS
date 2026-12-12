import Fastify from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { createInstance, setEcrituresReelles, setModule } from '../instances/service.js';
import { registerPlanActionRoutes } from './routes.js';

describe("Plan d'action : routes du partage (mode dégradé)", () => {
  let t: TestApp;
  const SITE = { url: 'https://site.exemple/', token: 'x'.repeat(40) };
  const appelAvec = (
    partage: { site: typeof SITE | null; realWrites: boolean },
    fetch?: typeof globalThis.fetch,
  ) => {
    const f = Fastify();
    registerPlanActionRoutes(f, {
      db: t.app.db,
      partage: { ...partage, ...(fetch ? { fetch } : {}) },
    });
    return (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', u: string, payload?: unknown) =>
      f.inject({
        method,
        url: `/api/i/pp-ok/plans-action${u}`,
        ...(payload === undefined ? {} : { payload: payload as object }),
      });
  };
  const inconnu = '00000000-0000-4000-8000-000000000000';

  beforeAll(async () => {
    t = await setupTestApp();
    await createInstance(t.owner.db, { slug: 'pp-ok', nom: 'A', type: 'mandat' });
    await setModule(t.owner.db, 'pp-ok', 'plan-action', true);
    await createInstance(t.owner.db, { slug: 'pp-sans', nom: 'B', type: 'mandat' });
  });
  afterAll(async () => {
    await t.drop();
  });

  const planPret = async (appel: ReturnType<typeof appelAvec>) => {
    const { id } = (await appel('POST', '', { titre: 'Plan fictif', nature: 'formel' })).json<{
      id: string;
    }>();
    const acteur = await appel('POST', `/${id}/acteurs`, {
      camp: 'client',
      libelle: 'Dirigeante',
      profil: 'dirigeant',
    });
    await appel('PATCH', `/${id}`, { statut: 'valide' });
    return { id, acteurId: acteur.json<{ id: string }>().id };
  };

  it('cycle complet : ouvrir un accès, le lire, publier à blanc, renouveler, révoquer', async () => {
    const appel = appelAvec({ site: SITE, realWrites: false });
    const { id, acteurId } = await planPret(appel);

    const cree = await appel('POST', `/${id}/partage`, { acteurId });
    expect(cree.statusCode).toBe(200);
    const acces = cree.json<{ id: string; jeton: string; lien: string }>();
    expect(acces.lien).toBe(`https://site.exemple/plan?t=${acces.jeton}`);

    const lu = (await appel('GET', `/${id}/partage`)).json<{
      mode: string;
      acces: Record<string, unknown>[];
      retours: unknown[];
    }>();
    expect(lu.mode).toBe('a_blanc');
    expect(lu.acces).toHaveLength(1);
    expect(JSON.stringify(lu)).not.toContain(acces.jeton);

    const pub = await appel('POST', `/${id}/partage/publier`, {});
    expect(pub.statusCode).toBe(200);
    expect(pub.json<{ acces: { etat: string }[] }>().acces[0]!.etat).toBe('a_blanc');

    const renouvele = await appel('POST', `/${id}/partage/${acces.id}/renouveler`, {});
    expect(renouvele.json<{ jeton: string }>().jeton).not.toBe(acces.jeton);

    expect((await appel('DELETE', `/${id}/partage/${acces.id}`)).statusCode).toBe(200);
    const apres = (await appel('GET', `/${id}/partage`)).json<{
      acces: { revoqueLe: string | null }[];
    }>();
    expect(apres.acces[0]!.revoqueLe).not.toBeNull();
  });

  it('le mode dit « réel » seulement quand le serveur et l’espace l’autorisent', async () => {
    const appel = appelAvec({ site: SITE, realWrites: true });
    const { id } = await planPret(appel);
    expect((await appel('GET', `/${id}/partage`)).json<{ mode: string }>().mode).toBe('a_blanc');
    await setEcrituresReelles(t.owner.db, 'pp-ok', true);
    expect((await appel('GET', `/${id}/partage`)).json<{ mode: string }>().mode).toBe('reel');
    await setEcrituresReelles(t.owner.db, 'pp-ok', false);
  });

  it('sans site configuré : mode « non configuré », pas de lien, publication refusée', async () => {
    const appel = appelAvec({ site: null, realWrites: false });
    const { id, acteurId } = await planPret(appel);
    expect((await appel('GET', `/${id}/partage`)).json<{ mode: string }>().mode).toBe(
      'non_configure',
    );
    const cree = await appel('POST', `/${id}/partage`, { acteurId });
    expect(cree.json<{ lien: string | null }>().lien).toBeNull();
    expect((await appel('POST', `/${id}/partage/publier`, {})).statusCode).toBe(400);
  });

  it('refus nets : acteur inconnu, accès inconnu, plan inconnu, identifiant mal formé', async () => {
    const appel = appelAvec({ site: SITE, realWrites: false });
    const { id } = await planPret(appel);
    expect((await appel('POST', `/${id}/partage`, { acteurId: inconnu })).statusCode).toBe(400);
    expect((await appel('POST', `/${id}/partage`, {})).statusCode).toBe(400);
    expect((await appel('DELETE', `/${id}/partage/${inconnu}`)).statusCode).toBe(404);
    expect((await appel('GET', `/${inconnu}/partage`)).statusCode).toBe(404);
    expect((await appel('GET', '/pas-un-uuid/partage')).statusCode).toBe(404);
  });

  it('refuse un espace sans le module', async () => {
    const f = Fastify();
    registerPlanActionRoutes(f, { db: t.app.db, partage: { site: SITE, realWrites: false } });
    const r = await f.inject({
      method: 'GET',
      url: `/api/i/pp-sans/plans-action/${inconnu}/partage`,
    });
    expect(r.statusCode).toBe(403);
  });
});
