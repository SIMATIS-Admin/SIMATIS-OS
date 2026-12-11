import Fastify from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { createInstance, setModule } from '../instances/service.js';
import { registerPlanActionRoutes } from './routes.js';
import type { Suivi } from './suivi.js';

describe("Plan d'action : routes du suivi", () => {
  let t: TestApp;
  const app = () => {
    const f = Fastify();
    registerPlanActionRoutes(f, { db: t.app.db });
    return f;
  };
  const url = (slug: string, suite = '') => `/api/i/${slug}/plans-action${suite}`;
  const GET = (u: string) => app().inject({ method: 'GET', url: u });
  const envoyer = (method: 'POST' | 'PATCH', u: string, payload: unknown) =>
    app().inject({ method, url: u, payload: payload as object });

  beforeAll(async () => {
    t = await setupTestApp();
    await createInstance(t.owner.db, { slug: 'sv-ok', nom: 'A', type: 'mandat' });
    await setModule(t.owner.db, 'sv-ok', 'plan-action', true);
    await createInstance(t.owner.db, { slug: 'sv-sans', nom: 'B', type: 'mandat' });
  });
  afterAll(async () => {
    await t.drop();
  });

  // Un plan formel validé : une action en retard depuis longtemps, un jalon manqué, un jalon à venir.
  const planSuivi = async () => {
    const { id } = (
      await envoyer('POST', url('sv-ok'), { titre: 'Plan fictif', nature: 'formel' })
    ).json<{ id: string }>();
    const { id: chantierId } = (
      await envoyer('POST', url('sv-ok', `/${id}/chantiers`), { titre: 'Méthode' })
    ).json<{ id: string }>();
    await envoyer('POST', url('sv-ok', `/${id}/actions`), {
      chantierId,
      titre: 'Grille',
      debut: '2020-01-01',
      fin: '2020-02-01',
    });
    await envoyer('POST', url('sv-ok', `/${id}/jalons`), { libelle: 'Bilan', date: '2020-03-01' });
    await envoyer('POST', url('sv-ok', `/${id}/jalons`), { libelle: 'Futur', date: '2099-01-01' });
    await envoyer('PATCH', url('sv-ok', `/${id}`), { statut: 'valide' });
    return id;
  };

  it('GET /suivi : retards, jalon manqué, prochain jalon, avancement', async () => {
    const id = await planSuivi();
    const res = await GET(url('sv-ok', `/${id}/suivi`));
    expect(res.statusCode).toBe(200);
    const s = res.json<Suivi>();
    expect(s.retards.map((r) => r.ref)).toEqual(['1.1']);
    expect(s.retards[0]!.jours).toBeGreaterThan(1000);
    expect(s.jalonsManques.map((j) => j.libelle)).toEqual(['Bilan']);
    expect(s.prochainsJalons.map((j) => j.libelle)).toEqual(['Futur']);
    expect(s.avancement).toEqual({ faites: 0, total: 1, pourcentage: 0 });
  });

  it('GET /suivi : plan inconnu ou identifiant invalide : 404 ; sans module : 403', async () => {
    const inconnu = '00000000-0000-4000-8000-000000000000';
    expect((await GET(url('sv-ok', `/${inconnu}/suivi`))).statusCode).toBe(404);
    expect((await GET(url('sv-ok', '/pas-un-id/suivi'))).statusCode).toBe(404);
    expect((await GET(url('sv-sans', `/${inconnu}/suivi`))).statusCode).toBe(403);
  });

  it('GET /historique : le plus récent d’abord, avec le résumé lisible', async () => {
    const id = await planSuivi();
    const liste = (await GET(url('sv-ok', `/${id}/historique`))).json<
      { resume: string; acteur: string }[]
    >();
    expect(liste.map((e) => e.resume)).toEqual([
      'Plan validé : version 1 figée',
      'Statut du plan : brouillon → validé',
    ]);
    expect(liste[0]!.acteur).toBe('marc');
    expect((await GET(url('sv-ok', '/pas-un-id/historique'))).statusCode).toBe(404);
  });

  it('GET liste : nombre de retards et prochain jalon par plan', async () => {
    const id = await planSuivi();
    const liste = (await GET(url('sv-ok'))).json<
      { id: string; nbRetards: number; prochainJalon: { libelle: string; date: string } | null }[]
    >();
    const p = liste.find((x) => x.id === id)!;
    expect(p.nbRetards).toBe(1);
    expect(p.prochainJalon).toEqual({ libelle: 'Futur', date: '2099-01-01' });
  });
});
