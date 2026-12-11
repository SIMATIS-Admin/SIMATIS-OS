import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import type { Instance } from '../instances/schema.js';
import { createInstance, setModule } from '../instances/service.js';
import {
  debutDuMois,
  importerAtelier,
  propositionDepuisAtelier,
  propositionPlanSchema,
  remplirPlan,
  type PropositionPlan,
} from './brouillon.js';
import { ajouterElement } from './elements.js';
import { createPlan, getPlanComplet, PlanInvalide, updatePlan } from './service.js';

describe("Plan d'action : mois du plan", () => {
  it('compte à partir du démarrage, sans déborder sur le mois suivant', () => {
    expect(debutDuMois('2027-01-04', 1)).toBe('2027-01-04');
    expect(debutDuMois('2027-01-04', 2)).toBe('2027-02-04');
    expect(debutDuMois('2027-01-31', 2)).toBe('2027-02-28');
    expect(debutDuMois('2027-11-15', 4)).toBe('2028-02-15');
  });
});

describe("Plan d'action : premier jet", () => {
  let t: TestApp;
  let mandat: Instance;
  const db = () => t.app.db;

  beforeAll(async () => {
    t = await setupTestApp();
    await createInstance(t.owner.db, { slug: 'bj-m', nom: 'M', type: 'mandat' });
    mandat = await setModule(t.owner.db, 'bj-m', 'plan-action', true);
  });
  afterAll(async () => {
    await t.drop();
  });

  const planVide = (demarrage?: string) =>
    createPlan(db(), mandat, {
      titre: 'Plan fictif',
      nature: 'formel',
      ...(demarrage ? { demarrage } : {}),
    });

  const proposition: PropositionPlan = {
    acteurs: [
      { nom: 'Consultant', camp: 'simatis' },
      { nom: 'Dirigeant', camp: 'client', domaine: 'Direction' },
    ],
    chantiers: [
      {
        titre: 'Premier chantier',
        actions: [
          {
            titre: 'Poser le cadre',
            livrable: 'Note de cadrage',
            debutMois: 1,
            dureeMois: 2,
            responsables: [
              { acteur: 'Consultant', role: 'R' },
              { acteur: 'Dirigeant', role: 'A' },
              { acteur: 'Inconnu', role: 'C' },
            ],
            sousActions: [{ titre: 'Réunir les données', debutMois: 1, dureeMois: 1 }],
          },
          { titre: 'Point hebdomadaire', continue: true, debutMois: 1 },
        ],
      },
      { titre: 'Second chantier', actions: [{ titre: 'Mesurer', debutMois: 3, dureeMois: 1 }] },
    ],
    jalons: [{ libelle: 'Revue du cadre', mois: 2, type: 'revue', action: 'Poser le cadre' }],
  };

  it('le schéma refuse un premier jet démesuré ou mal formé', () => {
    expect(propositionPlanSchema.safeParse(proposition).success).toBe(true);
    expect(propositionPlanSchema.safeParse({ chantiers: [] }).success).toBe(false);
    expect(
      propositionPlanSchema.safeParse({
        ...proposition,
        chantiers: [{ titre: 'X', actions: [{ titre: 'A', debutMois: 0 }] }],
      }).success,
    ).toBe(false);
    expect(
      propositionPlanSchema.safeParse({
        ...proposition,
        chantiers: Array.from({ length: 13 }, () => ({ titre: 'X', actions: [] })),
      }).success,
    ).toBe(false);
  });

  it('remplit le plan : acteurs, chantiers numérotés, références, relais, jalons, dates par mois', async () => {
    const p = await planVide('2027-01-04');
    await remplirPlan(db(), mandat, p.id, proposition);
    const c = await getPlanComplet(db(), mandat, p.id);
    expect(c.acteurs.map((a) => [a.libelle, a.camp, a.domaine])).toEqual([
      ['Consultant', 'simatis', null],
      ['Dirigeant', 'client', 'Direction'],
    ]);
    expect(c.chantiers.map((x) => [x.numero, x.titre])).toEqual([
      [1, 'Premier chantier'],
      [2, 'Second chantier'],
    ]);
    const parRef = Object.fromEntries(c.actions.map((a) => [a.ref, a]));
    expect(Object.keys(parRef).sort()).toEqual(['1.1', '1.1.1', '1.2', '2.1']);
    expect(parRef['1.1']).toMatchObject({
      titre: 'Poser le cadre',
      livrable: 'Note de cadrage',
      debut: '2027-01-04',
      fin: '2027-03-03',
      statut: 'a_venir',
    });
    expect(parRef['1.1.1']).toMatchObject({
      parentId: parRef['1.1']!.id,
      debut: '2027-01-04',
      fin: '2027-02-03',
    });
    expect(parRef['1.2']).toMatchObject({ continue: true, debut: '2027-01-04' });
    expect(parRef['2.1']).toMatchObject({ debut: '2027-03-04', fin: '2027-04-03' });
    expect(c.responsabilites.map((r) => r.role).sort()).toEqual(['A', 'R']);
    expect(c.jalons).toHaveLength(1);
    expect(c.jalons[0]).toMatchObject({
      libelle: 'Revue du cadre',
      type: 'revue',
      date: '2027-02-04',
      actionId: parRef['1.1']!.id,
    });
  });

  it('sans démarrage, pose le premier du mois suivant, non confirmé', async () => {
    const p = await planVide();
    await remplirPlan(db(), mandat, p.id, proposition, new Date('2026-12-11T10:00:00Z'));
    const c = await getPlanComplet(db(), mandat, p.id);
    expect(c.plan.demarrage).toBe('2027-01-01');
    expect(c.plan.demarrageConfirme).toBe(false);
  });

  it('ne remplit que le plan vide et non figé', async () => {
    const p = await planVide('2027-01-04');
    await ajouterElement(db(), mandat, p.id, 'chantiers', { titre: 'Déjà là' });
    await expect(remplirPlan(db(), mandat, p.id, proposition)).rejects.toThrow(
      'Le plan contient déjà du travail',
    );
    const inconnu = '00000000-0000-4000-8000-000000000000';
    await expect(remplirPlan(db(), mandat, inconnu, proposition)).rejects.toBeInstanceOf(Error);
  });

  it('une proposition qui échoue en route ne laisse rien dans le plan', async () => {
    const p = await planVide('2027-01-04');
    const cassee = {
      ...proposition,
      jalons: [{ libelle: 'Trop long'.repeat(100), mois: 2 }],
    } as unknown as PropositionPlan;
    await expect(remplirPlan(db(), mandat, p.id, cassee)).rejects.toBeInstanceOf(Error);
    const c = await getPlanComplet(db(), mandat, p.id);
    expect(c.chantiers).toEqual([]);
    expect(c.acteurs).toEqual([]);
  });

  describe("reprise de l'export de l'atelier", () => {
    const atelier = {
      schema: 'simatis-os/plan-action-brouillon',
      entreprise: 'Entreprise Fictive',
      statut: 'brouillon',
      seance: '2026-12-01',
      taches: [
        {
          titre: 'Écrire la grille',
          echeance: '2027-03-31',
          priorite: 'P1',
          bloc: 'Méthode',
          responsable: 'Consultant',
          indicateur: 'Grille validée',
        },
        {
          titre: 'Former l’équipe',
          echeance: '2027-06-30',
          priorite: 'P2',
          bloc: 'Méthode',
          responsable: 'Dirigeant',
          indicateur: '',
        },
        {
          titre: 'Relancer les devis',
          echeance: '2027-03-31',
          priorite: 'P1',
          bloc: 'Ventes',
          responsable: 'Responsable des ventes',
          indicateur: 'Taux de relance',
        },
      ],
    };

    it('un chantier par bloc, une action par tâche, un acteur par responsable', () => {
      const prop = propositionDepuisAtelier(atelier);
      expect(prop.chantiers.map((c) => [c.titre, c.actions.length])).toEqual([
        ['Méthode', 2],
        ['Ventes', 1],
      ]);
      expect(prop.acteurs!.map((a) => [a.nom, a.camp])).toEqual([
        ['Consultant', 'simatis'],
        ['Dirigeant', 'client'],
        ['Responsable des ventes', 'simatis'],
      ]);
      expect(prop.chantiers[0]!.actions[0]).toMatchObject({
        titre: 'Écrire la grille',
        fin: '2027-03-31',
        livrable: 'Indicateur : Grille validée',
        responsables: [{ acteur: 'Consultant', role: 'R' }],
      });
      expect(prop.chantiers[0]!.actions[1]!.livrable).toBeUndefined();
    });

    it('refuse un fichier qui n’est pas un export de l’atelier', () => {
      expect(() => propositionDepuisAtelier({ schema: 'autre' })).toThrow(PlanInvalide);
      expect(() => propositionDepuisAtelier('texte')).toThrow(PlanInvalide);
      expect(() => propositionDepuisAtelier({ schema: atelier.schema, taches: [] })).toThrow(
        'Aucune tâche',
      );
    });

    it('importe dans le plan vide, avec les échéances de l’atelier comme fins', async () => {
      const p = await planVide('2027-01-04');
      await importerAtelier(db(), mandat, p.id, atelier);
      const c = await getPlanComplet(db(), mandat, p.id);
      expect(c.chantiers.map((x) => x.titre)).toEqual(['Méthode', 'Ventes']);
      const a = c.actions.find((x) => x.titre === 'Écrire la grille')!;
      expect(a).toMatchObject({ ref: '1.1', debut: null, fin: '2027-03-31' });
      expect(c.responsabilites).toHaveLength(3);
    });

    it('un plan commercial envoyé ne reçoit rien', async () => {
      await createInstance(t.owner.db, { slug: 'bj-s', nom: 'S', type: 'propre' });
      const simatis = await setModule(t.owner.db, 'bj-s', 'plan-action', true);
      expect(simatis.type).toBe('propre');
      // Figé : brouillon, validé, envoyé sans contenu.
      const { entreprises } = await import('../crm/schema.js');
      const [e] = await t.owner.db
        .insert(entreprises)
        .values({ instanceId: simatis.id, nom: 'Entreprise Fictive' })
        .returning({ id: entreprises.id });
      const p = await createPlan(db(), simatis, {
        titre: 'Commercial',
        nature: 'commercial',
        entrepriseId: e!.id,
      });
      await updatePlan(db(), simatis, p.id, { statut: 'valide' });
      await updatePlan(db(), simatis, p.id, { statut: 'envoye' });
      await expect(importerAtelier(db(), simatis, p.id, atelier)).rejects.toThrow(
        'ce qui a été vendu ne change plus',
      );
    });
  });
});
