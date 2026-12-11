import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { activites, entreprises, rendezVous } from '../crm/schema.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { createInstance, setModule } from '../instances/service.js';
import {
  creerIndicateur,
  IndicateurIntrouvable,
  listerIndicateurs,
  modifierIndicateur,
  releverPlan,
  releverTous,
  saisirReleve,
  supprimerIndicateur,
  supprimerReleve,
} from './indicateurs.js';
import { preparerRevue } from './revues.js';
import { planHistorique, planReleves } from './schema.js';
import {
  createPlan,
  PlanIndisponible,
  PlanIntrouvable,
  PlanInvalide,
  updatePlan,
} from './service.js';

const at = (iso: string) => new Date(iso);
const MARS = at('2027-03-10T12:00:00Z');

describe("Plan d'action : indicateurs", () => {
  let t: TestApp;
  let mandat: Instance;
  let autre: Instance;
  let sans: Instance;
  let propre: Instance;
  const db = () => t.app.db;

  beforeAll(async () => {
    t = await setupTestApp();
    await createInstance(t.owner.db, { slug: 'in-m', nom: 'M', type: 'mandat' });
    mandat = await setModule(t.owner.db, 'in-m', 'plan-action', true);
    await createInstance(t.owner.db, { slug: 'in-n', nom: 'N', type: 'mandat' });
    autre = await setModule(t.owner.db, 'in-n', 'plan-action', true);
    await createInstance(t.owner.db, { slug: 'in-s', nom: 'S', type: 'propre' });
    propre = await setModule(t.owner.db, 'in-s', 'plan-action', true);
    sans = await createInstance(t.owner.db, { slug: 'in-x', nom: 'X', type: 'mandat' });
    await t.owner.db.insert(rendezVous).values([
      { instanceId: mandat.id, eventId: 'r1', debut: at('2027-01-15T10:00:00Z') },
      { instanceId: mandat.id, eventId: 'r2', debut: at('2027-01-20T10:00:00Z') },
      { instanceId: mandat.id, eventId: 'r3', debut: at('2027-02-03T10:00:00Z') },
    ]);
    await t.owner.db
      .insert(activites)
      .values([{ instanceId: mandat.id, type: 'appel', at: at('2027-03-02T10:00:00Z') }]);
  });
  afterAll(async () => {
    await t.drop();
  });

  const plan = async (
    statut: 'brouillon' | 'valide' | 'actif' | 'clos' = 'valide',
    inst = mandat,
  ) => {
    const p = await createPlan(db(), inst, { titre: 'Plan fictif', nature: 'formel' });
    const chemin = {
      brouillon: [],
      valide: ['valide'],
      actif: ['valide', 'actif'],
      clos: ['valide', 'actif', 'clos'],
    } as const;
    for (const etape of chemin[statut]) await updatePlan(db(), inst, p.id, { statut: etape });
    return p.id;
  };
  const releves = async (planId: string, inst = mandat) =>
    (await listerIndicateurs(db(), inst, planId, MARS)).map((i) => ({
      libelle: i.libelle,
      releves: i.releves.map((r) => [r.periode, r.valeur, r.origine]),
    }));

  it('crée un indicateur du catalogue avec son unité et son premier relevé', async () => {
    const planId = await plan();
    const ind = await creerIndicateur(
      db(),
      mandat,
      planId,
      {
        libelle: '  Rendez-vous  ',
        mesure: 'rdv',
        frequence: 'mois',
        debut: '2027-01-01',
        cible: 8,
      },
      MARS,
    );
    expect(ind).toMatchObject({
      libelle: 'Rendez-vous',
      unite: 'nombre',
      sens: 'hausse',
      cible: 8,
    });
    // Les périodes de flux passées sont rattrapées : janvier (2), février (1), mars en cours (0).
    expect(await releves(planId)).toEqual([
      {
        libelle: 'Rendez-vous',
        releves: [
          ['2027-01-01', 2, 'auto'],
          ['2027-02-01', 1, 'auto'],
          ['2027-03-01', 0, 'auto'],
        ],
      },
    ]);
  });

  it('une mesure de stock n’a que le relevé du moment et prend l’unité du catalogue', async () => {
    const planId = await plan();
    const ind = await creerIndicateur(
      db(),
      mandat,
      planId,
      { libelle: 'Pipeline', mesure: 'pipeline', unite: 'nombre', debut: '2027-01-01' },
      MARS,
    );
    expect(ind.unite).toBe('euros');
    expect((await releves(planId))[0]!.releves).toEqual([['2027-03-01', 0, 'auto']]);
  });

  it('sur un brouillon, l’indicateur se définit mais ne se relève pas encore', async () => {
    const planId = await plan('brouillon');
    await creerIndicateur(
      db(),
      mandat,
      planId,
      { libelle: 'RDV', mesure: 'rdv', debut: '2027-01-01' },
      MARS,
    );
    expect((await releves(planId))[0]!.releves).toEqual([]);
    await updatePlan(db(), mandat, planId, { statut: 'valide' });
    await releverPlan(db(), mandat, planId, MARS);
    expect((await releves(planId))[0]!.releves).toHaveLength(3);
  });

  it('un plan clos n’est plus relevé', async () => {
    const planId = await plan('actif');
    await creerIndicateur(
      db(),
      mandat,
      planId,
      { libelle: 'RDV', mesure: 'rdv', debut: '2027-03-01' },
      MARS,
    );
    await updatePlan(db(), mandat, planId, { statut: 'clos' });
    const avant = await releves(planId);
    await releverPlan(db(), mandat, planId, at('2027-05-10T12:00:00Z'));
    expect(await releves(planId)).toEqual(avant);
  });

  it('refuse un plan commercial, une mesure inconnue, un libellé vide et plus de vingt indicateurs', async () => {
    const [entreprise] = await t.owner.db
      .insert(entreprises)
      .values({ instanceId: propre.id, nom: 'Entreprise Fictive' })
      .returning({ id: entreprises.id });
    const commercial = (
      await createPlan(db(), propre, {
        titre: 'Commercial',
        nature: 'commercial',
        entrepriseId: entreprise!.id,
      })
    ).id;
    await expect(
      creerIndicateur(db(), propre, commercial, { libelle: 'RDV', mesure: 'rdv' }, MARS),
    ).rejects.toBeInstanceOf(PlanInvalide);
    const planId = await plan();
    await expect(
      creerIndicateur(db(), mandat, planId, { libelle: 'X', mesure: 'inconnue' }, MARS),
    ).rejects.toBeInstanceOf(PlanInvalide);
    await expect(
      creerIndicateur(db(), mandat, planId, { libelle: ' ', mesure: 'rdv' }, MARS),
    ).rejects.toBeInstanceOf(PlanInvalide);
    for (let i = 0; i < 20; i++)
      await creerIndicateur(db(), mandat, planId, { libelle: `I${i}`, mesure: 'manuelle' }, MARS);
    await expect(
      creerIndicateur(db(), mandat, planId, { libelle: 'Trop', mesure: 'manuelle' }, MARS),
    ).rejects.toBeInstanceOf(PlanInvalide);
  });

  it('un relevé manuel prime sur l’automatique ; le supprimer rend la main au CRM', async () => {
    const planId = await plan();
    const ind = await creerIndicateur(
      db(),
      mandat,
      planId,
      { libelle: 'RDV', mesure: 'rdv', debut: '2027-01-01' },
      MARS,
    );
    await saisirReleve(db(), mandat, planId, ind.id, { periode: '2027-01-17', valeur: 99 });
    await releverPlan(db(), mandat, planId, MARS);
    expect((await releves(planId))[0]!.releves[0]).toEqual(['2027-01-01', 99, 'manuel']);
    await supprimerReleve(db(), mandat, planId, ind.id, '2027-01-01');
    await releverPlan(db(), mandat, planId, MARS);
    expect((await releves(planId))[0]!.releves[0]).toEqual(['2027-01-01', 2, 'auto']);
  });

  it('un relevé automatique ne se supprime pas à la main', async () => {
    const planId = await plan();
    const ind = await creerIndicateur(
      db(),
      mandat,
      planId,
      { libelle: 'RDV', mesure: 'rdv', debut: '2027-03-01' },
      MARS,
    );
    await expect(
      supprimerReleve(db(), mandat, planId, ind.id, '2027-03-01'),
    ).rejects.toBeInstanceOf(PlanInvalide);
    await expect(
      supprimerReleve(db(), mandat, planId, ind.id, '2020-01-01'),
    ).rejects.toBeInstanceOf(IndicateurIntrouvable);
  });

  it('un indicateur manuel n’a que des relevés saisis, rangés par période', async () => {
    const planId = await plan();
    const ind = await creerIndicateur(
      db(),
      mandat,
      planId,
      { libelle: 'Satisfaction', mesure: 'manuelle', unite: 'pourcent', frequence: 'semaine' },
      MARS,
    );
    await releverPlan(db(), mandat, planId, MARS);
    expect((await releves(planId))[0]!.releves).toEqual([]);
    await saisirReleve(db(), mandat, planId, ind.id, { periode: '2027-03-03', valeur: 71.5 });
    await saisirReleve(db(), mandat, planId, ind.id, { periode: '2027-03-05', valeur: 72 });
    expect((await releves(planId))[0]!.releves).toEqual([['2027-03-01', 72, 'manuel']]);
    await expect(
      saisirReleve(db(), mandat, planId, ind.id, { periode: 'demain', valeur: 1 }),
    ).rejects.toBeInstanceOf(PlanInvalide);
    await expect(
      saisirReleve(db(), mandat, planId, ind.id, { periode: '2027-03-05', valeur: Number.NaN }),
    ).rejects.toBeInstanceOf(PlanInvalide);
  });

  it('modifie le libellé, le sens et les repères, pas la mesure ni la fréquence', async () => {
    const planId = await plan();
    const ind = await creerIndicateur(
      db(),
      mandat,
      planId,
      { libelle: 'RDV', mesure: 'rdv' },
      MARS,
    );
    const m = await modifierIndicateur(db(), mandat, planId, ind.id, {
      libelle: 'Rendez-vous clients',
      sens: 'baisse',
      cible: 3,
      valeurDepart: 10,
      mesure: 'pipeline',
      frequence: 'semaine',
    });
    expect(m).toMatchObject({
      libelle: 'Rendez-vous clients',
      sens: 'baisse',
      cible: 3,
      valeurDepart: 10,
      mesure: 'rdv',
      frequence: 'mois',
    });
    await supprimerIndicateur(db(), mandat, planId, ind.id);
    expect(await listerIndicateurs(db(), mandat, planId, MARS)).toEqual([]);
    await expect(supprimerIndicateur(db(), mandat, planId, ind.id)).rejects.toBeInstanceOf(
      IndicateurIntrouvable,
    );
  });

  it('lit la tendance (dernière période terminée contre la précédente) et la progression vers la cible', async () => {
    const planId = await plan();
    const ind = await creerIndicateur(
      db(),
      mandat,
      planId,
      { libelle: 'Satisfaction', mesure: 'manuelle', cible: 100, valeurDepart: 50 },
      MARS,
    );
    const lire = async () => (await listerIndicateurs(db(), mandat, planId, MARS))[0]!;
    expect(await lire()).toMatchObject({ tendance: null, progression: null, derniere: null });
    await saisirReleve(db(), mandat, planId, ind.id, { periode: '2027-01-01', valeur: 60 });
    await saisirReleve(db(), mandat, planId, ind.id, { periode: '2027-02-01', valeur: 66 });
    await saisirReleve(db(), mandat, planId, ind.id, { periode: '2027-03-01', valeur: 80 });
    // Mars est en cours : la tendance compare février à janvier ; la progression part du dernier relevé.
    expect(await lire()).toMatchObject({
      tendance: 'hausse',
      favorable: true,
      derniere: { periode: '2027-03-01', valeur: 80 },
      progression: 60,
    });
    await modifierIndicateur(db(), mandat, planId, ind.id, { sens: 'baisse' });
    expect(await lire()).toMatchObject({ tendance: 'hausse', favorable: false });
    await saisirReleve(db(), mandat, planId, ind.id, { periode: '2027-02-01', valeur: 60.5 });
    expect(await lire()).toMatchObject({ tendance: 'stable', favorable: null });
  });

  it('trace à l’historique d’un plan validé, pas d’un brouillon', async () => {
    const planId = await plan();
    const ind = await creerIndicateur(
      db(),
      mandat,
      planId,
      { libelle: 'RDV', mesure: 'manuelle' },
      MARS,
    );
    await saisirReleve(db(), mandat, planId, ind.id, { periode: '2027-03-01', valeur: 4 });
    await modifierIndicateur(db(), mandat, planId, ind.id, { cible: 10 });
    await supprimerIndicateur(db(), mandat, planId, ind.id);
    const resumes = (
      await t.owner.db
        .select({ r: planHistorique.resume })
        .from(planHistorique)
        .where(eq(planHistorique.planId, planId))
    ).map((h) => h.r);
    expect(resumes).toEqual(
      expect.arrayContaining([
        'Indicateur ajouté : « RDV » (saisie manuelle, par mois)',
        'Relevé manuel de « RDV » pour la période du 01/03/2027 : 4',
        'Indicateur « RDV » : cible vide → 10',
        'Indicateur supprimé : « RDV »',
      ]),
    );
    const brouillon = await plan('brouillon');
    await creerIndicateur(db(), mandat, brouillon, { libelle: 'RDV', mesure: 'manuelle' }, MARS);
    expect(
      await t.owner.db.select().from(planHistorique).where(eq(planHistorique.planId, brouillon)),
    ).toEqual([]);
  });

  it('la préparation d’une revue reprend la dernière valeur, la cible et la tendance de chaque indicateur', async () => {
    const planId = await plan();
    const ind = await creerIndicateur(
      db(),
      mandat,
      planId,
      { libelle: 'Satisfaction', mesure: 'manuelle', unite: 'pourcent', cible: 90 },
      MARS,
    );
    await saisirReleve(db(), mandat, planId, ind.id, { periode: '2020-01-01', valeur: 50 });
    await saisirReleve(db(), mandat, planId, ind.id, { periode: '2020-02-01', valeur: 60 });
    const revue = await preparerRevue(db(), mandat, planId, {});
    expect(revue.preparation.indicateurs).toEqual([
      {
        libelle: 'Satisfaction',
        unite: 'pourcent',
        valeur: 60,
        cible: 90,
        tendance: 'hausse',
        favorable: true,
        progression: 25,
      },
    ]);
  });

  it('releverTous relève les plans validés ou actifs des espaces qui ont le module, et eux seuls', async () => {
    const a = await plan('actif');
    await creerIndicateur(
      db(),
      mandat,
      a,
      { libelle: 'RDV', mesure: 'rdv', debut: '2027-01-01' },
      at('2027-01-05T12:00:00Z'),
    );
    const b = await plan('brouillon', autre);
    await creerIndicateur(
      db(),
      autre,
      b,
      { libelle: 'RDV', mesure: 'rdv', debut: '2027-01-01' },
      MARS,
    );
    expect((await releves(a))[0]!.releves).toEqual([['2027-01-01', 2, 'auto']]);
    const n = await releverTous(db(), MARS);
    expect(n).toBeGreaterThanOrEqual(1);
    expect((await releves(a))[0]!.releves.map((r) => r[0])).toEqual([
      '2027-01-01',
      '2027-02-01',
      '2027-03-01',
    ]);
    expect((await releves(b, autre))[0]!.releves).toEqual([]);
  });

  it('isole les espaces et exige le module', async () => {
    const planId = await plan();
    const ind = await creerIndicateur(
      db(),
      mandat,
      planId,
      { libelle: 'RDV', mesure: 'manuelle' },
      MARS,
    );
    await expect(listerIndicateurs(db(), autre, planId, MARS)).rejects.toBeInstanceOf(
      PlanIntrouvable,
    );
    await expect(
      creerIndicateur(db(), autre, planId, { libelle: 'X', mesure: 'rdv' }, MARS),
    ).rejects.toBeInstanceOf(PlanIntrouvable);
    await expect(
      saisirReleve(db(), autre, planId, ind.id, { periode: '2027-03-01', valeur: 1 }),
    ).rejects.toBeInstanceOf(PlanIntrouvable);
    await expect(listerIndicateurs(db(), sans, planId, MARS)).rejects.toBeInstanceOf(
      PlanIndisponible,
    );
    // Un relevé ne s'écrit jamais dans l'espace d'un autre.
    const [n] = await withInstance(db(), autre.id, (tx) =>
      tx
        .select()
        .from(planReleves)
        .where(and(eq(planReleves.indicateurId, ind.id))),
    );
    expect(n).toBeUndefined();
  });
});
