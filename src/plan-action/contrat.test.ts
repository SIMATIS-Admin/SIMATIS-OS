import { asc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import type { Instance } from '../instances/schema.js';
import { createInstance, setModule } from '../instances/service.js';
import {
  ajouterDateContrat,
  DateContratIntrouvable,
  listerDatesContrat,
  modifierDateContrat,
  supprimerDateContrat,
} from './contrat.js';
import { ajouterElement, supprimerElement } from './elements.js';
import { planHistorique } from './schema.js';
import {
  createPlan,
  PlanIndisponible,
  PlanIntrouvable,
  PlanInvalide,
  updatePlan,
} from './service.js';

describe("Plan d'action : dates du contrat", () => {
  let t: TestApp;
  let mandat: Instance;
  let autre: Instance;
  let sans: Instance;
  const db = () => t.app.db;

  beforeAll(async () => {
    t = await setupTestApp();
    await createInstance(t.owner.db, { slug: 'ct-m', nom: 'M', type: 'mandat' });
    mandat = await setModule(t.owner.db, 'ct-m', 'plan-action', true);
    await createInstance(t.owner.db, { slug: 'ct-n', nom: 'N', type: 'mandat' });
    autre = await setModule(t.owner.db, 'ct-n', 'plan-action', true);
    sans = await createInstance(t.owner.db, { slug: 'ct-x', nom: 'X', type: 'mandat' });
  });
  afterAll(async () => {
    await t.drop();
  });

  const plan = async (inst = mandat) => {
    const p = await createPlan(db(), inst, { titre: 'Plan fictif', nature: 'formel' });
    const chantier = (await ajouterElement(db(), inst, p.id, 'chantiers', { titre: 'Méthode' })).id;
    const action = (
      await ajouterElement(db(), inst, p.id, 'actions', {
        chantierId: chantier,
        titre: 'Livrer la grille',
        debut: '2027-01-04',
        fin: '2027-02-12',
      })
    ).id;
    return { planId: p.id, action };
  };

  it('ajoute, liste par date, modifie et supprime', async () => {
    const { planId, action } = await plan();
    const b = await ajouterDateContrat(db(), mandat, planId, {
      libelle: 'Fin de phase 2',
      date: '2027-06-30',
    });
    const a = await ajouterDateContrat(db(), mandat, planId, {
      libelle: 'Livraison de la grille',
      date: '2027-02-01',
      actionId: action,
    });
    const liste = await listerDatesContrat(db(), mandat, planId);
    expect(liste.map((d) => d.libelle)).toEqual(['Livraison de la grille', 'Fin de phase 2']);
    expect(liste[0]).toMatchObject({ id: a.id, date: '2027-02-01', actionId: action });
    expect(liste[1]).toMatchObject({ id: b.id, actionId: null });

    const modifiee = await modifierDateContrat(db(), mandat, planId, b.id, {
      date: '2027-07-15',
      actionId: action,
    });
    expect(modifiee).toMatchObject({ date: '2027-07-15', actionId: action });
    await supprimerDateContrat(db(), mandat, planId, b.id);
    expect((await listerDatesContrat(db(), mandat, planId)).map((d) => d.id)).toEqual([a.id]);
  });

  it('refuse un libellé vide, une date invalide et une action d’un autre plan', async () => {
    const { planId } = await plan();
    const { action: etrangere } = await plan();
    await expect(
      ajouterDateContrat(db(), mandat, planId, { libelle: '  ', date: '2027-06-30' }),
    ).rejects.toBeInstanceOf(PlanInvalide);
    await expect(
      ajouterDateContrat(db(), mandat, planId, { libelle: 'Fin', date: '30/06/2027' }),
    ).rejects.toBeInstanceOf(PlanInvalide);
    await expect(
      ajouterDateContrat(db(), mandat, planId, {
        libelle: 'Fin',
        date: '2027-06-30',
        actionId: etrangere,
      }),
    ).rejects.toBeInstanceOf(PlanInvalide);
  });

  it('une date du contrat ne bouge pas quand le plan est décalé', async () => {
    const { planId } = await plan();
    const d = await ajouterDateContrat(db(), mandat, planId, {
      libelle: 'Signature',
      date: '2027-03-01',
    });
    const { decalerPlan } = await import('./decalage.js');
    await updatePlan(db(), mandat, planId, { demarrage: '2027-01-04' });
    await decalerPlan(db(), mandat, planId, '2027-02-01');
    expect((await listerDatesContrat(db(), mandat, planId))[0]).toMatchObject({
      id: d.id,
      date: '2027-03-01',
    });
  });

  it('garde son jour quand l’action liée est supprimée', async () => {
    const { planId, action } = await plan();
    const d = await ajouterDateContrat(db(), mandat, planId, {
      libelle: 'Livraison',
      date: '2027-02-01',
      actionId: action,
    });
    await supprimerElement(db(), mandat, planId, 'actions', action);
    expect((await listerDatesContrat(db(), mandat, planId))[0]).toMatchObject({
      id: d.id,
      date: '2027-02-01',
      actionId: null,
    });
  });

  it('trace les changements d’un plan validé, pas ceux d’un brouillon', async () => {
    const { planId } = await plan();
    const brouillon = await ajouterDateContrat(db(), mandat, planId, {
      libelle: 'Premier jalon',
      date: '2027-03-01',
    });
    const lire = () =>
      t.owner.db
        .select({ resume: planHistorique.resume })
        .from(planHistorique)
        .where(eq(planHistorique.planId, planId))
        .orderBy(asc(planHistorique.createdAt));
    const avant = (await lire()).length;
    await updatePlan(db(), mandat, planId, { statut: 'valide' });
    const apresValidation = (await lire()).length;
    expect(apresValidation).toBeGreaterThanOrEqual(avant);

    await modifierDateContrat(db(), mandat, planId, brouillon.id, { date: '2027-04-01' });
    await supprimerDateContrat(db(), mandat, planId, brouillon.id);
    await ajouterDateContrat(db(), mandat, planId, { libelle: 'Bilan', date: '2027-09-01' });
    const resumes = (await lire()).slice(apresValidation).map((h) => h.resume);
    expect(resumes).toEqual([
      'Date du contrat « Premier jalon » : date 01/03/2027 → 01/04/2027',
      'Date du contrat supprimée : « Premier jalon » (01/04/2027)',
      'Date du contrat ajoutée : « Bilan » (01/09/2027)',
    ]);
  });

  it('isole les espaces et exige le module', async () => {
    const { planId } = await plan();
    const d = await ajouterDateContrat(db(), mandat, planId, {
      libelle: 'Signature',
      date: '2027-03-01',
    });
    await expect(listerDatesContrat(db(), autre, planId)).rejects.toBeInstanceOf(PlanIntrouvable);
    await expect(
      modifierDateContrat(db(), autre, planId, d.id, { date: '2027-04-01' }),
    ).rejects.toBeInstanceOf(PlanIntrouvable);
    await expect(listerDatesContrat(db(), sans, planId)).rejects.toBeInstanceOf(PlanIndisponible);
    await expect(
      modifierDateContrat(db(), mandat, planId, '00000000-0000-4000-8000-000000000000', {
        date: '2027-04-01',
      }),
    ).rejects.toBeInstanceOf(DateContratIntrouvable);
  });
});
