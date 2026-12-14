import Fastify from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { entreprises } from '../crm/schema.js';
import {
  archiveInstance,
  createInstance,
  getInstanceBySlug,
  setModule,
} from '../instances/service.js';
import { registerPlanActionRoutes } from './routes.js';

// L'espace de Marc montre aussi les plans de ses mandats actifs (données fictives).
describe("Plan d'action : plans des mandats vus depuis l'espace de Marc", () => {
  let t: TestApp;
  const app = () => {
    const f = Fastify();
    registerPlanActionRoutes(f, { db: t.app.db });
    return f;
  };
  const url = (slug: string, suite = '') => `/api/i/${slug}/plans-action${suite}`;
  // Chaque plan du jeu d'essai doit vraiment exister, sinon l'exclusion ne prouverait rien.
  const creer = async (slug: string, payload: Record<string, string>) => {
    const res = await app().inject({ method: 'POST', url: url(slug), payload });
    expect(res.statusCode).toBe(200);
    return res.json<{ id: string }>();
  };
  type Ligne = { id: string; titre: string; instanceSlug: string; instanceNom: string };
  const mandats = async (slug: string) => {
    const res = await app().inject({ method: 'GET', url: url(slug, '/mandats') });
    return { code: res.statusCode, lignes: res.statusCode === 200 ? res.json<Ligne[]>() : [] };
  };

  beforeAll(async () => {
    t = await setupTestApp();
    const espace = async (slug: string, type: 'propre' | 'mandat', module = true) => {
      await createInstance(t.owner.db, { slug, nom: `Nom ${slug}`, type });
      if (module) await setModule(t.owner.db, slug, 'plan-action', true);
    };
    await espace('pm-moi', 'propre');
    await espace('pm-mandat', 'mandat');
    await espace('pm-sans-module', 'mandat');
    await espace('pm-archive', 'mandat');
    await espace('pm-propre-sans', 'propre', false);
  });
  afterAll(async () => {
    await t.drop();
  });

  it("liste les plans des mandats actifs dotés du module, avec le nom de l'espace", async () => {
    const moi = (await getInstanceBySlug(t.owner.db, 'pm-moi'))!;
    const [entreprise] = await t.owner.db
      .insert(entreprises)
      .values({ instanceId: moi.id, nom: 'Entreprise Fictive' })
      .returning();
    await creer('pm-moi', {
      titre: 'Plan commercial fictif',
      nature: 'commercial',
      entrepriseId: entreprise!.id,
    });
    const formel = await creer('pm-mandat', {
      titre: 'Plan de commercialisation fictif',
      nature: 'formel',
    });
    await creer('pm-sans-module', { titre: 'Plan sans module fictif', nature: 'formel' });
    await setModule(t.owner.db, 'pm-sans-module', 'plan-action', false);
    await creer('pm-archive', { titre: 'Plan archivé fictif', nature: 'formel' });
    await archiveInstance(t.owner.db, 'pm-archive');

    const { code, lignes } = await mandats('pm-moi');
    expect(code).toBe(200);
    expect(lignes).toEqual([
      expect.objectContaining({
        id: formel.id,
        titre: 'Plan de commercialisation fictif',
        instanceSlug: 'pm-mandat',
        instanceNom: 'Nom pm-mandat',
      }),
    ]);
  });

  it('depuis un mandat, la liste est vide : un mandat ne voit que ses plans', async () => {
    expect(await mandats('pm-mandat')).toEqual({ code: 200, lignes: [] });
  });

  it("sans le module dans l'espace de Marc : 403", async () => {
    expect((await mandats('pm-propre-sans')).code).toBe(403);
  });
});
