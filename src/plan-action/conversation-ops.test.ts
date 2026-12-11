import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import type { Instance } from '../instances/schema.js';
import { createInstance, setModule } from '../instances/service.js';
import { remplirPlan, type PropositionPlan } from './brouillon.js';
import {
  appliquerOperations,
  decalerDate,
  decrire,
  operationSchema,
  rendrePlanTexte,
  type Operation,
} from './conversation-ops.js';
import { createPlan, getPlanComplet, PlanInvalide, updatePlan } from './service.js';

describe('Plan d’action : décaler une date', () => {
  it('ajoute des mois sans déborder, puis des jours', () => {
    expect(decalerDate('2027-01-04', 1, 0)).toBe('2027-02-04');
    expect(decalerDate('2027-01-31', 1, 0)).toBe('2027-02-28');
    expect(decalerDate('2027-03-04', -2, 0)).toBe('2027-01-04');
    expect(decalerDate('2027-01-04', 0, 10)).toBe('2027-01-14');
    expect(decalerDate('2027-01-04', 1, -3)).toBe('2027-02-01');
  });
});

describe('Plan d’action : opérations de modification', () => {
  it('le schéma n’accepte que le jeu fermé, bien formé', () => {
    const ok = (o: unknown) => operationSchema.safeParse(o).success;
    expect(ok({ op: 'decaler', chantier: 2, mois: 1 })).toBe(true);
    expect(ok({ op: 'decaler', action: '1.1', jours: -7 })).toBe(true);
    expect(ok({ op: 'decaler', mois: 1 })).toBe(false);
    expect(ok({ op: 'decaler', chantier: 1, action: '1.1', mois: 1 })).toBe(false);
    expect(ok({ op: 'decaler', chantier: 1 })).toBe(false);
    expect(ok({ op: 'decaler', chantier: 1, mois: 0, jours: 0 })).toBe(false);
    expect(ok({ op: 'ajouter_action', chantier: 1, titre: 'A' })).toBe(true);
    expect(ok({ op: 'ajouter_action', titre: 'A' })).toBe(false);
    expect(ok({ op: 'ajouter_action', chantier: 1, parent: '1.1', titre: 'A' })).toBe(false);
    expect(ok({ op: 'modifier_action', ref: '1.1' })).toBe(false);
    expect(ok({ op: 'modifier_action', ref: 'x', titre: 'A' })).toBe(false);
    expect(ok({ op: 'supprimer_tout' })).toBe(false);
    expect(ok({ op: 'assigner', action: '1.1', acteur: 'Consultant', role: 'R' })).toBe(true);
    expect(ok({ op: 'assigner', action: '1.1', acteur: 'Consultant', role: 'Z' })).toBe(false);
  });
});

