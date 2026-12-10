import Fastify from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { entreprises } from '../crm/schema.js';
import type { Instance } from '../instances/schema.js';
import { createInstance, setModule } from '../instances/service.js';
import { creerPlanExemple } from './exemple.js';
import { registerPlanActionRoutes } from './routes.js';
import { getPlanComplet } from './service.js';

describe("Plan d'action : plan d'exemple fictif", () => {
  let t: TestApp;
  let mandat: Instance;
  let propre: Instance;

  beforeAll(async () => {
    t = await setupTestApp();
    await createInstance(t.owner.db, { slug: 'ex-m', nom: 'M', type: 'mandat' });
    mandat = await setModule(t.owner.db, 'ex-m', 'plan-action', true);
    await createInstance(t.owner.db, { slug: 'ex-p', nom: 'P', type: 'propre' });
    propre = await setModule(t.owner.db, 'ex-p', 'plan-action', true);
  });
  afterAll(async () => {
    await t.drop();
  });

  // Jeudi 10 décembre 2026 : le démarrage de l'exemple est le lundi de cette semaine.
  const jeudi = new Date('2026-12-10T10:00:00Z');

  it('crée un plan formel complet dans un mandat', async () => {
    const plan = await creerPlanExemple(t.app.db, mandat, jeudi);
    expect(plan).toMatchObject({
      nature: 'formel',
      demarrage: '2026-12-07',
      demarrageConfirme: false,
    });
    const c = await getPlanComplet(t.app.db, mandat, plan.id);
    expect(c.chantiers).toHaveLength(3);
    expect(c.actions).toHaveLength(11);
    expect(c.actions.filter((a) => a.parentId)).toHaveLength(2);
    expect(c.acteurs).toHaveLength(4);
    expect(c.phases).toHaveLength(2);
    expect(c.jalons.map((j) => j.type).sort()).toEqual(['bilan', 'decision', 'revue']);
    expect(c.actions.some((a) => a.continue)).toBe(true);
    expect(c.actions.some((a) => a.statut === 'faite')).toBe(true);
    expect(c.actions.some((a) => a.statut === 'en_cours')).toBe(true);
  });

  it('chaque action de premier niveau a un responsable R, et une action change de mains en cours de route', async () => {
    const plan = await creerPlanExemple(t.app.db, mandat, jeudi);
    const c = await getPlanComplet(t.app.db, mandat, plan.id);
    const racines = c.actions.filter((a) => !a.parentId);
    for (const a of racines)
      expect(c.responsabilites.some((r) => r.actionId === a.id && r.role === 'R')).toBe(true);
    const relais = c.actions.find((a) => a.continue)!;
    const r = c.responsabilites.filter((x) => x.actionId === relais.id && x.role === 'R');
    expect(r).toHaveLength(2);
    expect(r.every((x) => x.du !== null)).toBe(true);
    // Le premier passage s'achève avant que le second ne commence.
    const [premier, second] = [...r].sort((a, b) => a.du!.localeCompare(b.du!));
    expect(premier!.au! < second!.du!).toBe(true);
    expect(
      c.responsabilites.some((x) => x.actionId === relais.id && x.role === 'A' && x.du === null),
    ).toBe(true);
  });

  it("crée un plan commercial et son entreprise fictive dans l'instance propre, sans la dupliquer", async () => {
    const plan = await creerPlanExemple(t.app.db, propre, jeudi);
    expect(plan.nature).toBe('commercial');
    expect(plan.entrepriseId).not.toBeNull();
    const second = await creerPlanExemple(t.app.db, propre, jeudi);
    expect(second.entrepriseId).toBe(plan.entrepriseId);
    const lignes = (await t.owner.db.select().from(entreprises)).filter(
      (e) => e.instanceId === propre.id,
    );
    expect(lignes.map((e) => e.nom)).toEqual(['Entreprise Fictive (exemple)']);
  });

  it("n'emploie que des noms fictifs", async () => {
    const plan = await creerPlanExemple(t.app.db, mandat, jeudi);
    const c = await getPlanComplet(t.app.db, mandat, plan.id);
    expect(plan.titre).toContain('fictif');
    for (const a of c.acteurs.filter((x) => x.camp !== 'simatis'))
      expect(a.libelle.toLowerCase()).toContain('fictif');
  });

  it('POST /plans-action/exemple renvoie le plan', async () => {
    const f = Fastify();
    registerPlanActionRoutes(f, { db: t.app.db });
    const res = await f.inject({ method: 'POST', url: '/api/i/ex-m/plans-action/exemple' });
    expect(res.statusCode).toBe(200);
    expect(res.json<{ titre: string }>().titre).toContain('exemple fictif');
  });
});
