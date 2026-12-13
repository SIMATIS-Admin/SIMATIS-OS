import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import type { Instance } from '../instances/schema.js';
import { createInstance, setEcrituresReelles, setModule } from '../instances/service.js';
import { ajouterElement } from './elements.js';
import { fermerPartie, listerOuvertures, ouvrirPartie } from './ouvertures.js';
import { creerAcces, publierTous } from './partage.js';
import { createPlan, PlanInvalide, updatePlan } from './service.js';

const T0 = new Date('2027-03-10T12:00:00Z');
const SITE = { url: 'https://site.exemple', token: 'x'.repeat(40) };

// Tout est fictif. Un plan avec deux chantiers : la membre est responsable d'une action du premier ;
// le second est celui que Marc lui ouvre.
describe("Plan d'action : parties ouvertes à un membre (service)", () => {
  let t: TestApp;
  let mandat: Instance;
  const db = () => t.app.db;

  beforeAll(async () => {
    t = await setupTestApp();
    await createInstance(t.owner.db, { slug: 'po-m', nom: 'M', type: 'mandat' });
    await setModule(t.owner.db, 'po-m', 'plan-action', true);
    mandat = await setEcrituresReelles(t.owner.db, 'po-m', true);
  });
  afterAll(async () => {
    await t.drop();
  });

  const plan = async () => {
    const p = await createPlan(db(), mandat, { titre: 'Plan fictif', nature: 'formel' });
    const c1 = await ajouterElement(db(), mandat, p.id, 'chantiers', { titre: 'Offre' });
    const c2 = await ajouterElement(db(), mandat, p.id, 'chantiers', { titre: 'Gestion' });
    const x1 = await ajouterElement(db(), mandat, p.id, 'actions', {
      titre: 'Écrire l’offre',
      chantierId: c1.id,
      fin: '2027-04-01',
    });
    const x2 = await ajouterElement(db(), mandat, p.id, 'actions', {
      titre: 'Piloter le budget',
      chantierId: c2.id,
      livrable: 'Tableau budgétaire',
      fin: '2027-05-01',
    });
    const dir = await ajouterElement(db(), mandat, p.id, 'acteurs', {
      camp: 'client',
      libelle: 'Dirigeante',
      profil: 'dirigeant',
    });
    const mem = await ajouterElement(db(), mandat, p.id, 'acteurs', {
      camp: 'client',
      libelle: 'Membre',
      profil: 'membre',
    });
    const sim = await ajouterElement(db(), mandat, p.id, 'acteurs', {
      camp: 'simatis',
      libelle: 'Conseiller',
    });
    await ajouterElement(db(), mandat, p.id, 'responsabilites', {
      actionId: x1.id,
      acteurId: mem.id,
      role: 'R',
    });
    await updatePlan(db(), mandat, p.id, { statut: 'valide' });
    return {
      planId: p.id,
      c1: c1.id,
      c2: c2.id,
      x1: x1.id,
      x2: x2.id,
      dir: dir.id,
      mem: mem.id,
      sim: sim.id,
    };
  };

  it('ouvre un chantier à un membre, le liste avec son nom, et le ferme', async () => {
    const p = await plan();
    const o = await ouvrirPartie(db(), mandat, p.planId, {
      acteurId: p.mem,
      cible: 'chantier',
      cibleId: p.c2,
      niveau: 'apercu',
    });
    expect(await listerOuvertures(db(), mandat, p.planId)).toEqual([
      {
        id: o.id,
        acteurId: p.mem,
        personne: 'Membre',
        cible: 'chantier',
        cibleId: p.c2,
        libelle: 'Chantier 2 : Gestion',
        niveau: 'apercu',
      },
    ]);
    await fermerPartie(db(), mandat, p.planId, o.id);
    expect(await listerOuvertures(db(), mandat, p.planId)).toEqual([]);
  });

  it('ouvrir deux fois la même partie change son niveau sans la doubler', async () => {
    const p = await plan();
    const base = { acteurId: p.mem, cible: 'action' as const, cibleId: p.x2 };
    await ouvrirPartie(db(), mandat, p.planId, { ...base, niveau: 'apercu' });
    await ouvrirPartie(db(), mandat, p.planId, { ...base, niveau: 'detail' });
    const l = await listerOuvertures(db(), mandat, p.planId);
    expect(l).toHaveLength(1);
    expect(l[0]).toMatchObject({ niveau: 'detail', libelle: '2.1 Piloter le budget' });
  });

  it('les indicateurs et l’avancement global s’ouvrent sans cible', async () => {
    const p = await plan();
    await ouvrirPartie(db(), mandat, p.planId, { acteurId: p.mem, cible: 'indicateurs' });
    await ouvrirPartie(db(), mandat, p.planId, { acteurId: p.mem, cible: 'avancement' });
    expect((await listerOuvertures(db(), mandat, p.planId)).map((o) => o.libelle)).toEqual([
      'Les indicateurs',
      'L’avancement global',
    ]);
  });

  it('refuse un dirigeant, un acteur SIMATIS, une cible d’un autre plan ou absente', async () => {
    const p = await plan();
    const autre = await plan();
    const ouvrir = (v: Parameters<typeof ouvrirPartie>[3]) =>
      ouvrirPartie(db(), mandat, p.planId, v);
    await expect(ouvrir({ acteurId: p.dir, cible: 'chantier', cibleId: p.c2 })).rejects.toThrow(
      /dirigeant/i,
    );
    await expect(ouvrir({ acteurId: p.sim, cible: 'chantier', cibleId: p.c2 })).rejects.toThrow(
      PlanInvalide,
    );
    await expect(ouvrir({ acteurId: p.mem, cible: 'chantier', cibleId: autre.c2 })).rejects.toThrow(
      PlanInvalide,
    );
    await expect(ouvrir({ acteurId: p.mem, cible: 'action', cibleId: autre.x2 })).rejects.toThrow(
      PlanInvalide,
    );
    await expect(ouvrir({ acteurId: p.mem, cible: 'chantier' })).rejects.toThrow(PlanInvalide);
    await expect(ouvrir({ acteurId: p.mem, cible: 'indicateurs', cibleId: p.c2 })).rejects.toThrow(
      PlanInvalide,
    );
  });

  it('une partie ouverte est envoyée au client à la publication suivante, et plus quand elle est fermée', async () => {
    const p = await plan();
    await creerAcces(db(), mandat, p.planId, { acteurId: p.mem }, T0);
    const corps: { contenu: { actions: { ref: string; niveau?: string }[] } }[] = [];
    const fetch = ((_u: string, init?: RequestInit) => {
      if (typeof init?.body === 'string')
        corps.push(JSON.parse(init.body) as (typeof corps)[number]);
      return Promise.resolve(new Response('{}', { status: 200 }));
    }) as typeof globalThis.fetch;
    const publier = (maintenant: Date) =>
      publierTous(db(), { ...SITE, realWrites: true, fetch }, maintenant);
    const refs = () => corps.at(-1)?.contenu.actions.map((a) => a.ref);

    await publier(T0);
    expect(refs()).toEqual(['1.1']);

    const o = await ouvrirPartie(db(), mandat, p.planId, {
      acteurId: p.mem,
      cible: 'chantier',
      cibleId: p.c2,
      niveau: 'apercu',
    });
    await publier(T0);
    expect(refs()).toEqual(['1.1', '2.1']);
    expect(corps.at(-1)?.contenu.actions.find((a) => a.ref === '2.1')?.niveau).toBe('apercu');
    expect(JSON.stringify(corps.at(-1))).not.toContain('Tableau budgétaire');

    await fermerPartie(db(), mandat, p.planId, o.id);
    await publier(T0);
    expect(refs()).toEqual(['1.1']);
  });
});
