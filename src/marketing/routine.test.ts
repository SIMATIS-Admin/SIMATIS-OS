import type { FastifyInstance } from 'fastify';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { buildApp } from '../app.js';
import { withInstance } from '../db/context.js';
import { createInstance, getInstanceBySlug, setModule } from '../instances/service.js';
import { decaler, jourDe } from '../pilotage/realisees.js';
import { heurePrevue, planifier } from '../routines/planification.js';
import { resume } from '../routines/params.js';
import { executions } from '../routines/schema.js';
import { lundiDe } from './contenu.js';
import { marketingDemandes } from './schema.js';

describe('Marketing : routine Publications', () => {
  let t: TestApp;
  let app: FastifyInstance;
  const liste = async (slug: string) =>
    (await app.inject({ method: 'GET', url: `/api/i/${slug}/routines` })).json<
      { cle: string; actif: boolean }[]
    >();
  const preparer = (corps: object) =>
    app.inject({ method: 'POST', url: '/api/i/moi/marketing/preparer', payload: corps });
  const activer = (slug: string) =>
    app.inject({
      method: 'PATCH',
      url: `/api/i/${slug}/routines/marketing`,
      payload: { actif: true },
    });
  const lignes = async (slug: string) => {
    const i = await getInstanceBySlug(t.app.db, slug);
    return withInstance(t.app.db, i!.id, async (tx) => ({
      demandes: await tx.select().from(marketingDemandes),
      executions: await tx.select().from(executions).where(eq(executions.routine, 'marketing')),
    }));
  };

  beforeAll(async () => {
    t = await setupTestApp();
    await createInstance(t.owner.db, { slug: 'moi', nom: 'Mon activité', type: 'propre' });
    await createInstance(t.owner.db, { slug: 'mandat', nom: 'Mandat fictif', type: 'mandat' });
    await setModule(t.owner.db, 'moi', 'marketing', true);
    app = buildApp({ pool: t.app.pool, db: t.app.db, version: 'test', lectureRole: t.lectureRole });
    await app.ready();
  });
  afterAll(async () => {
    await app.close();
    await t.drop();
  });

  it('passe le vendredi à 8h00 par défaut', () => {
    expect(heurePrevue('marketing', {}, '2026-12-04')?.toISOString()).toBe(
      '2026-12-04T07:00:00.000Z',
    );
    expect(heurePrevue('marketing', {}, '2026-12-03')).toBeNull();
  });

  it('se décrit par ce qu’elle fait', () => {
    expect(resume('marketing', {})).toBe(
      'Vendredi à 8h00 : prépare les publications de la semaine suivante, ou propose un plan. Rien n’est publié : vous relisez et publiez vous-même.',
    );
  });

  it("n'existe que là où le marketing est activé, et active d'emblée", async () => {
    expect((await liste('moi')).find((r) => r.cle === 'marketing')?.actif).toBe(true);
    expect((await liste('mandat')).some((r) => r.cle === 'marketing')).toBe(false);
    expect((await activer('mandat')).statusCode).toBe(404);
  });

  it('ne garde aucune demande tant que la routine est en pause', async () => {
    await app.inject({
      method: 'PATCH',
      url: '/api/i/moi/routines/marketing',
      payload: { actif: false },
    });
    const r = await preparer({ semaine: '2099-01-05' });
    expect(r.statusCode).toBe(409);
    expect(await lignes('moi')).toMatchObject({ demandes: [], executions: [] });
  });

  it('enregistre la demande et lance la routine activée', async () => {
    await activer('moi');
    expect((await preparer({ semaine: '2020-01-06' })).statusCode).toBe(400);
    expect((await preparer({ semaine: '2099-01-07' })).statusCode).toBe(200);
    const vu = await lignes('moi');
    expect(vu.demandes).toMatchObject([{ semaine: '2099-01-05', plan: false }]);
    expect(vu.executions).toMatchObject([{ statut: 'demandee', demandePar: 'pilote' }]);
    const vue = await app.inject({ method: 'GET', url: '/api/i/moi/marketing' });
    expect(vue.json()).toMatchObject({ enPreparation: true });
    expect((await preparer({ plan: true })).statusCode).toBe(409);
    expect((await lignes('moi')).demandes).toMatchObject([{ plan: false }]);
  });

  it('à l’ouverture, ne lance la préparation d’une semaine qu’une fois', async () => {
    await createInstance(t.owner.db, { slug: 'auto', nom: 'Démo', type: 'propre' });
    await setModule(t.owner.db, 'auto', 'marketing', true);
    const ouvrir = async (semaine: string) =>
      (
        await app.inject({
          method: 'POST',
          url: '/api/i/auto/marketing/preparer',
          payload: { semaine, auto: true },
        })
      ).json<{ lancee: boolean }>();
    const semaine = lundiDe(decaler(jourDe(new Date()), 7));
    // Une semaine lointaine ne part jamais toute seule.
    expect(await ouvrir(decaler(semaine, 70))).toMatchObject({ lancee: false });
    expect(await ouvrir(semaine)).toMatchObject({ lancee: true });
    const i = await getInstanceBySlug(t.app.db, 'auto');
    await withInstance(t.app.db, i!.id, (tx) =>
      tx.update(executions).set({ statut: 'echouee' }).where(eq(executions.routine, 'marketing')),
    );
    expect(await ouvrir(semaine)).toMatchObject({ lancee: false });
    expect((await lignes('auto')).executions).toHaveLength(1);
  });

  it('ne se planifie jamais hors du module', async () => {
    const mandat = await getInstanceBySlug(t.app.db, 'mandat');
    const { listerRoutines, modifierRoutine } = await import('../routines/service.js');
    await withInstance(t.app.db, mandat!.id, async (tx) => {
      await listerRoutines(tx);
      await modifierRoutine(tx, 'marketing', { actif: true });
    });
    await planifier(t.app.db, new Date('2026-12-04T09:00:00Z'));
    expect((await lignes('mandat')).executions).toEqual([]);
  });
});
