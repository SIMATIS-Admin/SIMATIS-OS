import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { entreprises } from '../crm/schema.js';
import { instances, type Instance } from '../instances/schema.js';
import { createInstance, setModule } from '../instances/service.js';
import { creerPlanFormel, plansCommerciauxDisponibles } from './copie.js';
import { ajouterElement } from './elements.js';
import {
  createPlan,
  getPlanComplet,
  PlanIntrouvable,
  PlanInvalide,
  updatePlan,
} from './service.js';

describe("Plan d'action : du plan commercial au plan formel", () => {
  let t: TestApp;
  let simatis: Instance;
  let mandat: Instance;
  let sansOrigine: Instance;
  let autreMandat: Instance;
  let entrepriseId: string;
  let autreEntrepriseId: string;
  const db = () => t.app.db;

  beforeAll(async () => {
    t = await setupTestApp();
    await createInstance(t.owner.db, { slug: 'cp-a', nom: 'A', type: 'propre' });
    simatis = await setModule(t.owner.db, 'cp-a', 'plan-action', true);
    const ent = async (nom: string) =>
      (
        await t.owner.db
          .insert(entreprises)
          .values({ instanceId: simatis.id, nom })
          .returning({ id: entreprises.id })
      )[0]!.id;
    entrepriseId = await ent('Entreprise Fictive A');
    autreEntrepriseId = await ent('Entreprise Fictive B');
    const mandatLie = async (slug: string, entreprise: string | null) => {
      await createInstance(t.owner.db, { slug, nom: slug, type: 'mandat' });
      const m = await setModule(t.owner.db, slug, 'plan-action', true);
      if (entreprise)
        await t.owner.db
          .update(instances)
          .set({
            config: { ...m.config, origine: { opportuniteId: 'o', entrepriseId: entreprise } },
          })
          .where(eq(instances.id, m.id));
      return (await t.owner.db.select().from(instances).where(eq(instances.id, m.id)))[0]!;
    };
    mandat = await mandatLie('cp-m', entrepriseId);
    autreMandat = await mandatLie('cp-n', autreEntrepriseId);
    sansOrigine = await mandatLie('cp-o', null);
  });
  afterAll(async () => {
    await t.drop();
  });

  // Un plan commercial complet (2 chantiers, une sous-action, un relais, un jalon lié, une phase),
  // démarrage le 4 janvier 2027, prêt à être envoyé.
  const commercial = async (envoyer = true, entreprise = entrepriseId) => {
    const p = await createPlan(db(), simatis, {
      titre: 'Plan commercial fictif',
      nature: 'commercial',
      entrepriseId: entreprise,
      demarrage: '2027-01-04',
      sourceType: 'diagnostic',
    });
    const a = (v: object, g: Parameters<typeof ajouterElement>[3]) =>
      ajouterElement(db(), simatis, p.id, g, v).then((r) => r.id);
    const c1 = await a({ titre: 'Premier chantier' }, 'chantiers');
    const c2 = await a({ titre: 'Second chantier' }, 'chantiers');
    const conseil = await a({ camp: 'simatis', libelle: 'Consultant' }, 'acteurs');
    const dirigeant = await a(
      { camp: 'client', libelle: 'Dirigeant', profil: 'dirigeant' },
      'acteurs',
    );
    const act1 = await a(
      {
        chantierId: c1,
        titre: 'Action 1',
        debut: '2027-01-04',
        fin: '2027-02-05',
        notePrivee: 'SECRET',
      },
      'actions',
    );
    await a(
      {
        chantierId: c1,
        parentId: act1,
        titre: 'Sous-action',
        debut: '2027-01-11',
        fin: '2027-01-22',
      },
      'actions',
    );
    await a(
      {
        chantierId: c2,
        titre: 'Action 2',
        debut: '2027-02-08',
        fin: '2027-03-05',
        statut: 'en_cours',
        avancement: 40,
      },
      'actions',
    );
    await a(
      { actionId: act1, acteurId: conseil, role: 'R', du: '2027-01-04', au: '2027-01-29' },
      'responsabilites',
    );
    await a({ actionId: act1, acteurId: dirigeant, role: 'A' }, 'responsabilites');
    await a(
      { date: '2027-02-05', libelle: 'Fin de l’action 1', type: 'jalon', actionId: act1 },
      'jalons',
    );
    await a({ libelle: 'Phase 1', debut: '2027-01-04', fin: '2027-03-05' }, 'phases');
    if (envoyer) {
      await updatePlan(db(), simatis, p.id, { statut: 'valide' });
      await updatePlan(db(), simatis, p.id, { statut: 'envoye' });
    }
    return p;
  };

  it('ne propose que les plans commerciaux envoyés de l’entreprise du mandat', async () => {
    const envoye = await commercial();
    await commercial(false);
    await commercial(true, autreEntrepriseId);
    const liste = await plansCommerciauxDisponibles(db(), mandat);
    expect(liste.map((p) => p.id)).toContain(envoye.id);
    expect(liste.every((p) => p.statut === 'envoye')).toBe(true);
    expect(liste.find((p) => p.id === envoye.id)).toMatchObject({
      titre: 'Plan commercial fictif',
      nbChantiers: 2,
      nbActions: 3,
      dejaCopie: false,
    });
    expect(await plansCommerciauxDisponibles(db(), sansOrigine)).toEqual([]);
    expect(await plansCommerciauxDisponibles(db(), simatis)).toEqual([]);
  });

  it('copie fidèlement le plan, sans notes privées ni liens vers les contacts', async () => {
    const source = await commercial();
    const formel = await creerPlanFormel(db(), mandat, { planCommercialId: source.id });
    expect(formel).toMatchObject({
      nature: 'formel',
      statut: 'brouillon',
      titre: 'Plan commercial fictif',
      demarrage: '2027-01-04',
      originePlanId: source.id,
      sourceType: 'diagnostic',
    });
    const c = await getPlanComplet(db(), mandat, formel.id);
    expect(c.chantiers.map((x) => x.titre)).toEqual(['Premier chantier', 'Second chantier']);
    expect(c.acteurs.map((x) => [x.libelle, x.camp, x.contactId])).toEqual([
      ['Consultant', 'simatis', null],
      ['Dirigeant', 'client', null],
    ]);
    expect(c.actions.map((x) => x.titre).sort()).toEqual(['Action 1', 'Action 2', 'Sous-action']);
    const a1 = c.actions.find((x) => x.titre === 'Action 1')!;
    const sous = c.actions.find((x) => x.titre === 'Sous-action')!;
    expect(sous.parentId).toBe(a1.id);
    expect(a1.chantierId).toBe(c.chantiers[0]!.id);
    expect(a1.notePrivee).toBeNull();
    expect(c.actions.find((x) => x.titre === 'Action 2')).toMatchObject({
      statut: 'a_venir',
      avancement: null,
    });
    expect(c.responsabilites.map((r) => [r.actionId === a1.id, r.role, r.du, r.au]).sort()).toEqual(
      [
        [true, 'A', null, null],
        [true, 'R', '2027-01-04', '2027-01-29'],
      ],
    );
    expect(c.jalons).toHaveLength(1);
    expect(c.jalons[0]).toMatchObject({
      libelle: 'Fin de l’action 1',
      date: '2027-02-05',
      actionId: a1.id,
    });
    expect(c.phases[0]).toMatchObject({ debut: '2027-01-04', fin: '2027-03-05' });
    expect(JSON.stringify(c)).not.toContain('SECRET');
    // Le plan commercial, lui, reste tel qu'envoyé.
    const intact = await getPlanComplet(db(), simatis, source.id);
    expect(intact.plan.statut).toBe('envoye');
    expect(intact.actions).toHaveLength(3);
  });

  it('un démarrage choisi à la signature décale tout le plan copié', async () => {
    const source = await commercial();
    const formel = await creerPlanFormel(db(), mandat, {
      planCommercialId: source.id,
      demarrage: '2027-02-01',
    });
    expect(formel.demarrage).toBe('2027-02-01');
    const c = await getPlanComplet(db(), mandat, formel.id);
    const a1 = c.actions.find((x) => x.titre === 'Action 1')!;
    expect([a1.debut, a1.fin]).toEqual(['2027-02-01', '2027-03-05']);
    expect(c.phases[0]).toMatchObject({ debut: '2027-02-01', fin: '2027-04-02' });
    expect(c.jalons[0]!.date).toBe('2027-03-05');
    expect(c.responsabilites.find((r) => r.role === 'R')).toMatchObject({
      du: '2027-02-01',
      au: '2027-02-26',
    });
  });

  it('refuse : hors mandat, sans entreprise liée, plan non envoyé, autre entreprise, déjà copié', async () => {
    const source = await commercial();
    await expect(creerPlanFormel(db(), simatis, { planCommercialId: source.id })).rejects.toThrow(
      'Le plan formel se crée dans l’espace d’un mandat',
    );
    await expect(
      creerPlanFormel(db(), sansOrigine, { planCommercialId: source.id }),
    ).rejects.toThrow('Ce mandat n’est lié à aucune entreprise');
    const brouillon = await commercial(false);
    await expect(creerPlanFormel(db(), mandat, { planCommercialId: brouillon.id })).rejects.toThrow(
      'envoyé',
    );
    await expect(
      creerPlanFormel(db(), autreMandat, { planCommercialId: source.id }),
    ).rejects.toBeInstanceOf(PlanIntrouvable);
    await creerPlanFormel(db(), mandat, { planCommercialId: source.id });
    await expect(creerPlanFormel(db(), mandat, { planCommercialId: source.id })).rejects.toThrow(
      'Ce plan commercial a déjà donné un plan formel',
    );
    const liste = await plansCommerciauxDisponibles(db(), mandat);
    expect(liste.find((p) => p.id === source.id)?.dejaCopie).toBe(true);
    await expect(
      creerPlanFormel(db(), mandat, { planCommercialId: '00000000-0000-4000-8000-000000000000' }),
    ).rejects.toBeInstanceOf(PlanIntrouvable);
    await expect(
      creerPlanFormel(db(), mandat, { planCommercialId: source.id, demarrage: 'pas une date' }),
    ).rejects.toBeInstanceOf(PlanInvalide);
  });
});
