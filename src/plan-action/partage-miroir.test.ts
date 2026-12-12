import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { createInstance, setEcrituresReelles, setModule } from '../instances/service.js';
import { partenaires } from '../partenaires/schema.js';
import { ajouterElement } from './elements.js';
import { creerAcces } from './partage.js';
import { planAccesExternes } from './schema.js';
import { createPlan, PlanInvalide, updatePlan } from './service.js';

const T0 = new Date('2027-03-10T12:00:00Z');

// Tous les noms et valeurs sont fictifs.
describe("Plan d'action : miroir chez le client, accès par le relais", () => {
  let t: TestApp;
  let sans: Instance;
  let relie: Instance;
  const db = () => t.app.db;

  beforeAll(async () => {
    t = await setupTestApp();
    await createInstance(t.owner.db, { slug: 'mi-sans', nom: 'Sans CRM relié', type: 'mandat' });
    sans = await setModule(t.owner.db, 'mi-sans', 'plan-action', true);
    await createInstance(t.owner.db, { slug: 'mi-relie', nom: 'CRM relié', type: 'mandat' });
    relie = await setModule(t.owner.db, 'mi-relie', 'plan-action', true);
    relie = await setEcrituresReelles(t.owner.db, 'mi-relie', true);
    await withInstance(db(), relie.id, (tx) =>
      tx.insert(partenaires).values({
        instanceId: relie.id,
        connexionId: 'cx-fictive',
        noeudId: 'noeud-fictif',
        nom: 'Intranet fictif',
        mode: 'client',
        statut: 'active',
      }),
    );
  });
  afterAll(async () => {
    await t.drop();
  });

  const plan = async (instance: Instance) => {
    const p = await createPlan(db(), instance, { titre: 'Plan fictif', nature: 'formel' });
    await ajouterElement(db(), instance, p.id, 'chantiers', { titre: 'Offre' });
    const dir = await ajouterElement(db(), instance, p.id, 'acteurs', {
      camp: 'client',
      libelle: 'Dirigeante',
      profil: 'dirigeant',
    });
    const mem = await ajouterElement(db(), instance, p.id, 'acteurs', {
      camp: 'client',
      libelle: 'Membre',
      profil: 'membre',
    });
    await updatePlan(db(), instance, p.id, { statut: 'valide' });
    return { planId: p.id, dir: dir.id, mem: mem.id };
  };

  describe('création', () => {
    it('ouvre un accès par le relais : pas de lien, identifiant du client et connexion gardés', async () => {
      const p = await plan(relie);
      const a = await creerAcces(
        db(),
        relie,
        p.planId,
        { acteurId: p.dir, refClient: 'utilisateur-17' },
        T0,
      );
      expect(a.jeton).toBeNull();
      const [ligne] = await withInstance(db(), relie.id, (tx) =>
        tx.select().from(planAccesExternes).where(eq(planAccesExternes.id, a.id)),
      );
      expect(ligne).toMatchObject({
        canal: 'relais',
        refClient: 'utilisateur-17',
        etat: 'jamais',
      });
      const [partenaire] = await withInstance(db(), relie.id, (tx) =>
        tx.select().from(partenaires).where(eq(partenaires.connexionId, 'cx-fictive')),
      );
      expect(ligne?.partenaireId).toBe(partenaire?.id);
    });

    it("exige l'identifiant de la personne chez le client", async () => {
      const p = await plan(relie);
      await expect(creerAcces(db(), relie, p.planId, { acteurId: p.dir }, T0)).rejects.toThrow(
        /identifiant/i,
      );
    });

    it('refuse deux personnes sous le même identifiant dans un plan, accepte le même ailleurs', async () => {
      const p = await plan(relie);
      await creerAcces(db(), relie, p.planId, { acteurId: p.dir, refClient: 'u-1' }, T0);
      await expect(
        creerAcces(db(), relie, p.planId, { acteurId: p.mem, refClient: 'u-1' }, T0),
      ).rejects.toThrow(PlanInvalide);
      const autre = await plan(relie);
      await expect(
        creerAcces(db(), relie, autre.planId, { acteurId: autre.dir, refClient: 'u-1' }, T0),
      ).resolves.toMatchObject({ jeton: null });
    });

    it("garde le canal « site » sans connexion client, et refuse un identifiant client alors", async () => {
      const p = await plan(sans);
      await expect(
        creerAcces(db(), sans, p.planId, { acteurId: p.dir, refClient: 'u-9' }, T0),
      ).rejects.toThrow(/CRM/);
      const a = await creerAcces(db(), sans, p.planId, { acteurId: p.dir }, T0);
      expect(a.jeton).toMatch(/^[0-9a-f]{64}$/);
      const [ligne] = await withInstance(db(), sans.id, (tx) =>
        tx
          .select()
          .from(planAccesExternes)
          .where(and(eq(planAccesExternes.id, a.id))),
      );
      expect(ligne).toMatchObject({ canal: 'site', refClient: null, partenaireId: null });
    });
  });
});
