import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { entreprises } from '../crm/schema.js';
import type { Instance } from '../instances/schema.js';
import { createInstance, setModule } from '../instances/service.js';
import { ajouterElement, modifierElement } from './elements.js';
import {
  demanderDecisions,
  listerRevues,
  modifierRevue,
  preparerRevue,
  RevueIntrouvable,
  supprimerRevue,
} from './revues.js';
import { planHistorique, planJalons, planRevues, plansAction } from './schema.js';
import {
  createPlan,
  getPlanComplet,
  PlanIntrouvable,
  PlanInvalide,
  updatePlan,
} from './service.js';

describe("Plan d'action : revues", () => {
  let t: TestApp;
  let propre: Instance;
  let mandat: Instance;
  let autre: Instance;
  let entrepriseId: string;
  const db = () => t.app.db;

  beforeAll(async () => {
    t = await setupTestApp();
    await createInstance(t.owner.db, { slug: 'rv-s', nom: 'S', type: 'propre' });
    propre = await setModule(t.owner.db, 'rv-s', 'plan-action', true);
    await createInstance(t.owner.db, { slug: 'rv-m', nom: 'M', type: 'mandat' });
    mandat = await setModule(t.owner.db, 'rv-m', 'plan-action', true);
    await createInstance(t.owner.db, { slug: 'rv-n', nom: 'N', type: 'mandat' });
    autre = await setModule(t.owner.db, 'rv-n', 'plan-action', true);
    const [e] = await t.owner.db
      .insert(entreprises)
      .values({ instanceId: propre.id, nom: 'Entreprise Fictive' })
      .returning({ id: entreprises.id });
    entrepriseId = e!.id;
  });
  afterAll(async () => {
    await t.drop();
  });

  // Un plan formel avec une action en retard et un jalon de revue ; `valide` le passe en validé.
  const plan = async (valide = true) => {
    const p = await createPlan(db(), mandat, {
      titre: 'Plan formel fictif',
      nature: 'formel',
      demarrage: '2020-01-06',
    });
    const chantier = (await ajouterElement(db(), mandat, p.id, 'chantiers', { titre: 'Méthode' }))
      .id;
    const action = (
      await ajouterElement(db(), mandat, p.id, 'actions', {
        chantierId: chantier,
        titre: 'Grille',
        debut: '2020-01-06',
        fin: '2020-02-03',
      })
    ).id;
    const jalon = (
      await ajouterElement(db(), mandat, p.id, 'jalons', {
        libelle: 'Revue du trimestre',
        date: '2020-04-01',
        type: 'revue',
      })
    ).id;
    if (valide) await updatePlan(db(), mandat, p.id, { statut: 'valide' });
    return { id: p.id, action, jalon };
  };

  it('on ne prépare pas de revue sur un brouillon ni sur un plan commercial', async () => {
    const brouillon = await plan(false);
    await expect(preparerRevue(db(), mandat, brouillon.id, {})).rejects.toThrow(
      'Validez le plan avant de préparer une revue.',
    );
    const c = await createPlan(db(), propre, {
      titre: 'Plan commercial fictif',
      nature: 'commercial',
      entrepriseId,
    });
    await expect(preparerRevue(db(), propre, c.id, {})).rejects.toThrow(
      'Un plan commercial n’a pas de revue.',
    );
  });

  it('prépare l’état du plan : avancement, retards, jalons manqués, changements', async () => {
    const p = await plan();
    const r = await preparerRevue(db(), mandat, p.id, { jalonId: p.jalon });
    expect(r.statut).toBe('preparee');
    expect(r.date).toBe('2020-04-01');
    expect(r.jalonId).toBe(p.jalon);
    expect(r.preparation.suivi.retards.map((x) => x.ref)).toEqual(['1.1']);
    expect(r.preparation.suivi.jalonsManques.map((x) => x.libelle)).toEqual(['Revue du trimestre']);
    expect(r.preparation.changements).toEqual([
      'Plan validé : version 1 figée',
      'Statut du plan : brouillon → validé',
    ]);
  });

  it('un plan sans retard ni historique se prépare à vide, sans planter', async () => {
    const p = await createPlan(db(), mandat, { titre: 'Plan vide', nature: 'formel' });
    await updatePlan(db(), mandat, p.id, { statut: 'valide' });
    const r = await preparerRevue(db(), mandat, p.id, {});
    expect(r.preparation.suivi.retards).toEqual([]);
    expect(r.preparation.suivi.avancement.total).toBe(0);
    expect(r.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('la revue suivante ne montre que ce qui a changé depuis la précédente', async () => {
    const p = await plan();
    await preparerRevue(db(), mandat, p.id, {});
    await modifierElement(db(), mandat, p.id, 'actions', p.action, { statut: 'en_cours' });
    const seconde = await preparerRevue(db(), mandat, p.id, {});
    expect(seconde.preparation.changements).toEqual([
      'Action 1.1 « Grille » : statut à venir → en cours',
    ]);
  });

  it('un changement fait quelques microsecondes avant la revue précédente n’est pas recompté', async () => {
    const p = await plan();
    // Précision d'une milliseconde côté JavaScript : la revue est à .123789, le changement à .123456.
    await t.owner.db.insert(planRevues).values({
      instanceId: mandat.id,
      planId: p.id,
      date: '2027-01-01',
      preparation: {
        suivi: (await preparerRevue(db(), mandat, p.id, {})).preparation.suivi,
        changements: [],
      },
      createdAt: new Date('2099-01-01T00:00:00.000Z'),
    });
    await t.owner.db.execute(
      sql`update plan_revues set created_at = '2099-01-01 00:00:00.123789+00' where plan_id = ${p.id}`,
    );
    await t.owner.db.execute(sql`delete from plan_historique where plan_id = ${p.id}`);
    await t.owner.db.insert(planHistorique).values({
      instanceId: mandat.id,
      planId: p.id,
      resume: 'Changement antérieur',
      createdAt: new Date('2099-01-01T00:00:00.000Z'),
    });
    await t.owner.db.execute(
      sql`update plan_historique set created_at = '2099-01-01 00:00:00.123456+00' where plan_id = ${p.id}`,
    );
    const suivante = await preparerRevue(db(), mandat, p.id, {});
    expect(suivante.preparation.changements).not.toContain('Changement antérieur');
  });

  it('un jalon d’un autre plan est refusé', async () => {
    const a = await plan();
    const b = await plan();
    await expect(preparerRevue(db(), mandat, a.id, { jalonId: b.jalon })).rejects.toThrow(
      'Jalon introuvable dans ce plan.',
    );
  });

  it('tenir la revue coche son jalon, l’inscrit à l’historique et fige le compte rendu', async () => {
    const p = await plan();
    const r = await preparerRevue(db(), mandat, p.id, { jalonId: p.jalon });
    await modifierRevue(db(), mandat, p.id, r.id, { compteRendu: 'On décale la grille.' });
    const tenue = await modifierRevue(db(), mandat, p.id, r.id, { statut: 'tenue' });
    expect(tenue.statut).toBe('tenue');
    expect(tenue.tenueLe).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    const [jalon] = await t.owner.db.select().from(planJalons).where(eq(planJalons.id, p.jalon));
    expect(jalon?.atteintLe).toBe(tenue.tenueLe);
    await expect(
      modifierRevue(db(), mandat, p.id, r.id, { compteRendu: 'Trop tard' }),
    ).rejects.toThrow('Cette revue est tenue : son compte rendu ne change plus.');
    const { listerHistorique } = await import('./historique.js');
    const [dernier] = await listerHistorique(db(), mandat, p.id);
    expect(dernier?.resume).toBe('Revue du 01/04/2020 tenue');
  });

  it('une revue tenue ne se supprime pas ; une revue préparée, si', async () => {
    const p = await plan();
    const a = await preparerRevue(db(), mandat, p.id, {});
    const b = await preparerRevue(db(), mandat, p.id, {});
    await modifierRevue(db(), mandat, p.id, a.id, { statut: 'tenue' });
    await expect(supprimerRevue(db(), mandat, p.id, a.id)).rejects.toThrow(
      'Une revue tenue ne se supprime pas.',
    );
    await supprimerRevue(db(), mandat, p.id, b.id);
    expect((await listerRevues(db(), mandat, p.id)).map((x) => x.id)).toEqual([a.id]);
  });

  it('les décisions partent dans la conversation de modification, avec le compte rendu', async () => {
    const p = await plan();
    const r = await preparerRevue(db(), mandat, p.id, { jalonId: p.jalon });
    await expect(demanderDecisions(db(), mandat, p.id, r.id)).rejects.toThrow(
      'Écrivez d’abord le compte rendu de la revue.',
    );
    await modifierRevue(db(), mandat, p.id, r.id, { compteRendu: 'Décaler la grille de un mois.' });
    await demanderDecisions(db(), mandat, p.id, r.id);
    const { plan: ligne } = await getPlanComplet(db(), mandat, p.id);
    const dernier = ligne.conversation?.messages.at(-1);
    expect(dernier?.de).toBe('marc');
    expect(dernier?.texte).toContain('Compte rendu de la revue du 01/04/2020');
    expect(dernier?.texte).toContain('Décaler la grille de un mois.');
    expect(ligne.conversation?.enCours).not.toBeNull();
    // Claude répond encore : une seconde demande attend.
    await expect(demanderDecisions(db(), mandat, p.id, r.id)).rejects.toBeInstanceOf(PlanInvalide);
  });

  it('une revue n’est lisible que dans son espace et son plan', async () => {
    const p = await plan();
    const q = await plan();
    const r = await preparerRevue(db(), mandat, p.id, {});
    await expect(listerRevues(db(), autre, p.id)).rejects.toBeInstanceOf(PlanIntrouvable);
    await expect(
      modifierRevue(db(), mandat, q.id, r.id, { compteRendu: 'x' }),
    ).rejects.toBeInstanceOf(RevueIntrouvable);
    // Garde-fou du test : le plan existe bien dans la table.
    expect(
      await t.owner.db
        .select({ id: plansAction.id })
        .from(plansAction)
        .where(eq(plansAction.id, p.id)),
    ).toHaveLength(1);
  });
});
