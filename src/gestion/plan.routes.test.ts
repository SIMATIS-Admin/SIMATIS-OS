import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { buildApp } from '../app.js';
import { withInstance } from '../db/context.js';
import { createInstance } from '../instances/service.js';
import { mouvementsRemboursementsIk } from './charges-associe.js';
import { PLAN_VIDE, type Cascade } from './plan.js';
import type { PlanComplet } from './plan-service.js';
import type { Placement } from './plan-placement.js';
import type { ProjectionAnnee } from './plan-projection.js';

// Données fictives : aucun lieu, client, montant ni barème réels. Mois lointains : le résultat ne dépend
// pas de la date du jour.
describe('Routes Gestion — plan de rémunération et cascade du mois', () => {
  let t: TestApp;
  let app: ReturnType<typeof buildApp>;
  const base = '/api/i/plan-propre/gestion';
  let lieuId = '';
  let vehiculeId = '';
  let instId = '';

  beforeAll(async () => {
    t = await setupTestApp();
    app = buildApp({ pool: t.app.pool, db: t.app.db, version: 'test' });
    instId = (
      await createInstance(t.owner.db, {
        slug: 'plan-propre',
        nom: 'Mon activité',
        type: 'propre',
        config: { modules: ['gestion'] },
      })
    ).id;
    await createInstance(t.owner.db, { slug: 'plan-mandat', nom: 'Mandat', type: 'mandat' });
  });
  afterAll(async () => {
    await app.close();
    await t.drop();
  });

  const envoyer = (method: 'POST' | 'PUT', url: string, payload: object) =>
    app.inject({ method, url: `${base}${url}`, payload });
  const lire = (url: string) => app.inject({ method: 'GET', url: `${base}${url}` });
  const poster = (corps: object) =>
    app.inject({ method: 'POST', url: `${base}/plan/cascade`, payload: corps });
  const cascadeCorps = async (corps: object) => (await poster(corps)).json<Cascade>();
  // « mois=2031-03&net=100000 » : écriture courte des essais, convertie en corps de requête.
  const cascade = (query: string) => {
    const q = new URLSearchParams(query);
    const corps: Record<string, unknown> = { mois: q.get('mois') };
    for (const [cle, nom] of [
      ['net', 'net'],
      ['encaisse', 'encaisse'],
      ['minimum', 'minimum'],
      ['taux', 'taux'],
    ] as const)
      if (q.has(cle)) corps[nom] = Number(q.get(cle));
    if (q.has('actif')) corps.actif = q.get('actif') === '1';
    return cascadeCorps(corps);
  };

  const remuneration = {
    actif: true,
    netMensuelCents: 150_000,
    tauxCotisations: 45,
    minimumAnnuelCents: 120_000,
    paliers: [],
  };
  const plan = () => ({
    annee: 2031,
    tresorerieDepartCents: null as number | null,
    rembourserAssocie: true,
    depensesAPlacer: [],
    trajets: [
      {
        lieuId,
        allersRetoursParMois: 4,
        depuis: '2031-03',
        peageCents: 1_400,
        refactureHtCents: 8_000,
      },
    ],
    abonnements: [
      {
        id: '33333333-3333-4333-8333-333333333333',
        libelle: 'Abonnement fictif',
        montantMensuelHtCents: 50_000,
        depuis: '2031-03',
      },
    ],
  });

  it('refuse hors de « Mon activité » avec le module', async () => {
    for (const [methode, url] of [
      ['GET', '/api/i/plan-mandat/gestion/plan'],
      ['PUT', '/api/i/plan-mandat/gestion/plan'],
      ['POST', '/api/i/plan-mandat/gestion/plan/cascade'],
      ['POST', '/api/i/plan-mandat/gestion/plan/projection'],
      ['POST', '/api/i/plan-mandat/gestion/plan/placement'],
    ] as const) {
      const r = await app.inject({
        method: methode,
        url,
        payload:
          methode === 'PUT'
            ? { plan: PLAN_VIDE, remuneration: null }
            : methode === 'POST'
              ? { mois: '2031-03' }
              : undefined,
      });
      expect(r.statusCode).toBe(403);
    }
  });

  it('sur une base vide : plan vide, rien d’enregistré, aucun barème', async () => {
    const r = (await lire('/plan')).json<PlanComplet>();
    expect(r).toMatchObject({
      plan: { annee: 2027, trajets: [], abonnements: [] },
      remuneration: null,
      remunerationParDefaut: { tauxCotisations: 45, minimumAnnuelCents: 120_000 },
      lieux: [],
      vehicule: null,
      baremeValide: false,
    });
  });

  it('enregistre le plan et la rémunération, les relit, et refuse un corps invalide', async () => {
    lieuId = (await envoyer('POST', '/ik/lieux', { nom: 'Lieu fictif', distanceKm: 100 })).json<{
      id: string;
    }>().id;
    const mauvais = await envoyer('PUT', '/plan', {
      plan: { ...plan(), annee: 1999 },
      remuneration: null,
    });
    expect(mauvais.statusCode).toBe(400);
    expect(
      (
        await envoyer('PUT', '/plan', {
          plan: plan(),
          remuneration: { ...remuneration, tauxCotisations: 120 },
        })
      ).statusCode,
    ).toBe(400);
    const ok = await envoyer('PUT', '/plan', { plan: plan(), remuneration });
    expect(ok.statusCode).toBe(200);
    const relu = (await lire('/plan')).json<PlanComplet>();
    expect(relu.plan).toEqual(plan());
    expect(relu.remuneration).toEqual(remuneration);
    expect(relu.lieux).toEqual([{ id: lieuId, nom: 'Lieu fictif', distanceKm: 100 }]);
  });

  it('sans véhicule ni barème validé : IK à zéro avec avertissement, jamais d’erreur', async () => {
    const c = await cascade('mois=2031-03');
    expect(c.fraisRembourses.ikCents).toBe(0);
    expect(c.avertissements.join(' ')).toContain('pas de barème validé');
    vehiculeId = (
      await envoyer('POST', '/ik/vehicules', { libelle: 'Voiture', categorie: 'auto' })
    ).json<{ id: string }>().id;
    const sansBareme = await cascade('mois=2031-03');
    expect(sansBareme.fraisRembourses.ikCents).toBe(0);
    expect(sansBareme.avertissements.join(' ')).toContain('pas de barème validé');
    expect(Number.isFinite(sansBareme.resteSocieteCents)).toBe(true);
  });

  const preparerMars = async () => {
    // Recette certaine retenue ; une hypothèse du même mois ne l'est pas (scénario central).
    await envoyer('POST', '/revenus', {
      libelle: 'Recette fictive',
      montantHtCents: 400_000,
      tvaCents: 80_000,
      date: '2031-03-10',
    });
    await envoyer('POST', '/revenus', {
      libelle: 'Hypothèse fictive',
      montantHtCents: 100_000,
      date: '2031-03-12',
      certitude: 'hypothese',
    });
    // Dépense de la société, HT = TTC − TVA ; une autre sans TVA est comptée TTC et signalée.
    await envoyer('POST', '/depenses', {
      libelle: 'Outil fictif',
      montantTtcCents: 72_000,
      tvaCents: 12_000,
      statut: 'reelle',
      dateDebut: '2031-03-05',
    });
    await envoyer('POST', '/depenses', {
      libelle: 'Achat sans TVA fictif',
      montantTtcCents: 10_000,
      statut: 'reelle',
      dateDebut: '2031-03-06',
    });
    // Dépense avancée par l'associé : un frais remboursé.
    await envoyer('POST', '/depenses', {
      libelle: 'Loyer fictif',
      montantTtcCents: 40_000,
      statut: 'reelle',
      dateDebut: '2031-03-01',
      payeur: 'associe',
    });
    // Barème fictif progressif : 0,60 € du km jusqu'à 500 km, puis 0,40 € du km + 100 € de forfait.
    const b = await envoyer('POST', '/ik/baremes', {
      annee: 2031,
      categorie: 'auto',
      source: 'Barème fictif de test',
      tranches: [
        { deKm: 0, jusquaKm: 500, tauxDixMilliemes: 6_000, forfaitCents: 0 },
        { deKm: 500, jusquaKm: null, tauxDixMilliemes: 4_000, forfaitCents: 10_000 },
      ],
    });
    await envoyer('POST', `/ik/baremes/${b.json<{ id: string }>().id}/valider`, {
      date: '2031-01-02',
    });
  };

  it('cascade du mois : chaque marche vaut la somme attendue', async () => {
    await preparerMars();
    const c = await cascade('mois=2031-03');
    // 400 000 de recette + 50 000 d'abonnement fictif + 4 billets refacturés à 80 €.
    expect(c.encaisseCalculeHtCents).toBe(482_000);
    expect(c.encaisseHtCents).toBe(482_000);
    // 600 € HT d'outil + 100 € sans TVA comptés TTC.
    expect(c.fraisSocieteHtCents).toBe(70_000);
    // 4 aller-retours de 100 km : 400 km à 0,60 €.
    expect(c.fraisRembourses).toEqual({
      ikCents: 24_000,
      peagesPrevusCents: 5_600,
      fraisAvancesCents: 40_000,
      totalCents: 69_600,
    });
    expect(c).toMatchObject({
      netCents: 150_000,
      urssafCents: 67_500,
      resteSocieteCents: 124_900,
      comptePersoCents: 219_600,
    });
    expect(c.avertissements.join(' ')).toContain('sans TVA renseignée');
    expect(c.avertissements.join(' ')).toContain('Pipe non compté');
  });

  it('le détail liste chaque ligne, et les totaux en sont la somme', async () => {
    const c = await cascade('mois=2031-03');
    const d = c.detail;
    // Recettes : la recette de Gestion, l'abonnement fictif du plan et le forfait de déplacement.
    expect(d.recettes.map((l) => [l.libelle, l.montantCents])).toEqual([
      ['Recette fictive', 400_000],
      ['Abonnement fictif', 50_000],
      ['Forfait de déplacement : Lieu fictif', 32_000],
    ]);
    const recette = d.recettes[0]!;
    expect(recette.origine).toMatchObject({ kind: 'revenu', type: 'commission' });
    expect(recette.cle).toBe(`revenu:${recette.origine!.id}`);
    expect(d.recettes[1]!.origine).toBeNull();
    expect(d.recettes[2]!.detail).toBe('4 aller-retours × 80 €');
    // Frais de la société : hors taxes, la dépense sans TVA est comptée toutes taxes comprises.
    expect(d.fraisSociete.map((l) => [l.libelle, l.montantCents])).toEqual([
      ['Outil fictif', 60_000],
      ['Achat sans TVA fictif', 10_000],
    ]);
    expect(d.fraisSociete[0]!.origine).toMatchObject({ kind: 'depense' });
    // Frais remboursés : IK et péage par destination, loyer avancé.
    expect(d.fraisRembourses.map((l) => [l.nature, l.libelle, l.montantCents])).toEqual([
      ['ik', 'IK : Lieu fictif', 24_000],
      ['peage', 'Péages : Lieu fictif', 5_600],
      ['avance', 'Loyer fictif', 40_000],
    ]);
    expect(d.fraisRembourses[0]!.detail).toBe('4 aller-retours × 100 km = 400 km');
    expect(d.fraisRembourses[2]!.origine).toMatchObject({ kind: 'depense' });
    const somme = (l: { montantCents: number }[]) => l.reduce((t, x) => t + x.montantCents, 0);
    expect(c.encaisseCalculeHtCents).toBe(somme(d.recettes));
    expect(c.fraisSocieteHtCents).toBe(somme(d.fraisSociete));
    expect(c.fraisRembourses.totalCents).toBe(somme(d.fraisRembourses));
  });

  it('la simulation exclut ou change des lignes sans rien modifier dans Gestion', async () => {
    const avant = (await cascade('mois=2031-03')).detail;
    const recette = avant.recettes[0]!;
    const outil = avant.fraisSociete[0]!;
    const loyer = avant.fraisRembourses[2]!;
    const c = await cascadeCorps({
      mois: '2031-03',
      ajustements: [
        { cle: recette.cle, exclu: true },
        { cle: outil.cle, montantCents: 30_000 },
        { cle: loyer.cle, exclu: true },
      ],
    });
    expect(c.detail.recettes[0]).toMatchObject({
      montantCents: 0,
      montantInitialCents: 400_000,
      ajuste: 'exclu',
    });
    expect(c.detail.fraisSociete[0]).toMatchObject({
      montantCents: 30_000,
      montantInitialCents: 60_000,
      ajuste: 'modifie',
    });
    expect(c.encaisseCalculeHtCents).toBe(82_000);
    expect(c.fraisSocieteHtCents).toBe(40_000);
    expect(c.fraisRembourses).toMatchObject({ fraisAvancesCents: 0, totalCents: 29_600 });
    expect(c.resteSocieteCents).toBe(82_000 - 40_000 - 29_600 - 150_000 - 67_500);
    // Rien n'a bougé dans Gestion : la même cascade sans ajustement retrouve tout.
    expect((await cascade('mois=2031-03')).detail.recettes[0]!.montantCents).toBe(400_000);
  });

  it('un plan envoyé avec la demande remplace le plan enregistré, sans l’écraser', async () => {
    const essai = plan();
    essai.trajets[0]!.allersRetoursParMois = 2;
    essai.abonnements = [];
    const c = await cascadeCorps({ mois: '2031-03', plan: essai });
    // 2 aller-retours de 100 km à 0,60 €, péages 2 × 14 €, forfait 2 × 80 €.
    expect(c.fraisRembourses).toMatchObject({ ikCents: 12_000, peagesPrevusCents: 2_800 });
    expect(c.detail.recettes.map((l) => l.libelle)).toEqual([
      'Recette fictive',
      'Forfait de déplacement : Lieu fictif',
    ]);
    expect((await lire('/plan')).json<PlanComplet>().plan).toEqual(plan());
  });

  it('le curseur et l’encaissé forcé recalculent sans rien enregistrer', async () => {
    const zero = await cascade('mois=2031-03&net=0');
    expect(zero).toMatchObject({ netCents: 0, urssafCents: 10_000, comptePersoCents: 69_600 });
    const taux = await cascade('mois=2031-03&net=100000&taux=50');
    expect(taux.urssafCents).toBe(50_000);
    const inactive = await cascade('mois=2031-03&actif=0');
    expect(inactive).toMatchObject({ netCents: 0, urssafCents: 0 });
    const force = await cascade('mois=2031-03&encaisse=300000');
    expect(force).toMatchObject({
      encaisseHtCents: 300_000,
      encaisseCalculeHtCents: 482_000,
      resteSocieteCents: 300_000 - 70_000 - 69_600 - 150_000 - 67_500,
    });
    // Rien n'a été enregistré.
    expect((await lire('/plan')).json<PlanComplet>().remuneration).toEqual(remuneration);
  });

  it('un mois avec trajets réels ne reçoit pas les trajets types, et le cumul du barème suit', async () => {
    // Avril : un trajet réel de 200 km. Le cumul de l'année repart de mars (400 km types) : 600 km,
    // tranche 2 ; 34 000 − 24 000 déjà indemnisés = 100 €. Sans le cumul, ce serait 120 €.
    await envoyer('POST', '/ik/trajets', {
      vehiculeId,
      date: '2031-04-02',
      trajet: 'Domicile à Lieu fictif',
      commentaire: 'Réunion fictive',
      kmAllerRetour: 200,
    });
    const avril = await cascade('mois=2031-04');
    expect(avril.fraisRembourses).toMatchObject({ ikCents: 10_000, peagesPrevusCents: 0 });
    // Pas de billets refacturés non plus : seul l'abonnement fictif entre dans l'encaissé.
    expect(avril.encaisseCalculeHtCents).toBe(50_000);
    // Mai revient aux trajets types, avec le cumul d'avril réel : 600 → 1 000 km.
    const mai = await cascade('mois=2031-05');
    expect(mai.fraisRembourses).toMatchObject({ ikCents: 16_000, peagesPrevusCents: 5_600 });
  });

  it('un lieu disparu du plan est signalé, pas deviné', async () => {
    const orphelin = plan();
    orphelin.trajets[0]!.lieuId = '44444444-4444-4444-8444-444444444444';
    await envoyer('PUT', '/plan', { plan: orphelin, remuneration });
    const c = await cascade('mois=2031-06');
    expect(c.fraisRembourses.ikCents).toBe(0);
    expect(c.avertissements.join(' ')).toContain('Lieu introuvable');
    await envoyer('PUT', '/plan', { plan: plan(), remuneration });
  });

  it('à défaut du barème de l’année, le dernier barème validé sert, avec un avertissement', async () => {
    // Le barème 2032 n'existe pas encore : 800 km déjà faits en janvier-février (types), puis 400 km
    // de mars en tranche 2 : 0,40 € du km + 100 € de forfait, moins ce qui était déjà indemnisé.
    const c = await cascade('mois=2032-03');
    expect(c.fraisRembourses.ikCents).toBe(16_000);
    expect(c.avertissements.join(' ')).toContain('barème 2031');
    expect(c.avertissements.join(' ')).not.toContain('pas de barème validé');
    expect((await lire('/plan')).json<PlanComplet>().baremeValide).toBe(true);
  });

  it('les IK de l’année précédente non remboursées restent dues en janvier', async () => {
    // Le trajet réel d'avril 2031 n'est pas remboursé : au 10 janvier 2032, il sort encore.
    const mouvements = await withInstance(t.app.db, instId, (tx) =>
      mouvementsRemboursementsIk(tx, { aujourdhui: '2032-01-10', fin: '2032-03-31' }),
    );
    const avril = mouvements.find((m) => m.ref === `ik:remboursement:2031-04:${vehiculeId}`);
    expect(avril).toMatchObject({ sens: 'sortie', date: '2032-01-10' });
    expect(avril!.montantCents).toBeGreaterThan(0);
  });

  const projeter = (corps: object = {}) =>
    app.inject({ method: 'POST', url: `${base}/plan/projection`, payload: corps });

  it('la projection de l’année reprend, mois par mois, la cascade du mois', async () => {
    const r = await projeter();
    expect(r.statusCode).toBe(200);
    const p = r.json<ProjectionAnnee>();
    expect(p.mois.map((m) => m.mois)).toEqual(
      Array.from({ length: 12 }, (_, i) => `2031-${String(i + 1).padStart(2, '0')}`),
    );
    for (const m of p.mois) {
      const c = await cascade(`mois=${m.mois}`);
      expect(m).toMatchObject({
        encaisseHtCents: c.encaisseHtCents,
        fraisSocieteHtCents: c.fraisSocieteHtCents,
        fraisRemboursesCents: c.fraisRembourses.totalCents,
        netCents: c.netCents,
        urssafCents: c.urssafCents,
        resteCents: c.resteSocieteCents,
      });
    }
    expect(p.resultatCents).toBe(p.mois.reduce((t, m) => t + m.resteCents, 0));
    expect(p.impotCents).toBe(p.resultatCents > 0 ? Math.round(p.resultatCents * 0.15) : 0);
    // Aucun solde de départ enregistré : pas de trésorerie inventée.
    expect(p.tresorerieFinCents).toBeNull();
    expect(p.soldeDuAssocieCents).toBe(0);
  });

  it('la projection reçoit un plan essayé : solde de départ et remboursement, sans rien enregistrer', async () => {
    const essai = { ...plan(), tresorerieDepartCents: 1_000_000, rembourserAssocie: false };
    const p = (await projeter({ plan: essai })).json<ProjectionAnnee>();
    const rembourses = p.mois.reduce((t, m) => t + m.fraisRemboursesCents, 0);
    expect(p.soldeDuAssocieCents).toBe(rembourses);
    expect(p.tresorerieFinCents).toBe(1_000_000 + p.resultatCents + rembourses);
    expect(p.tresorerieFinApresIsCents).toBe(p.tresorerieFinCents! - p.impotCents);
    expect((await lire('/plan')).json<PlanComplet>().plan).toEqual(plan());
  });

  it('la projection suit le curseur de rémunération sans l’enregistrer', async () => {
    const zero = (await projeter({ net: 0 })).json<ProjectionAnnee>();
    expect(zero.mois.every((m) => m.netCents === 0)).toBe(true);
    const defaut = (await projeter()).json<ProjectionAnnee>();
    expect(defaut.mois[0]!.netCents).toBe(150_000);
  });

  it('enregistre et relit le solde de départ et le remboursement du plan', async () => {
    const nouveau = { ...plan(), tresorerieDepartCents: 777_000, rembourserAssocie: false };
    await envoyer('PUT', '/plan', { plan: nouveau, remuneration });
    expect((await lire('/plan')).json<PlanComplet>().plan).toEqual(nouveau);
    const p = (await projeter()).json<ProjectionAnnee>();
    expect(p.soldeDuAssocieCents).toBeGreaterThan(0);
    await envoyer('PUT', '/plan', { plan: plan(), remuneration });
  });

  it('refuse une projection mal formée', async () => {
    for (const corps of [
      { net: -1 },
      { taux: 101 },
      { actif: 2 },
      { plan: { annee: 2031, trajets: [], abonnements: [], tresorerieDepartCents: 'abc' } },
    ])
      expect((await projeter(corps)).statusCode).toBe(400);
  });

  // Une dépense fictive de 900 € HT, payable en 1 à 12 fois.
  const grosse = (v: Partial<{ versements: number; moisPremier: string | null }> = {}) => ({
    id: '44444444-4444-4444-8444-444444444444',
    libelle: 'Dépense fictive',
    montantHtCents: 90_000,
    versements: 1,
    moisPremier: null as string | null,
    ...v,
  });
  const avecDepense = (d: ReturnType<typeof grosse>, depart: number | null = 1_000_000) => ({
    ...plan(),
    tresorerieDepartCents: depart,
    depensesAPlacer: [d],
  });

  it('une dépense placée en trois fois ajoute un versement par mois dans les frais de la société', async () => {
    const essai = avecDepense(grosse({ versements: 3, moisPremier: '2031-05' }));
    const avant = await cascadeCorps({ mois: '2031-04', plan: essai });
    const mai = await cascadeCorps({ mois: '2031-05', plan: essai });
    const juillet = await cascadeCorps({ mois: '2031-07', plan: essai });
    const aout = await cascadeCorps({ mois: '2031-08', plan: essai });
    const ligne = (c: Cascade) =>
      c.detail.fraisSociete.find((l) => l.cle.startsWith('plan:depense:'));
    expect(ligne(avant)).toBeUndefined();
    expect(ligne(aout)).toBeUndefined();
    expect(ligne(mai)).toMatchObject({ libelle: 'Dépense fictive', montantCents: 30_000 });
    expect(ligne(mai)!.detail).toContain('versement 1 sur 3');
    expect(ligne(juillet)).toMatchObject({ montantCents: 30_000 });
    const sans = await cascadeCorps({ mois: '2031-05', plan: plan() });
    expect(mai.fraisSocieteHtCents).toBe(sans.fraisSocieteHtCents + 30_000);
    expect(mai.resteSocieteCents).toBe(sans.resteSocieteCents - 30_000);
  });

  it('une dépense pas encore placée ne pèse sur aucun mois', async () => {
    const essai = avecDepense(grosse());
    const p = (await projeter({ plan: essai })).json<ProjectionAnnee>();
    const sans = (await projeter({ plan: plan() })).json<ProjectionAnnee>();
    expect(p.resultatCents).toBe(sans.resultatCents);
  });

  it('la projection de l’année compte la dépense placée, en une fois ou en plusieurs', async () => {
    const sans = (await projeter({ plan: plan() })).json<ProjectionAnnee>();
    for (const versements of [1, 4]) {
      const p = (
        await projeter({ plan: avecDepense(grosse({ versements, moisPremier: '2031-06' })) })
      ).json<ProjectionAnnee>();
      expect(p.resultatCents).toBe(sans.resultatCents - 90_000);
    }
  });

  const placer = (corps: object) =>
    app.inject({ method: 'POST', url: `${base}/plan/placement`, payload: corps });
  const placements = async (corps: object) =>
    (await placer(corps)).json<{ annee: number; placements: Placement[] }>();

  it('propose chaque mois de début et un verdict par mois, cohérent avec la projection', async () => {
    const d = grosse({ versements: 3 });
    const { annee, placements: p } = await placements({ plan: avecDepense(d) });
    expect(annee).toBe(2031);
    expect(p).toHaveLength(1);
    expect(p[0]!.depenseId).toBe(d.id);
    expect(p[0]!.tresorerieConnue).toBe(true);
    // Trois versements : on peut commencer de janvier à octobre.
    expect(p[0]!.candidats.map((c) => c.moisPremier)).toEqual(
      Array.from({ length: 10 }, (_, i) => `2031-${String(i + 1).padStart(2, '0')}`),
    );
    // Le verdict d'un mois est ce que la projection montre quand on y place vraiment la dépense.
    for (const c of [p[0]!.candidats[0]!, p[0]!.candidats[5]!, p[0]!.candidats[9]!]) {
      const reel = (
        await projeter({ plan: avecDepense({ ...d, moisPremier: c.moisPremier }) })
      ).json<ProjectionAnnee>();
      const creux = Math.min(...reel.mois.map((m) => m.tresorerieFinCents!));
      expect(c.tresorerieMinCents).toBe(creux);
    }
  });

  it('le verdict ne dépend pas du mois déjà choisi pour la dépense', async () => {
    const libre = await placements({ plan: avecDepense(grosse({ versements: 2 })) });
    const placee = await placements({
      plan: avecDepense(grosse({ versements: 2, moisPremier: '2031-09' })),
    });
    expect(placee.placements[0]!.candidats).toEqual(libre.placements[0]!.candidats);
  });

  it('une autre dépense déjà placée pèse sur le verdict de la première', async () => {
    const autre = {
      ...grosse({ moisPremier: '2031-02' }),
      id: '55555555-5555-4555-8555-555555555555',
      libelle: 'Autre dépense',
      montantHtCents: 400_000,
    };
    const seule = await placements({ plan: avecDepense(grosse()) });
    const deux = await placements({
      plan: { ...avecDepense(grosse()), depensesAPlacer: [grosse(), autre] },
    });
    expect(deux.placements).toHaveLength(2);
    expect(deux.placements[0]!.candidats[0]!.tresorerieMinCents).toBeLessThan(
      seule.placements[0]!.candidats[0]!.tresorerieMinCents,
    );
  });

  it('sans trésorerie au 1er janvier, aucun verdict n’est affirmé', async () => {
    const { placements: p } = await placements({ plan: avecDepense(grosse(), null) });
    expect(p[0]).toMatchObject({
      tresorerieConnue: false,
      candidats: [],
      premierMoisQuiPasse: null,
    });
  });

  it('sans dépense à placer, rien à proposer', async () => {
    expect((await placements({ plan: plan() })).placements).toEqual([]);
  });

  it('refuse un placement mal formé', async () => {
    for (const corps of [
      { net: -1 },
      { plan: { ...plan(), depensesAPlacer: [{ ...grosse(), versements: 13 }] } },
      { plan: { ...plan(), depensesAPlacer: [{ ...grosse(), montantHtCents: 0 }] } },
    ])
      expect((await placer(corps)).statusCode).toBe(400);
  });

  it('refuse un mois ou des montants mal formés', async () => {
    for (const corps of [
      { mois: '2031-13' },
      { mois: 'mars' },
      {},
      { mois: '2031-03', net: -1 },
      { mois: '2031-03', net: 100_000_001 },
      { mois: '2031-03', encaisse: 'abc' },
      { mois: '2031-03', taux: 101 },
      { mois: '2031-03', actif: 2 },
      { mois: '2031-03', ajustements: [{ cle: '', exclu: true }] },
      { mois: '2031-03', ajustements: [{ cle: 'a', montantCents: -5 }] },
      {
        mois: '2031-03',
        plan: { annee: 2031, trajets: [{ lieuId: 'pas-un-uuid' }], abonnements: [] },
      },
    ])
      expect((await poster(corps)).statusCode).toBe(400);
  });
});