describe('Plan d’action : appliquer des modifications', () => {
  let t: TestApp;
  let mandat: Instance;
  const db = () => t.app.db;

  const sujet: PropositionPlan = {
    acteurs: [
      { nom: 'Consultant', camp: 'simatis' },
      { nom: 'Dirigeant', camp: 'client' },
    ],
    chantiers: [
      {
        titre: 'Rituel',
        actions: [
          {
            titre: 'Grille',
            debutMois: 1,
            dureeMois: 2,
            sousActions: [{ titre: 'Critères', debutMois: 1 }],
          },
          { titre: 'Point', debutMois: 1, continue: true },
        ],
      },
      {
        titre: 'Mesure',
        actions: [
          { titre: 'Bilan', debutMois: 6 },
          { titre: 'Déjà fait', debutMois: 2 },
        ],
      },
    ],
    jalons: [{ libelle: 'Revue de la grille', mois: 3, type: 'revue', action: 'Grille' }],
  };

  beforeAll(async () => {
    t = await setupTestApp();
    await createInstance(t.owner.db, { slug: 'co-m', nom: 'M', type: 'mandat' });
    mandat = await setModule(t.owner.db, 'co-m', 'plan-action', true);
  });
  afterAll(async () => {
    await t.drop();
  });

  const plan = async () => {
    const p = await createPlan(db(), mandat, {
      titre: 'Plan fictif',
      nature: 'formel',
      demarrage: '2027-01-04',
    });
    await remplirPlan(db(), mandat, p.id, sujet);
    const c = await getPlanComplet(db(), mandat, p.id);
    const fait = c.actions.find((a) => a.titre === 'Déjà fait')!;
    const { modifierElement } = await import('./elements.js');
    await modifierElement(db(), mandat, p.id, 'actions', fait.id, { statut: 'faite' });
    return p.id;
  };
  const etat = async (id: string) => {
    const c = await getPlanComplet(db(), mandat, id);
    return { c, par: Object.fromEntries(c.actions.map((a) => [a.ref, a])) };
  };
  const appliquer = (id: string, ops: Operation[]) =>
    appliquerOperations(
      db(),
      mandat,
      id,
      ops.map((o) => operationSchema.parse(o)),
    );

  it('décale une action avec ses sous-actions et ses jalons', async () => {
    const id = await plan();
    await appliquer(id, [{ op: 'decaler', action: '1.1', mois: 1 }] as Operation[]);
    const { c, par } = await etat(id);
    expect(par['1.1']).toMatchObject({ debut: '2027-02-04', fin: '2027-04-03' });
    expect(par['1.1.1']).toMatchObject({ debut: '2027-02-04', fin: '2027-03-03' });
    expect(par['1.2']).toMatchObject({ debut: '2027-01-04' });
    expect(c.jalons[0]!.date).toBe('2027-04-04');
  });

  it('décale un chantier, mais pas ce qui est déjà fait', async () => {
    const id = await plan();
    await appliquer(id, [{ op: 'decaler', chantier: 2, mois: 1 }] as Operation[]);
    const { par } = await etat(id);
    expect(par['2.1']).toMatchObject({ debut: '2027-07-04', fin: '2027-08-03' });
    expect(par['2.2']).toMatchObject({ debut: '2027-02-04', fin: '2027-03-03' });
  });

  it('refuse un décalage qui ne bouge rien, ou une cible inconnue', async () => {
    const id = await plan();
    await expect(
      appliquer(id, [{ op: 'decaler', action: '2.2', mois: 1 }] as Operation[]),
    ).rejects.toThrow(/Rien à décaler/);
    await expect(
      appliquer(id, [{ op: 'decaler', action: '9.9', mois: 1 }] as Operation[]),
    ).rejects.toThrow(/Action 9\.9 introuvable/);
    await expect(
      appliquer(id, [{ op: 'decaler', chantier: 7, mois: 1 }] as Operation[]),
    ).rejects.toThrow(/Chantier 7 introuvable/);
  });

  it('ajoute un chantier puis une action dedans, avec responsable et jalon', async () => {
    const id = await plan();
    await appliquer(id, [
      { op: 'ajouter_chantier', titre: 'Suivi' },
      {
        op: 'ajouter_action',
        chantier: 3,
        titre: 'Revue trimestrielle',
        debut: '2027-04-01',
        fin: '2027-04-02',
        livrable: 'Compte rendu',
      },
      { op: 'assigner', action: '3.1', acteur: 'Consultant', role: 'R' },
      {
        op: 'ajouter_jalon',
        libelle: 'Revue T2',
        date: '2027-04-02',
        type: 'revue',
        action: '3.1',
      },
      {
        op: 'ajouter_action',
        parent: '3.1',
        titre: 'Préparer',
        debut: '2027-04-01',
        fin: '2027-04-01',
      },
    ] as unknown as Operation[]);
    const { c, par } = await etat(id);
    expect(c.chantiers.map((x) => x.titre)).toEqual(['Rituel', 'Mesure', 'Suivi']);
    expect(par['3.1']).toMatchObject({
      titre: 'Revue trimestrielle',
      livrable: 'Compte rendu',
      debut: '2027-04-01',
    });
    expect(par['3.1.1']).toMatchObject({ titre: 'Préparer', parentId: par['3.1']!.id });
    expect(
      c.responsabilites.filter((r) => r.actionId === par['3.1']!.id).map((r) => r.role),
    ).toEqual(['R']);
    expect(c.jalons.find((j) => j.libelle === 'Revue T2')).toMatchObject({
      date: '2027-04-02',
      type: 'revue',
      actionId: par['3.1']!.id,
    });
  });

  it('modifie une action, en supprime une, refuse de supprimer un parent', async () => {
    const id = await plan();
    await appliquer(id, [
      {
        op: 'modifier_action',
        ref: '1.2',
        titre: 'Point hebdomadaire',
        fin: '2027-12-31',
        continue: false,
      },
      { op: 'supprimer_action', ref: '2.1' },
    ] as Operation[]);
    const { par } = await etat(id);
    expect(par['1.2']).toMatchObject({
      titre: 'Point hebdomadaire',
      fin: '2027-12-31',
      continue: false,
    });
    expect(par['2.1']).toBeUndefined();
    await expect(
      appliquer(id, [{ op: 'supprimer_action', ref: '1.1' }] as Operation[]),
    ).rejects.toThrow(/sous-actions/);
  });

  it('supprime un jalon par son libellé ; un libellé inconnu est refusé', async () => {
    const id = await plan();
    await appliquer(id, [{ op: 'supprimer_jalon', libelle: 'revue de la grille' }] as Operation[]);
    expect((await etat(id)).c.jalons).toEqual([]);
    await expect(
      appliquer(id, [{ op: 'supprimer_jalon', libelle: 'Inconnu' }] as Operation[]),
    ).rejects.toThrow(/Jalon « Inconnu » introuvable/);
  });

  it('assigner refuse un acteur inconnu', async () => {
    const id = await plan();
    await expect(
      appliquer(id, [
        { op: 'assigner', action: '1.1', acteur: 'Fantôme', role: 'R' },
      ] as Operation[]),
    ).rejects.toThrow(/Acteur « Fantôme » introuvable/);
  });

  it('tout ou rien : la première opération qui échoue annule les précédentes', async () => {
    const id = await plan();
    await expect(
      appliquer(id, [
        { op: 'ajouter_chantier', titre: 'Ne doit pas rester' },
        { op: 'supprimer_action', ref: '9.9' },
      ] as Operation[]),
    ).rejects.toThrow(PlanInvalide);
    expect((await etat(id)).c.chantiers.map((x) => x.titre)).toEqual(['Rituel', 'Mesure']);
  });

  it('un plan commercial envoyé ne change plus', async () => {
    await createInstance(t.owner.db, { slug: 'co-s', nom: 'S', type: 'propre' });
    const simatis = await setModule(t.owner.db, 'co-s', 'plan-action', true);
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
    await remplirPlan(db(), simatis, p.id, sujet);
    await updatePlan(db(), simatis, p.id, { statut: 'valide' });
    await updatePlan(db(), simatis, p.id, { statut: 'envoye' });
    await expect(
      appliquerOperations(db(), simatis, p.id, [
        operationSchema.parse({ op: 'ajouter_chantier', titre: 'X' }),
      ]),
    ).rejects.toThrow('ce qui a été vendu ne change plus');
  });

  describe('lisible', () => {
    it('décrit chaque changement avec les titres du plan', async () => {
      const id = await plan();
      const { c } = await etat(id);
      const d = (o: unknown) => decrire(operationSchema.parse(o), c);
      expect(d({ op: 'decaler', chantier: 2, mois: 1 })).toBe(
        'Décaler le chantier 2 « Mesure » de 1 mois plus tard',
      );
      expect(d({ op: 'decaler', action: '1.1', mois: -2, jours: -3 })).toBe(
        'Décaler l’action 1.1 « Grille » de 2 mois et 3 jours plus tôt',
      );
      expect(d({ op: 'ajouter_chantier', titre: 'Suivi' })).toBe('Ajouter le chantier « Suivi »');
      expect(d({ op: 'supprimer_action', ref: '2.1' })).toBe('Supprimer l’action 2.1 « Bilan »');
      expect(d({ op: 'assigner', action: '1.1', acteur: 'Consultant', role: 'R' })).toBe(
        'Confier l’action 1.1 « Grille » à Consultant (R)',
      );
    });

    it('rend le plan en texte pour Claude : références, dates, responsables, jalons', async () => {
      const id = await plan();
      await appliquer(id, [
        { op: 'assigner', action: '1.1', acteur: 'Consultant', role: 'R' },
      ] as Operation[]);
      const texte = rendrePlanTexte((await etat(id)).c);
      expect(texte).toContain('Plan « Plan fictif »');
      expect(texte).toContain('Démarrage : 2027-01-04');
      expect(texte).toContain('Acteurs : Consultant (simatis), Dirigeant (client)');
      expect(texte).toContain('Chantier 1 — Rituel');
      expect(texte).toMatch(
        /1\.1 \| Grille \| 2027-01-04 → 2027-03-03 \| a_venir \| R : Consultant/,
      );
      expect(texte).toMatch(/ {2}1\.1\.1 \| Critères/);
      expect(texte).toContain('2.2 | Déjà fait');
      expect(texte).toContain('faite');
      expect(texte).toContain('Jalons :');
      expect(texte).toContain('2027-03-04 — Revue de la grille (revue) [action 1.1]');
    });
  });
});
