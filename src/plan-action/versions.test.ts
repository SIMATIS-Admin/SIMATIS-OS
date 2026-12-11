import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { entreprises } from '../crm/schema.js';
import type { Instance } from '../instances/schema.js';
import { createInstance, setModule } from '../instances/service.js';
import { ajouterElement } from './elements.js';
import { createPlan, PlanIntrouvable, PlanInvalide, updatePlan } from './service.js';
import { figerVersion, lireVersion, listerVersions } from './versions.js';

describe("Plan d'action : versions et référence", () => {
  let t: TestApp;
  let simatis: Instance;
  let mandat: Instance;
  let autre: Instance;
  let entrepriseId: string;
  const db = () => t.app.db;

  beforeAll(async () => {
    t = await setupTestApp();
    await createInstance(t.owner.db, { slug: 'vs-a', nom: 'A', type: 'propre' });
    simatis = await setModule(t.owner.db, 'vs-a', 'plan-action', true);
    await createInstance(t.owner.db, { slug: 'vs-m', nom: 'M', type: 'mandat' });
    mandat = await setModule(t.owner.db, 'vs-m', 'plan-action', true);
    await createInstance(t.owner.db, { slug: 'vs-n', nom: 'N', type: 'mandat' });
    autre = await setModule(t.owner.db, 'vs-n', 'plan-action', true);
    const [e] = await t.owner.db
      .insert(entreprises)
      .values({ instanceId: simatis.id, nom: 'Entreprise Fictive' })
      .returning({ id: entreprises.id });
    entrepriseId = e!.id;
  });
  afterAll(async () => {
    await t.drop();
  });

  const formelAvecAction = async () => {
    const p = await createPlan(db(), mandat, {
      titre: 'Plan formel fictif',
      nature: 'formel',
      demarrage: '2027-01-04',
    });
    const c = (await ajouterElement(db(), mandat, p.id, 'chantiers', { titre: 'Chantier' })).id;
    await ajouterElement(db(), mandat, p.id, 'actions', {
      chantierId: c,
      titre: 'Action',
      debut: '2027-01-04',
      fin: '2027-02-01',
      notePrivee: 'SECRET INTERNE',
    });
    await updatePlan(db(), mandat, p.id, { notePrivee: 'SECRET DU PLAN' });
    return p;
  };

  it('valider un plan formel fige la v1, qui est la référence', async () => {
    const p = await formelAvecAction();
    expect(await listerVersions(db(), mandat, p.id)).toEqual([]);
    await updatePlan(db(), mandat, p.id, { statut: 'valide' });
    const versions = await listerVersions(db(), mandat, p.id);
    expect(versions).toHaveLength(1);
    expect(versions[0]).toMatchObject({ numero: 1, reference: true });
  });

  it("l'instantané garde le plan et ses éléments, jamais une note privée", async () => {
    const p = await formelAvecAction();
    await updatePlan(db(), mandat, p.id, { statut: 'valide' });
    const v = await lireVersion(db(), mandat, p.id, 1);
    const texte = JSON.stringify(v.contenu);
    expect(texte).not.toContain('SECRET');
    expect(texte).toContain('Chantier');
    expect(texte).toContain('Action');
    expect((v.contenu as { plan: { titre: string } }).plan.titre).toBe('Plan formel fictif');
  });

  it('une nouvelle version se fige à la main ; la dernière devient la référence', async () => {
    const p = await formelAvecAction();
    await updatePlan(db(), mandat, p.id, { statut: 'valide' });
    await updatePlan(db(), mandat, p.id, { statut: 'actif' });
    await figerVersion(db(), mandat, p.id, 'Après la revue de mars');
    const versions = await listerVersions(db(), mandat, p.id);
    expect(versions.map((v) => [v.numero, v.reference])).toEqual([
      [1, false],
      [2, true],
    ]);
    expect(versions[1]!.libelle).toBe('Après la revue de mars');
  });

  it('refuse une version sur un brouillon ou un plan clos', async () => {
    const p = await formelAvecAction();
    await expect(figerVersion(db(), mandat, p.id)).rejects.toThrow(
      'Validez le plan avant de figer une version',
    );
    await updatePlan(db(), mandat, p.id, { statut: 'valide' });
    await updatePlan(db(), mandat, p.id, { statut: 'actif' });
    await updatePlan(db(), mandat, p.id, { statut: 'clos' });
    await expect(figerVersion(db(), mandat, p.id)).rejects.toBeInstanceOf(PlanInvalide);
  });

  it("envoyer un plan commercial fige « ce qui a été vendu » ; pas d'autre version à la main", async () => {
    const p = await createPlan(db(), simatis, {
      titre: 'Plan commercial fictif',
      nature: 'commercial',
      entrepriseId,
    });
    await updatePlan(db(), simatis, p.id, { statut: 'valide' });
    expect(await listerVersions(db(), simatis, p.id)).toEqual([]);
    await updatePlan(db(), simatis, p.id, { statut: 'envoye' });
    expect((await listerVersions(db(), simatis, p.id)).map((v) => v.numero)).toEqual([1]);
    await expect(figerVersion(db(), simatis, p.id)).rejects.toThrow(
      'Le plan commercial se fige à l’envoi',
    );
  });

  it('revalider après être revenu au brouillon fige une nouvelle version', async () => {
    const p = await formelAvecAction();
    await updatePlan(db(), mandat, p.id, { statut: 'valide' });
    await updatePlan(db(), mandat, p.id, { statut: 'brouillon' });
    await updatePlan(db(), mandat, p.id, { statut: 'valide' });
    expect((await listerVersions(db(), mandat, p.id)).map((v) => v.numero)).toEqual([1, 2]);
  });

  it('ne voit pas les versions d’un autre espace, ni une version inexistante', async () => {
    const p = await formelAvecAction();
    await updatePlan(db(), mandat, p.id, { statut: 'valide' });
    await expect(listerVersions(db(), autre, p.id)).rejects.toBeInstanceOf(PlanIntrouvable);
    await expect(lireVersion(db(), mandat, p.id, 9)).rejects.toBeInstanceOf(PlanIntrouvable);
  });
});
