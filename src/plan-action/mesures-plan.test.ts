import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { activites, opportunites, rendezVous } from '../crm/schema.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { createInstance, setModule } from '../instances/service.js';
import { ajouterElement } from './elements.js';
import { CATALOGUE, mesurerPlan } from './mesures-plan.js';
import { MESURES_INDICATEUR } from './schema.js';
import { createPlan } from './service.js';

const at = (iso: string) => new Date(iso);

describe('Plan d’action : mesures du catalogue', () => {
  let t: TestApp;
  let mandat: Instance;
  let autre: Instance;
  let planId: string;
  const db = () => t.app.db;
  const mesurer = (
    inst: Instance,
    mesure: Exclude<(typeof MESURES_INDICATEUR)[number], 'manuelle'>,
    debut: string,
    fin: string,
  ) => withInstance(db(), inst.id, (tx) => mesurerPlan(tx, inst.id, planId, mesure, debut, fin));

  beforeAll(async () => {
    t = await setupTestApp();
    await createInstance(t.owner.db, { slug: 'mp-m', nom: 'M', type: 'mandat' });
    mandat = await setModule(t.owner.db, 'mp-m', 'plan-action', true);
    await createInstance(t.owner.db, { slug: 'mp-n', nom: 'N', type: 'mandat' });
    autre = await setModule(t.owner.db, 'mp-n', 'plan-action', true);
    planId = (await createPlan(db(), mandat, { titre: 'Plan fictif', nature: 'formel' })).id;
    const chantier = (await ajouterElement(db(), mandat, planId, 'chantiers', { titre: 'Ch' })).id;
    await ajouterElement(db(), mandat, planId, 'actions', {
      chantierId: chantier,
      titre: 'A',
      statut: 'faite',
    });
    await ajouterElement(db(), mandat, planId, 'actions', { chantierId: chantier, titre: 'B' });

    await t.owner.db.insert(rendezVous).values([
      { instanceId: mandat.id, eventId: 'e1', debut: at('2027-01-15T10:00:00Z') },
      // 23 h 30 à Paris le 31 janvier : encore janvier.
      { instanceId: mandat.id, eventId: 'e2', debut: at('2027-01-31T22:30:00Z') },
      // 00 h 30 à Paris le 1er février : février.
      { instanceId: mandat.id, eventId: 'e3', debut: at('2027-01-31T23:30:00Z') },
      { instanceId: mandat.id, eventId: 'e4', debut: at('2027-01-20T10:00:00Z'), statut: 'ignore' },
      { instanceId: autre.id, eventId: 'e5', debut: at('2027-01-16T10:00:00Z') },
    ]);
    await t.owner.db.insert(opportunites).values([
      {
        instanceId: mandat.id,
        titre: 'O1',
        etape: 'detection',
        createdAt: at('2027-01-10T10:00:00Z'),
        modeFacturation: 'spot',
        montant: 1000,
        qualification: { besoin: 3, decideur: 3, budget: 2, timing: 2, engagement: 2 },
      },
      {
        instanceId: mandat.id,
        titre: 'O2',
        etape: 'detection',
        createdAt: at('2027-02-10T10:00:00Z'),
        modeFacturation: 'recurrent',
        montant: 100,
        dureeEngagementMois: 12,
        qualification: { besoin: 1, decideur: 1, budget: 1, timing: 1, engagement: 1 },
      },
      {
        instanceId: mandat.id,
        titre: 'O3',
        etape: 'detection',
        createdAt: at('2027-01-12T10:00:00Z'),
        clos: 'gagne',
        modeFacturation: 'recurrent',
        debutEngagement: '2027-01-20',
      },
      {
        instanceId: mandat.id,
        titre: 'O4',
        etape: 'detection',
        createdAt: at('2026-10-01T10:00:00Z'),
        clos: 'gagne',
        updatedAt: at('2027-02-05T10:00:00Z'),
      },
      {
        instanceId: mandat.id,
        titre: 'O5',
        etape: 'detection',
        createdAt: at('2027-01-13T10:00:00Z'),
        clos: 'perdu',
      },
      {
        instanceId: autre.id,
        titre: 'Autre',
        etape: 'detection',
        createdAt: at('2027-01-14T10:00:00Z'),
      },
    ]);
    await t.owner.db.insert(activites).values([
      { instanceId: mandat.id, type: 'appel', at: at('2027-01-05T10:00:00Z') },
      { instanceId: mandat.id, type: 'email', at: at('2027-02-05T10:00:00Z') },
      { instanceId: autre.id, type: 'appel', at: at('2027-01-06T10:00:00Z') },
    ]);
  });
  afterAll(async () => {
    await t.drop();
  });

  it('le catalogue décrit chaque mesure sauf la saisie manuelle', () => {
    expect(Object.keys(CATALOGUE).sort()).toEqual(
      MESURES_INDICATEUR.filter((m) => m !== 'manuelle').sort(),
    );
  });

  it('rendez-vous : jours de Paris, sans les rendez-vous ignorés ni ceux d’un autre espace', async () => {
    expect(await mesurer(mandat, 'rdv', '2027-01-01', '2027-02-01')).toBe(2);
    expect(await mesurer(mandat, 'rdv', '2027-02-01', '2027-03-01')).toBe(1);
  });

  it('opportunités créées dans la période', async () => {
    expect(await mesurer(mandat, 'opportunites_creees', '2027-01-01', '2027-02-01')).toBe(3);
    expect(await mesurer(mandat, 'opportunites_creees', '2027-02-01', '2027-03-01')).toBe(1);
  });

  it('commandes signées : début d’engagement, à défaut dernière mise à jour', async () => {
    expect(await mesurer(mandat, 'commandes_signees', '2027-01-01', '2027-02-01')).toBe(1);
    expect(await mesurer(mandat, 'commandes_signees', '2027-02-01', '2027-03-01')).toBe(1);
  });

  it('activités de la période', async () => {
    expect(await mesurer(mandat, 'activites', '2027-01-01', '2027-02-01')).toBe(1);
    expect(await mesurer(mandat, 'activites', '2027-02-01', '2027-03-01')).toBe(1);
  });

  it('opportunités chaudes et pipeline ouvert : état du moment, affaires closes exclues', async () => {
    expect(await mesurer(mandat, 'opportunites_chaudes', '2027-01-01', '2027-02-01')).toBe(1);
    // 1 000 € ponctuels + 100 €/mois sur 12 mois d’engagement.
    expect(await mesurer(mandat, 'pipeline', '2027-01-01', '2027-02-01')).toBe(2200);
  });

  it('avancement du plan : part des actions faites', async () => {
    expect(await mesurer(mandat, 'avancement_plan', '2027-01-01', '2027-02-01')).toBe(50);
  });

  it('un espace sans aucune donnée donne zéro, jamais d’erreur', async () => {
    const vide = await createInstance(t.owner.db, { slug: 'mp-v', nom: 'V', type: 'mandat' });
    for (const m of MESURES_INDICATEUR.filter((x) => x !== 'manuelle' && x !== 'avancement_plan'))
      expect(
        await withInstance(db(), vide.id, (tx) =>
          mesurerPlan(tx, vide.id, planId, m, '2027-01-01', '2027-02-01'),
        ),
      ).toBe(0);
  });
});
