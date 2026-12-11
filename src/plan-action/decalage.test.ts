import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import type { Instance } from '../instances/schema.js';
import { createInstance, setModule } from '../instances/service.js';
import { decalerPlan } from './decalage.js';
import { ajouterElement } from './elements.js';
import { createPlan, getPlanComplet, PlanIntrouvable, PlanInvalide } from './service.js';

describe("Plan d'action : décalage du démarrage", () => {
  let t: TestApp;
  let mandat: Instance;
  let autre: Instance;
  const db = () => t.app.db;

  beforeAll(async () => {
    t = await setupTestApp();
    await createInstance(t.owner.db, { slug: 'dc-m', nom: 'M', type: 'mandat' });
    mandat = await setModule(t.owner.db, 'dc-m', 'plan-action', true);
    await createInstance(t.owner.db, { slug: 'dc-n', nom: 'N', type: 'mandat' });
    autre = await setModule(t.owner.db, 'dc-n', 'plan-action', true);
  });
  afterAll(async () => {
    await t.drop();
  });

  const ajouter = (planId: string, genre: Parameters<typeof ajouterElement>[3], v: object) =>
    ajouterElement(db(), mandat, planId, genre, v).then((r) => r.id);

  // Un plan qui démarre le 4 janvier 2027 : une action à venir, une action faite, une sans date,
  // une phase, deux jalons (un libre, un lié à l'action faite) et une responsabilité à période.
  const planFictif = async (demarrage: string | null = '2027-01-04') => {
    const plan = await createPlan(db(), mandat, {
      titre: 'Plan fictif',
      nature: 'formel',
      ...(demarrage ? { demarrage } : {}),
    });
    const chantier = await ajouter(plan.id, 'chantiers', { titre: 'Chantier fictif' });
    const acteur = await ajouter(plan.id, 'acteurs', { camp: 'simatis', libelle: 'Consultant' });
    const avenir = await ajouter(plan.id, 'actions', {
      chantierId: chantier,
      titre: 'À venir',
      debut: '2027-01-11',
      fin: '2027-02-12',
    });
    const faite = await ajouter(plan.id, 'actions', {
      chantierId: chantier,
      titre: 'Faite',
      debut: '2027-01-04',
      fin: '2027-01-15',
      statut: 'faite',
    });
    const abandonnee = await ajouter(plan.id, 'actions', {
      chantierId: chantier,
      titre: 'Abandonnée',
      debut: '2027-01-18',
      fin: '2027-01-29',
      statut: 'abandonnee',
    });
    const sansDate = await ajouter(plan.id, 'actions', {
      chantierId: chantier,
      titre: 'Sans date',
    });
    const respAvenir = await ajouter(plan.id, 'responsabilites', {
      actionId: avenir,
      acteurId: acteur,
      role: 'R',
      du: '2027-01-11',
      au: '2027-01-31',
    });
    const respFaite = await ajouter(plan.id, 'responsabilites', {
      actionId: faite,
      acteurId: acteur,
      role: 'R',
      du: '2027-01-04',
      au: '2027-01-08',
    });
    await ajouter(plan.id, 'phases', {
      libelle: 'Phase 1',
      debut: '2027-01-04',
      fin: '2027-06-30',
    });
    const jalonLibre = await ajouter(plan.id, 'jalons', {
      date: '2027-03-01',
      libelle: 'Revue libre',
      type: 'revue',
    });
    const jalonFaite = await ajouter(plan.id, 'jalons', {
      date: '2027-01-15',
      libelle: 'Jalon de l’action faite',
      type: 'jalon',
      actionId: faite,
    });
    return {
      plan,
      avenir,
      faite,
      abandonnee,
      sansDate,
      respAvenir,
      respFaite,
      jalonLibre,
      jalonFaite,
    };
  };
  const lire = (planId: string) => getPlanComplet(db(), mandat, planId);

  it('décale phases, actions, jalons et périodes de responsabilité du nombre de jours entre les deux démarrages', async () => {
    const p = await planFictif();
    const r = await decalerPlan(db(), mandat, p.plan.id, '2027-01-11');
    expect(r.jours).toBe(7);
    expect(r.plan.demarrage).toBe('2027-01-11');
    const c = await lire(p.plan.id);
    const action = c.actions.find((a) => a.id === p.avenir)!;
    expect([action.debut, action.fin]).toEqual(['2027-01-18', '2027-02-19']);
    const resp = c.responsabilites.find((x) => x.id === p.respAvenir)!;
    expect([resp.du, resp.au]).toEqual(['2027-01-18', '2027-02-07']);
    expect([c.phases[0]!.debut, c.phases[0]!.fin]).toEqual(['2027-01-11', '2027-07-07']);
    expect(c.jalons.find((j) => j.id === p.jalonLibre)!.date).toBe('2027-03-08');
  });

  it('décale aussi vers le passé', async () => {
    const p = await planFictif();
    const r = await decalerPlan(db(), mandat, p.plan.id, '2027-01-01');
    expect(r.jours).toBe(-3);
    const c = await lire(p.plan.id);
    expect(c.actions.find((a) => a.id === p.avenir)!.debut).toBe('2027-01-08');
  });

  it('ne bouge ni une action faite ou abandonnée, ni ses responsabilités, ni les jalons qui lui sont liés', async () => {
    const p = await planFictif();
    await decalerPlan(db(), mandat, p.plan.id, '2027-02-01');
    const c = await lire(p.plan.id);
    const faite = c.actions.find((a) => a.id === p.faite)!;
    expect([faite.debut, faite.fin]).toEqual(['2027-01-04', '2027-01-15']);
    const abandonnee = c.actions.find((a) => a.id === p.abandonnee)!;
    expect([abandonnee.debut, abandonnee.fin]).toEqual(['2027-01-18', '2027-01-29']);
    const resp = c.responsabilites.find((x) => x.id === p.respFaite)!;
    expect([resp.du, resp.au]).toEqual(['2027-01-04', '2027-01-08']);
    expect(c.jalons.find((j) => j.id === p.jalonFaite)!.date).toBe('2027-01-15');
  });

  it('une action sans date reste sans date', async () => {
    const p = await planFictif();
    await decalerPlan(db(), mandat, p.plan.id, '2027-01-11');
    const c = await lire(p.plan.id);
    const a = c.actions.find((x) => x.id === p.sansDate)!;
    expect([a.debut, a.fin]).toEqual([null, null]);
  });

  it('refuse un plan sans démarrage', async () => {
    const p = await planFictif(null);
    await expect(decalerPlan(db(), mandat, p.plan.id, '2027-01-11')).rejects.toThrow(
      /pas de date de démarrage/,
    );
    await expect(decalerPlan(db(), mandat, p.plan.id, '2027-01-11')).rejects.toBeInstanceOf(
      PlanInvalide,
    );
  });

  it('un décalage nul ne change rien, pas même la date de modification', async () => {
    const p = await planFictif();
    const avant = (await lire(p.plan.id)).plan.updatedAt;
    const r = await decalerPlan(db(), mandat, p.plan.id, '2027-01-04');
    expect(r.jours).toBe(0);
    expect((await lire(p.plan.id)).plan.updatedAt).toEqual(avant);
  });

  it('met à jour la date de modification du plan quand il décale', async () => {
    const p = await planFictif();
    const avant = (await lire(p.plan.id)).plan.updatedAt;
    await decalerPlan(db(), mandat, p.plan.id, '2027-01-05');
    expect((await lire(p.plan.id)).plan.updatedAt.getTime()).toBeGreaterThan(avant.getTime());
  });

  it("un plan d'une autre instance est introuvable", async () => {
    const p = await planFictif();
    await expect(decalerPlan(db(), autre, p.plan.id, '2027-01-11')).rejects.toBeInstanceOf(
      PlanIntrouvable,
    );
  });
});
