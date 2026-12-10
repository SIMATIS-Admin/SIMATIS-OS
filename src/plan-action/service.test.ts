import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { entreprises } from '../crm/schema.js';
import type { Instance } from '../instances/schema.js';
import { createInstance, setModule } from '../instances/service.js';
import {
  createPlan,
  deletePlan,
  EntrepriseIntrouvable,
  getPlanComplet,
  listPlans,
  PlanIndisponible,
  PlanIntrouvable,
  PlanInvalide,
  planActionActif,
  updatePlan,
} from './service.js';

describe("Plan d'action : service des plans", () => {
  let t: TestApp;
  let simatis: Instance;
  let sansModule: Instance;
  let autre: Instance;
  let mandat: Instance;
  let entrepriseId: string;
  let entrepriseAutre: string;

  beforeAll(async () => {
    t = await setupTestApp();
    await createInstance(t.owner.db, { slug: 'ps-a', nom: 'A', type: 'propre' });
    simatis = await setModule(t.owner.db, 'ps-a', 'plan-action', true);
    sansModule = await createInstance(t.owner.db, { slug: 'ps-b', nom: 'B', type: 'propre' });
    await createInstance(t.owner.db, { slug: 'ps-c', nom: 'C', type: 'propre' });
    autre = await setModule(t.owner.db, 'ps-c', 'plan-action', true);
    await createInstance(t.owner.db, { slug: 'ps-m', nom: 'M', type: 'mandat' });
    mandat = await setModule(t.owner.db, 'ps-m', 'plan-action', true);
    const [e] = await t.owner.db
      .insert(entreprises)
      .values({ instanceId: simatis.id, nom: 'Entreprise Fictive A' })
      .returning({ id: entreprises.id });
    entrepriseId = e!.id;
    const [f] = await t.owner.db
      .insert(entreprises)
      .values({ instanceId: autre.id, nom: 'Entreprise Fictive B' })
      .returning({ id: entreprises.id });
    entrepriseAutre = f!.id;
  });
  afterAll(async () => {
    await t.drop();
  });

  it('refuse une instance sans le module plan-action', async () => {
    expect(planActionActif(simatis)).toBe(true);
    expect(planActionActif(sansModule)).toBe(false);
    await expect(listPlans(t.app.db, sansModule)).rejects.toBeInstanceOf(PlanIndisponible);
  });

  it("crée un plan commercial rattaché à une entreprise de l'instance propre", async () => {
    const plan = await createPlan(t.app.db, simatis, {
      titre: '  Plan fictif  ',
      nature: 'commercial',
      entrepriseId,
    });
    expect(plan).toMatchObject({
      titre: 'Plan fictif',
      nature: 'commercial',
      statut: 'brouillon',
      entrepriseId,
      demarrageConfirme: false,
    });
  });

  it('refuse un plan commercial sans entreprise', async () => {
    await expect(
      createPlan(t.app.db, simatis, { titre: 'X', nature: 'commercial' }),
    ).rejects.toBeInstanceOf(PlanInvalide);
  });

  it("refuse l'entreprise d'une autre instance", async () => {
    await expect(
      createPlan(t.app.db, simatis, {
        titre: 'X',
        nature: 'commercial',
        entrepriseId: entrepriseAutre,
      }),
    ).rejects.toBeInstanceOf(EntrepriseIntrouvable);
  });

  it("refuse un plan commercial dans un mandat et un plan formel dans l'instance propre", async () => {
    await expect(
      createPlan(t.app.db, mandat, { titre: 'X', nature: 'commercial', entrepriseId }),
    ).rejects.toBeInstanceOf(PlanInvalide);
    await expect(
      createPlan(t.app.db, simatis, { titre: 'X', nature: 'formel' }),
    ).rejects.toBeInstanceOf(PlanInvalide);
  });

  it('crée un plan formel dans un mandat, sans entreprise, avec sa source et son démarrage', async () => {
    const plan = await createPlan(t.app.db, mandat, {
      titre: 'Plan formel fictif',
      nature: 'formel',
      sourceType: 'diagnostic',
      sourceRef: 'rapport fictif',
      demarrage: '2027-01-04',
    });
    expect(plan).toMatchObject({
      nature: 'formel',
      entrepriseId: null,
      sourceType: 'diagnostic',
      demarrage: '2027-01-04',
    });
  });

  it('getPlanComplet renvoie le plan et des listes vides', async () => {
    const plan = await createPlan(t.app.db, mandat, { titre: 'Vide', nature: 'formel' });
    const complet = await getPlanComplet(t.app.db, mandat, plan.id);
    expect(complet.plan.id).toBe(plan.id);
    expect(complet).toMatchObject({
      phases: [],
      acteurs: [],
      chantiers: [],
      actions: [],
      responsabilites: [],
      jalons: [],
    });
  });

  it("un plan d'une autre instance est introuvable (lecture, modification, suppression)", async () => {
    const plan = await createPlan(t.app.db, simatis, {
      titre: 'Privé A',
      nature: 'commercial',
      entrepriseId,
    });
    await expect(getPlanComplet(t.app.db, autre, plan.id)).rejects.toBeInstanceOf(PlanIntrouvable);
    await expect(updatePlan(t.app.db, autre, plan.id, { titre: 'Z' })).rejects.toBeInstanceOf(
      PlanIntrouvable,
    );
    await expect(deletePlan(t.app.db, autre, plan.id)).rejects.toBeInstanceOf(PlanIntrouvable);
    expect((await getPlanComplet(t.app.db, simatis, plan.id)).plan.titre).toBe('Privé A');
  });

  it('modifie un plan : titre, démarrage confirmé, statut, note privée, et met updatedAt à jour', async () => {
    const plan = await createPlan(t.app.db, mandat, { titre: 'À modifier', nature: 'formel' });
    const apres = await updatePlan(t.app.db, mandat, plan.id, {
      titre: 'Modifié',
      demarrage: '2027-02-01',
      demarrageConfirme: true,
      statut: 'valide',
      notePrivee: 'note fictive',
    });
    expect(apres).toMatchObject({
      titre: 'Modifié',
      demarrage: '2027-02-01',
      demarrageConfirme: true,
      statut: 'valide',
      notePrivee: 'note fictive',
    });
    expect(apres.updatedAt.getTime()).toBeGreaterThanOrEqual(plan.updatedAt.getTime());
  });

  it("listPlans renvoie l'entreprise, les compteurs, sans la note privée", async () => {
    const liste = await listPlans(t.app.db, simatis);
    const ligne = liste.find((p) => p.entrepriseId === entrepriseId)!;
    expect(ligne.entrepriseNom).toBe('Entreprise Fictive A');
    expect(ligne).toMatchObject({ nbChantiers: 0, nbActions: 0 });
    expect(ligne).not.toHaveProperty('notePrivee');
    expect(liste.every((p) => p.instanceId === simatis.id)).toBe(true);
  });

  it('supprime un plan', async () => {
    const plan = await createPlan(t.app.db, mandat, { titre: 'À supprimer', nature: 'formel' });
    await deletePlan(t.app.db, mandat, plan.id);
    await expect(getPlanComplet(t.app.db, mandat, plan.id)).rejects.toBeInstanceOf(PlanIntrouvable);
  });
});
