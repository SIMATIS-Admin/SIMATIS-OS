import Fastify from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { createInstance, setModule } from '../instances/service.js';
import { registerPlanActionRoutes } from './routes.js';

describe("Plan d'action : routes", () => {
  let t: TestApp;
  const app = () => {
    const f = Fastify();
    registerPlanActionRoutes(f, { db: t.app.db });
    return f;
  };
  const url = (slug: string, suite = '') => `/api/i/${slug}/plans-action${suite}`;
  const POST = (u: string, payload: unknown) =>
    app().inject({ method: 'POST', url: u, payload: payload as object });

  beforeAll(async () => {
    t = await setupTestApp();
    await createInstance(t.owner.db, { slug: 'pr-ok', nom: 'A', type: 'mandat' });
    await setModule(t.owner.db, 'pr-ok', 'plan-action', true);
    await createInstance(t.owner.db, { slug: 'pr-sans', nom: 'B', type: 'mandat' });
  });
  afterAll(async () => {
    await t.drop();
  });

  const creerPlan = async () =>
    (await POST(url('pr-ok'), { titre: 'Plan fictif', nature: 'formel' })).json<{ id: string }>();

  it('GET renvoie 403 sans le module plan-action', async () => {
    expect((await app().inject({ method: 'GET', url: url('pr-sans') })).statusCode).toBe(403);
  });

  it('instance inconnue : 404', async () => {
    expect((await app().inject({ method: 'GET', url: url('inconnue') })).statusCode).toBe(404);
  });

  it('POST crée un plan formel puis GET le liste', async () => {
    const crea = await POST(url('pr-ok'), { titre: 'Plan fictif', nature: 'formel' });
    expect(crea.statusCode).toBe(200);
    const liste = await app().inject({ method: 'GET', url: url('pr-ok') });
    expect(liste.json<{ id: string }[]>().map((p) => p.id)).toContain(
      crea.json<{ id: string }>().id,
    );
  });

  it('POST avec un titre vide ou une nature inconnue : 400 avec un message', async () => {
    const vide = await POST(url('pr-ok'), { titre: '  ', nature: 'formel' });
    expect(vide.statusCode).toBe(400);
    expect(vide.json<{ error: string }>().error).toBe('Titre requis');
    expect((await POST(url('pr-ok'), { titre: 'X', nature: 'autre' })).statusCode).toBe(400);
  });

  it("POST d'un plan commercial dans un mandat : 400", async () => {
    const res = await POST(url('pr-ok'), { titre: 'X', nature: 'commercial' });
    expect(res.statusCode).toBe(400);
  });

  it('GET du plan renvoie le plan complet ; PATCH le modifie', async () => {
    const { id } = await creerPlan();
    const complet = await app().inject({ method: 'GET', url: url('pr-ok', `/${id}`) });
    expect(complet.json<{ plan: { id: string }; chantiers: unknown[] }>()).toMatchObject({
      plan: { id },
      chantiers: [],
    });
    const maj = await app().inject({
      method: 'PATCH',
      url: url('pr-ok', `/${id}`),
      payload: { statut: 'valide' },
    });
    expect(maj.json<{ statut: string }>().statut).toBe('valide');
  });

  it("POST d'une action avec une fin avant le début : 400 et le message de la règle", async () => {
    const { id } = await creerPlan();
    const chantier = await POST(url('pr-ok', `/${id}/chantiers`), { titre: 'Chantier fictif' });
    expect(chantier.statusCode).toBe(200);
    const res = await POST(url('pr-ok', `/${id}/actions`), {
      chantierId: chantier.json<{ id: string }>().id,
      titre: 'Action',
      debut: '2027-03-10',
      fin: '2027-03-01',
    });
    expect(res.statusCode).toBe(400);
    expect(res.json<{ error: string }>().error).toBe('La fin précède le début');
  });

  it('PATCH puis DELETE d’un élément', async () => {
    const { id } = await creerPlan();
    const chantier = (await POST(url('pr-ok', `/${id}/chantiers`), { titre: 'C' })).json<{
      id: string;
    }>();
    const maj = await app().inject({
      method: 'PATCH',
      url: url('pr-ok', `/${id}/chantiers/${chantier.id}`),
      payload: { titre: 'Renommé' },
    });
    expect(maj.statusCode).toBe(200);
    const sup = await app().inject({
      method: 'DELETE',
      url: url('pr-ok', `/${id}/chantiers/${chantier.id}`),
    });
    expect(sup.json()).toEqual({ ok: true });
    const encore = await app().inject({
      method: 'DELETE',
      url: url('pr-ok', `/${id}/chantiers/${chantier.id}`),
    });
    expect(encore.statusCode).toBe(404);
  });

  it('un identifiant qui n’est pas un UUID : 404 ; un genre inconnu : 404', async () => {
    const { id } = await creerPlan();
    expect(
      (await app().inject({ method: 'GET', url: url('pr-ok', '/pas-un-uuid') })).statusCode,
    ).toBe(404);
    expect((await POST(url('pr-ok', `/${id}/inconnu`), { titre: 'X' })).statusCode).toBe(404);
    expect(
      (
        await app().inject({
          method: 'DELETE',
          url: url('pr-ok', `/${id}/chantiers/pas-un-uuid`),
        })
      ).statusCode,
    ).toBe(404);
  });

  it('GET d’un plan inexistant : 404', async () => {
    const res = await app().inject({
      method: 'GET',
      url: url('pr-ok', '/00000000-0000-4000-8000-000000000000'),
    });
    expect(res.statusCode).toBe(404);
  });

  it('DELETE du plan renvoie ok et le plan disparaît', async () => {
    const { id } = await creerPlan();
    const sup = await app().inject({ method: 'DELETE', url: url('pr-ok', `/${id}`) });
    expect(sup.json()).toEqual({ ok: true });
    expect((await app().inject({ method: 'GET', url: url('pr-ok', `/${id}`) })).statusCode).toBe(
      404,
    );
  });

  describe('POST /decaler', () => {
    const planAvecDemarrage = async (demarrage?: string) => {
      const p = (
        await POST(url('pr-ok'), {
          titre: 'Plan fictif',
          nature: 'formel',
          ...(demarrage ? { demarrage } : {}),
        })
      ).json<{ id: string }>();
      return p.id;
    };

    it('décale le plan et répond avec le nombre de jours', async () => {
      const id = await planAvecDemarrage('2027-01-04');
      const r = await POST(url('pr-ok', `/${id}/decaler`), { demarrage: '2027-01-11' });
      expect(r.statusCode).toBe(200);
      expect(r.json<{ jours: number; plan: { demarrage: string } }>()).toMatchObject({
        jours: 7,
        plan: { demarrage: '2027-01-11' },
      });
    });

    it('refuse un plan sans démarrage : 400 avec un message', async () => {
      const id = await planAvecDemarrage();
      const r = await POST(url('pr-ok', `/${id}/decaler`), { demarrage: '2027-01-11' });
      expect(r.statusCode).toBe(400);
      expect(r.json<{ error: string }>().error).toMatch(/démarrage/);
    });

    it('refuse une date invalide ou absente : 400', async () => {
      const id = await planAvecDemarrage('2027-01-04');
      expect((await POST(url('pr-ok', `/${id}/decaler`), { demarrage: 'demain' })).statusCode).toBe(
        400,
      );
      expect((await POST(url('pr-ok', `/${id}/decaler`), {})).statusCode).toBe(400);
    });

    it('identifiant non UUID : 404 ; sans le module : 403', async () => {
      expect(
        (await POST(url('pr-ok', '/pas-un-uuid/decaler'), { demarrage: '2027-01-11' })).statusCode,
      ).toBe(404);
      expect(
        (
          await POST(url('pr-sans', '/00000000-0000-4000-8000-000000000000/decaler'), {
            demarrage: '2027-01-11',
          })
        ).statusCode,
      ).toBe(403);
    });
  });
});
