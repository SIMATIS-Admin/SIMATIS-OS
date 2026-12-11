import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { entreprises } from '../crm/schema.js';
import type { Instance } from '../instances/schema.js';
import { createInstance, setModule } from '../instances/service.js';
import { transitionPermise } from './cycle.js';
import { decalerPlan } from './decalage.js';
import { ajouterElement, modifierElement, supprimerElement } from './elements.js';
import { createPlan, PlanInvalide, updatePlan } from './service.js';

describe("Plan d'action : transitions de statut (règle pure)", () => {
  it('commercial : brouillon, validé, envoyé ; jamais actif ni clos', () => {
    expect(transitionPermise('commercial', 'brouillon', 'valide')).toBe(true);
    expect(transitionPermise('commercial', 'valide', 'envoye')).toBe(true);
    expect(transitionPermise('commercial', 'valide', 'brouillon')).toBe(true);
    expect(transitionPermise('commercial', 'brouillon', 'envoye')).toBe(false);
    expect(transitionPermise('commercial', 'valide', 'actif')).toBe(false);
    expect(transitionPermise('commercial', 'envoye', 'brouillon')).toBe(false);
    expect(transitionPermise('commercial', 'envoye', 'clos')).toBe(false);
  });
  it('formel : brouillon, validé, actif, clos ; jamais envoyé', () => {
    expect(transitionPermise('formel', 'brouillon', 'valide')).toBe(true);
    expect(transitionPermise('formel', 'valide', 'actif')).toBe(true);
    expect(transitionPermise('formel', 'actif', 'clos')).toBe(true);
    expect(transitionPermise('formel', 'valide', 'brouillon')).toBe(true);
    expect(transitionPermise('formel', 'brouillon', 'actif')).toBe(false);
    expect(transitionPermise('formel', 'valide', 'envoye')).toBe(false);
    expect(transitionPermise('formel', 'actif', 'brouillon')).toBe(false);
  });
  it('rester au même statut est toujours permis', () => {
    expect(transitionPermise('formel', 'actif', 'actif')).toBe(true);
    expect(transitionPermise('commercial', 'envoye', 'envoye')).toBe(true);
  });
});

describe("Plan d'action : statuts et plan commercial figé", () => {
  let t: TestApp;
  let simatis: Instance;
  let mandat: Instance;
  let entrepriseId: string;
  const db = () => t.app.db;

  beforeAll(async () => {
    t = await setupTestApp();
    await createInstance(t.owner.db, { slug: 'cy-a', nom: 'A', type: 'propre' });
    simatis = await setModule(t.owner.db, 'cy-a', 'plan-action', true);
    await createInstance(t.owner.db, { slug: 'cy-m', nom: 'M', type: 'mandat' });
    mandat = await setModule(t.owner.db, 'cy-m', 'plan-action', true);
    const [e] = await t.owner.db
      .insert(entreprises)
      .values({ instanceId: simatis.id, nom: 'Entreprise Fictive' })
      .returning({ id: entreprises.id });
    entrepriseId = e!.id;
  });
  afterAll(async () => {
    await t.drop();
  });

  const commercial = () =>
    createPlan(db(), simatis, {
      titre: 'Plan commercial fictif',
      nature: 'commercial',
      entrepriseId,
      demarrage: '2027-01-04',
    });
  const formel = () => createPlan(db(), mandat, { titre: 'Plan formel fictif', nature: 'formel' });

  it('suit brouillon, validé, envoyé pour un plan commercial', async () => {
    const p = await commercial();
    expect((await updatePlan(db(), simatis, p.id, { statut: 'valide' })).statut).toBe('valide');
    expect((await updatePlan(db(), simatis, p.id, { statut: 'envoye' })).statut).toBe('envoye');
  });

  it('refuse un saut ou un statut qui ne va pas à la nature du plan, avec un message clair', async () => {
    const p = await commercial();
    await expect(updatePlan(db(), simatis, p.id, { statut: 'envoye' })).rejects.toThrow(
      'Un plan commercial se valide avant d’être envoyé',
    );
    await expect(updatePlan(db(), simatis, p.id, { statut: 'actif' })).rejects.toThrow(
      PlanInvalide,
    );
    const f = await formel();
    await expect(updatePlan(db(), mandat, f.id, { statut: 'actif' })).rejects.toThrow(PlanInvalide);
    await expect(updatePlan(db(), mandat, f.id, { statut: 'envoye' })).rejects.toThrow(
      PlanInvalide,
    );
  });

  describe('un plan commercial envoyé est figé', () => {
    const MESSAGE = 'Le plan commercial est envoyé : ce qui a été vendu ne change plus.';
    let planId: string;
    let chantierId: string;
    let actionId: string;

    beforeAll(async () => {
      const p = await commercial();
      planId = p.id;
      chantierId = (await ajouterElement(db(), simatis, planId, 'chantiers', { titre: 'C' })).id;
      actionId = (
        await ajouterElement(db(), simatis, planId, 'actions', {
          chantierId,
          titre: 'A',
          debut: '2027-01-04',
          fin: '2027-02-01',
        })
      ).id;
      await updatePlan(db(), simatis, planId, { statut: 'valide' });
      await updatePlan(db(), simatis, planId, { statut: 'envoye' });
    });

    it('refuse de changer le plan, sauf sa note privée', async () => {
      await expect(updatePlan(db(), simatis, planId, { titre: 'Autre' })).rejects.toThrow(MESSAGE);
      await expect(updatePlan(db(), simatis, planId, { statut: 'brouillon' })).rejects.toThrow(
        MESSAGE,
      );
      const p = await updatePlan(db(), simatis, planId, { notePrivee: 'Une remarque' });
      expect(p.notePrivee).toBe('Une remarque');
    });

    it('refuse d’ajouter, modifier ou supprimer un élément', async () => {
      await expect(
        ajouterElement(db(), simatis, planId, 'chantiers', { titre: 'D' }),
      ).rejects.toThrow(MESSAGE);
      await expect(
        modifierElement(db(), simatis, planId, 'actions', actionId, { titre: 'B' }),
      ).rejects.toThrow(MESSAGE);
      await expect(supprimerElement(db(), simatis, planId, 'actions', actionId)).rejects.toThrow(
        MESSAGE,
      );
    });

    it('refuse de décaler le démarrage', async () => {
      await expect(decalerPlan(db(), simatis, planId, '2027-02-01')).rejects.toThrow(MESSAGE);
    });
  });
});
