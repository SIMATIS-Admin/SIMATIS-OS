import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { withInstance } from '../db/context.js';
import { createInstance } from '../instances/service.js';
import type { Instance } from '../instances/schema.js';
import {
  planActeurs,
  planActions,
  planChantiers,
  planJalons,
  planPhases,
  planResponsabilites,
  plansAction,
} from './schema.js';

describe("Plan d'action : schéma", () => {
  let t: TestApp;
  let a: Instance;
  let b: Instance;

  beforeAll(async () => {
    t = await setupTestApp();
    a = await createInstance(t.owner.db, { slug: 'pa-a', nom: 'A', type: 'mandat' });
    b = await createInstance(t.owner.db, { slug: 'pa-b', nom: 'B', type: 'mandat' });
  });
  afterAll(async () => {
    await t.drop();
  });

  const creerPlan = async (instanceId: string) => {
    const [plan] = await t.owner.db
      .insert(plansAction)
      .values({ instanceId, nature: 'formel', titre: 'Plan fictif' })
      .returning();
    return plan!;
  };

  it("une ligne de plans_action d'une instance est invisible depuis une autre (RLS)", async () => {
    const plan = await creerPlan(a.id);
    const depuisB = await withInstance(t.app.db, b.id, (tx) => tx.select().from(plansAction));
    expect(depuisB).toHaveLength(0);
    const depuisA = await withInstance(t.app.db, a.id, (tx) => tx.select().from(plansAction));
    expect(depuisA.map((p) => p.id)).toContain(plan.id);
  });

  it('un plan neuf est un brouillon à démarrage non confirmé', async () => {
    const plan = await creerPlan(a.id);
    expect(plan.statut).toBe('brouillon');
    expect(plan.demarrageConfirme).toBe(false);
    expect(plan.sourceType).toBe('autre');
  });

  it('supprimer un plan supprime ses éléments, mais pas le contenu des autres plans', async () => {
    const plan = await creerPlan(a.id);
    const autre = await creerPlan(a.id);
    const db = t.owner.db;
    const [chantier] = await db
      .insert(planChantiers)
      .values({ instanceId: a.id, planId: plan.id, numero: 1, titre: 'Chantier', ordre: 0 })
      .returning();
    const [action] = await db
      .insert(planActions)
      .values({
        instanceId: a.id,
        planId: plan.id,
        chantierId: chantier!.id,
        ref: '1.1',
        titre: 'Action',
        ordre: 0,
      })
      .returning();
    const [acteur] = await db
      .insert(planActeurs)
      .values({ instanceId: a.id, planId: plan.id, camp: 'simatis', libelle: 'Consultant' })
      .returning();
    await db.insert(planResponsabilites).values({
      instanceId: a.id,
      actionId: action!.id,
      acteurId: acteur!.id,
      role: 'R',
    });
    await db.insert(planPhases).values({
      instanceId: a.id,
      planId: plan.id,
      libelle: 'Phase',
      debut: '2027-01-01',
      fin: '2027-06-30',
    });
    await db.insert(planJalons).values({
      instanceId: a.id,
      planId: plan.id,
      date: '2027-03-31',
      libelle: 'Revue',
      actionId: action!.id,
    });
    await db.insert(planChantiers).values({
      instanceId: a.id,
      planId: autre.id,
      numero: 1,
      titre: 'Autre',
      ordre: 0,
    });

    await db.delete(plansAction).where(eq(plansAction.id, plan.id));

    expect(
      (await db.select().from(planChantiers)).filter((c) => c.planId === plan.id),
    ).toHaveLength(0);
    expect((await db.select().from(planActions)).filter((x) => x.planId === plan.id)).toHaveLength(
      0,
    );
    expect((await db.select().from(planActeurs)).filter((x) => x.planId === plan.id)).toHaveLength(
      0,
    );
    expect((await db.select().from(planPhases)).filter((x) => x.planId === plan.id)).toHaveLength(
      0,
    );
    expect((await db.select().from(planJalons)).filter((x) => x.planId === plan.id)).toHaveLength(
      0,
    );
    expect(
      (await db.select().from(planResponsabilites)).filter((x) => x.actionId === action!.id),
    ).toHaveLength(0);
    const restants = await db.select().from(planChantiers);
    expect(restants.some((c) => c.planId === autre.id)).toBe(true);
  });

  it('supprimer une action supprime ses sous-actions et garde les jalons liés sans action', async () => {
    const plan = await creerPlan(a.id);
    const db = t.owner.db;
    const [chantier] = await db
      .insert(planChantiers)
      .values({ instanceId: a.id, planId: plan.id, numero: 1, titre: 'C', ordre: 0 })
      .returning();
    const [parent] = await db
      .insert(planActions)
      .values({
        instanceId: a.id,
        planId: plan.id,
        chantierId: chantier!.id,
        ref: '1.1',
        titre: 'Parent',
        ordre: 0,
      })
      .returning();
    await db.insert(planActions).values({
      instanceId: a.id,
      planId: plan.id,
      chantierId: chantier!.id,
      parentId: parent!.id,
      ref: '1.1.1',
      titre: 'Enfant',
      ordre: 0,
    });
    const [jalon] = await db
      .insert(planJalons)
      .values({
        instanceId: a.id,
        planId: plan.id,
        date: '2027-03-31',
        libelle: 'Jalon lié',
        actionId: parent!.id,
      })
      .returning();

    await db.delete(planActions).where(eq(planActions.id, parent!.id));

    const actions = await db.select().from(planActions);
    expect(actions.filter((x) => x.planId === plan.id)).toHaveLength(0);
    const [apres] = (await db.select().from(planJalons)).filter((j) => j.id === jalon!.id);
    expect(apres?.actionId).toBeNull();
  });
});
