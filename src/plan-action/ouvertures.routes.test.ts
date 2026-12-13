import Fastify from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { createInstance, setModule } from '../instances/service.js';
import { registerPlanActionRoutes } from './routes.js';

describe("Plan d'action : routes des parties ouvertes à un membre", () => {
  let t: TestApp;
  const inconnu = '00000000-0000-4000-8000-000000000000';
  const appel = (
    method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
    u: string,
    payload?: unknown,
    slug = 'po-ok',
  ) => {
    const f = Fastify();
    registerPlanActionRoutes(f, {
      db: t.app.db,
      partage: { site: { url: 'https://site.exemple', token: 'x'.repeat(40) }, realWrites: false },
    });
    return f.inject({
      method,
      url: `/api/i/${slug}/plans-action${u}`,
      ...(payload === undefined ? {} : { payload: payload as object }),
    });
  };

  beforeAll(async () => {
    t = await setupTestApp();
    await createInstance(t.owner.db, { slug: 'po-ok', nom: 'A', type: 'mandat' });
    await setModule(t.owner.db, 'po-ok', 'plan-action', true);
    await createInstance(t.owner.db, { slug: 'po-sans', nom: 'B', type: 'mandat' });
  });
  afterAll(async () => {
    await t.drop();
  });

  const monde = async () => {
    const { id } = (await appel('POST', '', { titre: 'Plan fictif', nature: 'formel' })).json<{
      id: string;
    }>();
    const chantier = (await appel('POST', `/${id}/chantiers`, { titre: 'Gestion' })).json<{
      id: string;
    }>();
    const membre = (
      await appel('POST', `/${id}/acteurs`, { camp: 'client', libelle: 'Membre', profil: 'membre' })
    ).json<{ id: string }>();
    const dirigeant = (
      await appel('POST', `/${id}/acteurs`, {
        camp: 'client',
        libelle: 'Dirigeante',
        profil: 'dirigeant',
      })
    ).json<{ id: string }>();
    await appel('PATCH', `/${id}`, { statut: 'valide' });
    return { id, chantier: chantier.id, membre: membre.id, dirigeant: dirigeant.id };
  };

  it('ouvre, relit dans l’état du partage, change de niveau puis ferme une partie', async () => {
    const m = await monde();
    const ouv = await appel('POST', `/${m.id}/partage/ouvertures`, {
      acteurId: m.membre,
      cible: 'chantier',
      cibleId: m.chantier,
      niveau: 'apercu',
    });
    expect(ouv.statusCode).toBe(200);

    const etat = (await appel('GET', `/${m.id}/partage`)).json<{
      ouvertures: { id: string; personne: string; libelle: string; niveau: string }[];
    }>();
    expect(etat.ouvertures).toMatchObject([
      { personne: 'Membre', libelle: 'Chantier 1 : Gestion', niveau: 'apercu' },
    ]);

    await appel('POST', `/${m.id}/partage/ouvertures`, {
      acteurId: m.membre,
      cible: 'chantier',
      cibleId: m.chantier,
      niveau: 'detail',
    });
    const apres = (await appel('GET', `/${m.id}/partage`)).json<{
      ouvertures: { id: string; niveau: string }[];
    }>();
    expect(apres.ouvertures).toHaveLength(1);
    expect(apres.ouvertures[0]?.niveau).toBe('detail');

    const supprime = await appel(
      'DELETE',
      `/${m.id}/partage/ouvertures/${apres.ouvertures[0]!.id}`,
    );
    expect(supprime.statusCode).toBe(200);
    expect(
      (await appel('GET', `/${m.id}/partage`)).json<{ ouvertures: unknown[] }>().ouvertures,
    ).toEqual([]);
  });

  it('refuse un dirigeant, une cible absente, un niveau inconnu ou une personne mal choisie', async () => {
    const m = await monde();
    const ouvrir = (corps: object) => appel('POST', `/${m.id}/partage/ouvertures`, corps);
    expect((await ouvrir({ acteurId: m.dirigeant, cible: 'indicateurs' })).statusCode).toBe(400);
    expect(
      (await ouvrir({ acteurId: m.membre, cible: 'chantier', cibleId: inconnu })).statusCode,
    ).toBe(400);
    expect((await ouvrir({ acteurId: m.membre, cible: 'tout' })).statusCode).toBe(400);
    expect(
      (await ouvrir({ acteurId: m.membre, cible: 'indicateurs', niveau: 'enorme' })).statusCode,
    ).toBe(400);
    expect((await ouvrir({ cible: 'indicateurs' })).statusCode).toBe(400);
  });

  it('refus nets : partie inconnue, plan inconnu, espace sans le module', async () => {
    const m = await monde();
    expect((await appel('DELETE', `/${m.id}/partage/ouvertures/${inconnu}`)).statusCode).toBe(404);
    expect((await appel('DELETE', `/${m.id}/partage/ouvertures/pas-un-uuid`)).statusCode).toBe(404);
    expect(
      (
        await appel('POST', `/${inconnu}/partage/ouvertures`, {
          acteurId: m.membre,
          cible: 'indicateurs',
        })
      ).statusCode,
    ).toBe(404);
    expect((await appel('POST', `/${inconnu}/partage/ouvertures`, {}, 'po-sans')).statusCode).toBe(
      403,
    );
  });
});
