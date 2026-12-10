import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { contacts } from '../crm/schema.js';
import type { Instance } from '../instances/schema.js';
import { createInstance, setModule } from '../instances/service.js';
import {
  ajouterElement,
  ElementIntrouvable,
  modifierElement,
  supprimerElement,
} from './elements.js';
import { planActions, planJalons } from './schema.js';
import { createPlan, getPlanComplet, PlanIntrouvable, PlanInvalide } from './service.js';

describe("Plan d'action : éléments du plan", () => {
  let t: TestApp;
  let mandat: Instance;
  let autre: Instance;
  let planId: string;
  let planAutreId: string;
  let contactAutre: string;

  const db = () => t.app.db;
  const ajouter = (genre: Parameters<typeof ajouterElement>[3], v: unknown, pid = planId) =>
    ajouterElement(db(), mandat, pid, genre, v);
  const chantier = async (titre = 'Chantier fictif', pid = planId) =>
    (await ajouter('chantiers', { titre }, pid)).id;
  const action = async (chantierId: string, extra: object = {}, pid = planId) =>
    (await ajouter('actions', { chantierId, titre: 'Action fictive', ...extra }, pid)).id;
  const complet = (pid = planId) => getPlanComplet(db(), mandat, pid);

  beforeAll(async () => {
    t = await setupTestApp();
    await createInstance(t.owner.db, { slug: 'el-m', nom: 'M', type: 'mandat' });
    mandat = await setModule(t.owner.db, 'el-m', 'plan-action', true);
    await createInstance(t.owner.db, { slug: 'el-n', nom: 'N', type: 'mandat' });
    autre = await setModule(t.owner.db, 'el-n', 'plan-action', true);
    const [c] = await t.owner.db
      .insert(contacts)
      .values({ instanceId: autre.id, nom: 'Contact Fictif' })
      .returning({ id: contacts.id });
    contactAutre = c!.id;
  });
  afterAll(async () => {
    await t.drop();
  });
  // Un plan neuf par test : les règles de numérotation ne dépendent pas de l'ordre des tests.
  const planNeuf = async () => {
    const p = await createPlan(db(), mandat, { titre: 'Plan fictif', nature: 'formel' });
    planId = p.id;
    return p;
  };

  it('numérote les chantiers 1 puis 2 et les actions 1.1, 1.2, puis la sous-action 1.1.1', async () => {
    await planNeuf();
    const c1 = await chantier('Un');
    await chantier('Deux');
    const a1 = await action(c1);
    await action(c1);
    const s1 = await ajouter('actions', { parentId: a1, titre: 'Sous-action fictive' });
    const p = await complet();
    expect(p.chantiers.map((c) => c.numero)).toEqual([1, 2]);
    expect(p.actions.map((a) => a.ref).sort()).toEqual(['1.1', '1.1.1', '1.2']);
    // La sous-action suit le chantier de son parent.
    expect(p.actions.find((a) => a.id === s1.id)!.chantierId).toBe(c1);
  });

  it('refuse une sous-action de sous-action', async () => {
    await planNeuf();
    const a = await action(await chantier());
    const s = await ajouter('actions', { parentId: a, titre: 'Sous' });
    await expect(ajouter('actions', { parentId: s.id, titre: 'Sous-sous' })).rejects.toThrow(
      'Une sous-action ne peut pas avoir de sous-action',
    );
  });

  it('refuse une fin avant le début (action, phase, responsabilité)', async () => {
    await planNeuf();
    const c = await chantier();
    await expect(
      ajouter('actions', { chantierId: c, titre: 'X', debut: '2027-03-10', fin: '2027-03-01' }),
    ).rejects.toThrow('La fin précède le début');
    const phase = await ajouter('phases', { libelle: 'P', debut: '2027-01-01', fin: '2027-06-30' });
    // En modification, la valeur fusionnée est contrôlée : on ne change que la fin.
    await expect(
      modifierElement(db(), mandat, planId, 'phases', phase.id, { fin: '2026-12-31' }),
    ).rejects.toThrow('La fin précède le début');
    const a = await action(c);
    const acteur = await ajouter('acteurs', { camp: 'simatis', libelle: 'Consultant fictif' });
    await expect(
      ajouter('responsabilites', {
        actionId: a,
        acteurId: acteur.id,
        role: 'R',
        du: '2027-05-01',
        au: '2027-04-01',
      }),
    ).rejects.toBeInstanceOf(PlanInvalide);
  });

  it("refuse un chantier, un parent, un acteur ou une action d'un autre plan", async () => {
    await planNeuf();
    const c = await chantier();
    const a = await action(c);
    const acteur = await ajouter('acteurs', { camp: 'simatis', libelle: 'Consultant fictif' });
    const autrePlan = await createPlan(db(), mandat, { titre: 'Autre plan', nature: 'formel' });
    planAutreId = autrePlan.id;
    await expect(
      ajouter('actions', { chantierId: c, titre: 'X' }, planAutreId),
    ).rejects.toBeInstanceOf(PlanInvalide);
    await expect(
      ajouter('actions', { parentId: a, titre: 'X' }, planAutreId),
    ).rejects.toBeInstanceOf(PlanInvalide);
    await expect(
      ajouter('responsabilites', { actionId: a, acteurId: acteur.id, role: 'R' }, planAutreId),
    ).rejects.toBeInstanceOf(PlanInvalide);
    await expect(
      ajouter('jalons', { date: '2027-03-31', libelle: 'J', actionId: a }, planAutreId),
    ).rejects.toBeInstanceOf(PlanInvalide);
  });

  it('refuse un profil pour un acteur SIMATIS et le contact d’une autre instance', async () => {
    await planNeuf();
    await expect(
      ajouter('acteurs', { camp: 'simatis', libelle: 'Consultant', profil: 'dirigeant' }),
    ).rejects.toBeInstanceOf(PlanInvalide);
    await expect(
      ajouter('acteurs', { camp: 'client', libelle: 'Client fictif', contactId: contactAutre }),
    ).rejects.toBeInstanceOf(PlanInvalide);
    const ok = await ajouter('acteurs', {
      camp: 'client',
      libelle: 'Dirigeant fictif',
      profil: 'dirigeant',
    });
    expect(ok.id).toBeTruthy();
    // Passer l'acteur en camp « tiers » avec son profil dirigeant est refusé aussi.
    await expect(
      modifierElement(db(), mandat, planId, 'acteurs', ok.id, { camp: 'tiers' }),
    ).rejects.toBeInstanceOf(PlanInvalide);
  });

  it('refuse de supprimer un chantier non vide', async () => {
    await planNeuf();
    const c = await chantier();
    await action(c);
    await expect(supprimerElement(db(), mandat, planId, 'chantiers', c)).rejects.toThrow(
      'Le chantier contient des actions',
    );
  });

  it('supprimer une action supprime sous-actions et responsabilités, et garde le jalon lié sans action', async () => {
    await planNeuf();
    const c = await chantier();
    const a = await action(c);
    await ajouter('actions', { parentId: a, titre: 'Sous' });
    const acteur = await ajouter('acteurs', { camp: 'simatis', libelle: 'Consultant fictif' });
    await ajouter('responsabilites', { actionId: a, acteurId: acteur.id, role: 'R' });
    const jalon = await ajouter('jalons', { date: '2027-03-31', libelle: 'Revue', actionId: a });
    await supprimerElement(db(), mandat, planId, 'actions', a);
    const p = await complet();
    expect(p.actions).toHaveLength(0);
    expect(p.responsabilites).toHaveLength(0);
    expect(p.jalons.find((j) => j.id === jalon.id)!.actionId).toBeNull();
    expect(p.acteurs).toHaveLength(1);
  });

  it("un élément d'un plan d'une autre instance est introuvable", async () => {
    await planNeuf();
    const c = await chantier();
    await expect(
      ajouterElement(db(), autre, planId, 'chantiers', { titre: 'X' }),
    ).rejects.toBeInstanceOf(PlanIntrouvable);
    await expect(
      modifierElement(db(), autre, planId, 'chantiers', c, { titre: 'X' }),
    ).rejects.toBeInstanceOf(PlanIntrouvable);
    await expect(supprimerElement(db(), autre, planId, 'chantiers', c)).rejects.toBeInstanceOf(
      PlanIntrouvable,
    );
  });

  it("modifier ou supprimer un élément qui n'est pas dans ce plan : introuvable", async () => {
    await planNeuf();
    const c = await chantier();
    const a = await action(c);
    const autrePlan = await createPlan(db(), mandat, { titre: 'Autre', nature: 'formel' });
    await expect(
      modifierElement(db(), mandat, autrePlan.id, 'actions', a, { titre: 'Z' }),
    ).rejects.toBeInstanceOf(ElementIntrouvable);
    await expect(supprimerElement(db(), mandat, autrePlan.id, 'actions', a)).rejects.toBeInstanceOf(
      ElementIntrouvable,
    );
    const lignes = await t.owner.db.select().from(planActions).where(eq(planActions.id, a));
    expect(lignes[0]!.titre).toBe('Action fictive');
  });

  it('modifie une action (statut, avancement) et met à jour updatedAt du plan', async () => {
    const plan = await planNeuf();
    const a = await action(await chantier());
    await new Promise((r) => setTimeout(r, 15));
    await modifierElement(db(), mandat, planId, 'actions', a, {
      statut: 'en_cours',
      avancement: 40,
    });
    const p = await complet();
    expect(p.actions[0]).toMatchObject({ statut: 'en_cours', avancement: 40 });
    expect(p.plan.updatedAt.getTime()).toBeGreaterThan(plan.updatedAt.getTime());
  });

  it('refuse un avancement hors de 0 à 100 et un genre de jalon inconnu, avec un message', async () => {
    await planNeuf();
    const a = await action(await chantier());
    await expect(
      modifierElement(db(), mandat, planId, 'actions', a, { avancement: 150 }),
    ).rejects.toBeInstanceOf(PlanInvalide);
    await expect(
      ajouter('jalons', { date: '2027-03-31', libelle: 'J', type: 'inconnu' }),
    ).rejects.toBeInstanceOf(PlanInvalide);
  });

  it('un jalon sans action est accepté', async () => {
    await planNeuf();
    const j = await ajouter('jalons', { date: '2027-06-30', libelle: 'Bilan', type: 'bilan' });
    const lignes = await t.owner.db.select().from(planJalons).where(eq(planJalons.id, j.id));
    expect(lignes[0]).toMatchObject({ type: 'bilan', actionId: null });
  });
});
