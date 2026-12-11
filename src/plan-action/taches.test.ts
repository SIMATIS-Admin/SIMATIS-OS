import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { entreprises, taches } from '../crm/schema.js';
import { currentInstance } from '../db/columns.js';
import { createTache, updateTache } from '../crm/taches.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { createInstance, setModule } from '../instances/service.js';
import { marquerFait } from '../pilotage/brief.js';
import { ajouterElement } from './elements.js';
import { listerHistorique } from './historique.js';
import { createPlan, getPlanComplet, PlanInvalide } from './service.js';
import { planActions, plansAction } from './schema.js';
import { creerTacheLiee, delierTache, lierTache, tachesDeAction, tachesDuPlan } from './taches.js';

describe("Plan d'action : tâches liées aux actions", () => {
  let t: TestApp;
  let mandat: Instance;
  let autre: Instance;
  const db = () => t.app.db;
  const deps = { secretsDir: '/nulle-part', realWrites: false };

  beforeAll(async () => {
    t = await setupTestApp();
    await createInstance(t.owner.db, { slug: 'tl-m', nom: 'M', type: 'mandat' });
    mandat = await setModule(t.owner.db, 'tl-m', 'plan-action', true);
    await createInstance(t.owner.db, { slug: 'tl-n', nom: 'N', type: 'mandat' });
    autre = await setModule(t.owner.db, 'tl-n', 'plan-action', true);
  });
  afterAll(async () => {
    await t.drop();
  });

  // Un plan formel fictif avec un chantier et une action ; renvoie leurs identifiants.
  const planFictif = async (instance = mandat) => {
    const plan = await createPlan(db(), instance, { titre: 'Plan fictif', nature: 'formel' });
    const chantier = await ajouterElement(db(), instance, plan.id, 'chantiers', {
      titre: 'Chantier fictif',
    });
    const action = await ajouterElement(db(), instance, plan.id, 'actions', {
      chantierId: chantier.id,
      titre: 'Action fictive',
    });
    return { planId: plan.id, actionId: action.id };
  };

  const etatAction = async (instance: Instance, planId: string, actionId: string) => {
    const complet = await getPlanComplet(db(), instance, planId);
    const a = complet.actions.find((x) => x.id === actionId);
    if (!a) throw new Error('Action absente');
    return { statut: a.statut, avancement: a.avancement };
  };

  it('crée une tâche interne liée à une action', async () => {
    const { actionId } = await planFictif();
    const tache = await creerTacheLiee(db(), mandat, actionId, {
      titre: 'Préparer le support',
      echeance: '2027-01-12T09:00:00.000Z',
      dureeMinutes: 90,
    });
    expect(tache).toMatchObject({ titre: 'Préparer le support', dureeMinutes: 90, fait: false });
    const [ligne] = await withInstance(db(), mandat.id, (tx) =>
      tx.select().from(taches).where(eq(taches.id, tache.id)),
    );
    expect(ligne).toMatchObject({ interne: true, planActionId: actionId, source: 'natif' });
    expect(await tachesDeAction(db(), mandat, actionId)).toHaveLength(1);
  });

  it("refuse une action d'un autre espace ou inconnue", async () => {
    const { actionId } = await planFictif(autre);
    await expect(creerTacheLiee(db(), mandat, actionId, { titre: 'X' })).rejects.toBeInstanceOf(
      PlanInvalide,
    );
    await expect(
      creerTacheLiee(db(), mandat, '00000000-0000-0000-0000-000000000000', { titre: 'X' }),
    ).rejects.toBeInstanceOf(PlanInvalide);
  });

  it("refuse de lier à l'action d'un plan commercial envoyé", async () => {
    await createInstance(t.owner.db, { slug: 'tl-p', nom: 'P', type: 'propre' });
    const propre = await setModule(t.owner.db, 'tl-p', 'plan-action', true);
    const [entreprise] = await withInstance(db(), propre.id, (tx) =>
      tx
        .insert(entreprises)
        .values({ instanceId: currentInstance, nom: 'Entreprise fictive' })
        .returning({ id: entreprises.id }),
    );
    const plan = await createPlan(db(), propre, {
      titre: 'Plan commercial fictif',
      nature: 'commercial',
      entrepriseId: entreprise!.id,
    });
    const chantier = await ajouterElement(db(), propre, plan.id, 'chantiers', { titre: 'C' });
    const action = await ajouterElement(db(), propre, plan.id, 'actions', {
      chantierId: chantier.id,
      titre: 'A',
    });
    const tache = await creerTacheLiee(db(), propre, action.id, { titre: 'Avant envoi' });
    await withInstance(db(), propre.id, (tx) =>
      tx.update(plansAction).set({ statut: 'envoye' }).where(eq(plansAction.id, plan.id)),
    );
    await expect(creerTacheLiee(db(), propre, action.id, { titre: 'X' })).rejects.toBeInstanceOf(
      PlanInvalide,
    );
    // Cocher une tâche existante ne plante pas, et ne touche pas le plan figé.
    await updateTache(db(), propre, tache.id, { fait: true }, deps);
    expect(await etatAction(propre, plan.id, action.id)).toEqual({
      statut: 'a_venir',
      avancement: 0,
    });
  });

  it('cocher la seule tâche met l’action à « faite »', async () => {
    const { planId, actionId } = await planFictif();
    const tache = await creerTacheLiee(db(), mandat, actionId, { titre: 'Seule tâche' });
    await updateTache(db(), mandat, tache.id, { fait: true }, deps);
    expect(await etatAction(mandat, planId, actionId)).toEqual({
      statut: 'faite',
      avancement: 100,
    });
  });

  it('avec deux tâches, la première cochée met l’action « en cours » à 50 %', async () => {
    const { planId, actionId } = await planFictif();
    const a = await creerTacheLiee(db(), mandat, actionId, { titre: 'A' });
    const b = await creerTacheLiee(db(), mandat, actionId, { titre: 'B' });
    await updateTache(db(), mandat, a.id, { fait: true }, deps);
    expect(await etatAction(mandat, planId, actionId)).toEqual({
      statut: 'en_cours',
      avancement: 50,
    });
    await updateTache(db(), mandat, b.id, { fait: true }, deps);
    expect(await etatAction(mandat, planId, actionId)).toEqual({
      statut: 'faite',
      avancement: 100,
    });
    // Décocher une tâche fait redescendre l'action.
    await updateTache(db(), mandat, b.id, { fait: false }, deps);
    expect(await etatAction(mandat, planId, actionId)).toEqual({
      statut: 'en_cours',
      avancement: 50,
    });
  });

  it('marquer faite depuis le brief avance aussi l’action', async () => {
    const { planId, actionId } = await planFictif();
    const tache = await creerTacheLiee(db(), mandat, actionId, { titre: 'Depuis le brief' });
    await marquerFait(db(), mandat, tache.id, deps);
    expect(await etatAction(mandat, planId, actionId)).toEqual({
      statut: 'faite',
      avancement: 100,
    });
  });

  it('ne touche ni une action abandonnée ni le statut « bloquée » sans tâche terminée', async () => {
    const { planId, actionId } = await planFictif();
    const a = await creerTacheLiee(db(), mandat, actionId, { titre: 'A' });
    await creerTacheLiee(db(), mandat, actionId, { titre: 'B' });
    await withInstance(db(), mandat.id, (tx) =>
      tx.update(planActions).set({ statut: 'abandonnee' }).where(eq(planActions.id, actionId)),
    );
    await updateTache(db(), mandat, a.id, { fait: true }, deps);
    expect((await etatAction(mandat, planId, actionId)).statut).toBe('abandonnee');

    await withInstance(db(), mandat.id, (tx) =>
      tx.update(planActions).set({ statut: 'bloquee' }).where(eq(planActions.id, actionId)),
    );
    await updateTache(db(), mandat, a.id, { fait: false }, deps);
    await updateTache(db(), mandat, a.id, { fait: true }, deps);
    // Une action bloquée avance (50 %) mais reste bloquée tant que tout n'est pas fait.
    expect(await etatAction(mandat, planId, actionId)).toEqual({
      statut: 'bloquee',
      avancement: 50,
    });
  });

  it('une tâche non liée ne change rien', async () => {
    const { planId, actionId } = await planFictif();
    const libre = (await createTache(db(), mandat, { titre: 'Libre', hubspot: false }, deps)) as {
      id: string;
    };
    await updateTache(db(), mandat, libre.id, { fait: true }, deps);
    expect(await etatAction(mandat, planId, actionId)).toEqual({
      statut: 'a_venir',
      avancement: null,
    });
  });

  it('délier une tâche recalcule l’action', async () => {
    const { planId, actionId } = await planFictif();
    const a = await creerTacheLiee(db(), mandat, actionId, { titre: 'A' });
    const b = await creerTacheLiee(db(), mandat, actionId, { titre: 'B' });
    await updateTache(db(), mandat, a.id, { fait: true }, deps);
    await delierTache(db(), mandat, b.id);
    expect(await etatAction(mandat, planId, actionId)).toEqual({
      statut: 'faite',
      avancement: 100,
    });
    expect(await tachesDeAction(db(), mandat, actionId)).toHaveLength(1);
  });

  it('lie une tâche existante, la tâche gardant son caractère interne ou non', async () => {
    const { planId, actionId } = await planFictif();
    const libre = (await createTache(db(), mandat, { titre: 'Libre', hubspot: false }, deps)) as {
      id: string;
    };
    await lierTache(db(), mandat, libre.id, actionId);
    await updateTache(db(), mandat, libre.id, { fait: true }, deps);
    expect(await etatAction(mandat, planId, actionId)).toEqual({
      statut: 'faite',
      avancement: 100,
    });
    const [ligne] = await withInstance(db(), mandat.id, (tx) =>
      tx.select().from(taches).where(eq(taches.id, libre.id)),
    );
    expect(ligne?.interne).toBe(false);
  });

  it("n'accède jamais à une tâche d'un autre espace", async () => {
    const { actionId } = await planFictif();
    const etrangere = (await createTache(
      db(),
      autre,
      { titre: 'Ailleurs', hubspot: false },
      deps,
    )) as {
      id: string;
    };
    await expect(lierTache(db(), mandat, etrangere.id, actionId)).rejects.toBeInstanceOf(
      PlanInvalide,
    );
  });

  it('inscrit la progression à l’historique d’un plan validé, pas d’un brouillon', async () => {
    const brouillon = await planFictif();
    const t1 = await creerTacheLiee(db(), mandat, brouillon.actionId, { titre: 'Brouillon' });
    await updateTache(db(), mandat, t1.id, { fait: true }, deps);
    expect(await listerHistorique(db(), mandat, brouillon.planId)).toHaveLength(0);

    const valide = await planFictif();
    await withInstance(db(), mandat.id, (tx) =>
      tx.update(plansAction).set({ statut: 'valide' }).where(eq(plansAction.id, valide.planId)),
    );
    const t2 = await creerTacheLiee(db(), mandat, valide.actionId, { titre: 'Validé' });
    await updateTache(db(), mandat, t2.id, { fait: true }, deps);
    const historique = await listerHistorique(db(), mandat, valide.planId);
    expect(historique[0]).toMatchObject({ raison: 'Tâches cochées ou décochées' });
    expect(historique[0]?.resume).toContain('statut à venir → faite');
  });

  it('regroupe par action les tâches liées de tout un plan, sans celles des autres plans', async () => {
    const { planId, actionId } = await planFictif();
    const autrePlan = await planFictif();
    const [chantier] = (await getPlanComplet(db(), mandat, planId)).chantiers;
    const seconde = await ajouterElement(db(), mandat, planId, 'actions', {
      chantierId: chantier!.id,
      titre: 'Seconde action',
    });
    await creerTacheLiee(db(), mandat, actionId, {
      titre: 'Tâche B',
      echeance: '2027-02-02T09:00:00.000Z',
    });
    await creerTacheLiee(db(), mandat, actionId, {
      titre: 'Tâche A',
      echeance: '2027-01-02T09:00:00.000Z',
    });
    await creerTacheLiee(db(), mandat, autrePlan.actionId, { titre: 'Tâche ailleurs' });
    const parAction = await tachesDuPlan(db(), mandat, planId);
    expect(Object.keys(parAction)).toEqual([actionId]);
    expect(parAction[actionId]?.map((x) => x.titre)).toEqual(['Tâche A', 'Tâche B']);
    expect(parAction[seconde.id]).toBeUndefined();
  });

  it("ne lit pas les tâches d'un plan d'un autre espace", async () => {
    const { planId, actionId } = await planFictif();
    await creerTacheLiee(db(), mandat, actionId, { titre: 'Tâche fictive' });
    expect(await tachesDuPlan(db(), autre, planId)).toEqual({});
  });
});
