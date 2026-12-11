import { describe, expect, it } from 'vitest';
import {
  ajusterLigne,
  ajustementSchema,
  cascade,
  depenseAPlacerSchema,
  DETAIL_VIDE,
  ikTrajetsTypes,
  PLAN_VIDE,
  planSchema,
  trajetTypeSchema,
} from './plan.js';

// Données fictives : aucun lieu, montant ni client réels.
const lieuId = '11111111-1111-4111-8111-111111111111';
const trajet = {
  lieuId,
  allersRetoursParMois: 4,
  depuis: '2027-01',
  peageCents: 1_400,
  refactureHtCents: 8_000,
};

describe('planSchema', () => {
  it('accepte le plan vide et un plan complet', () => {
    expect(planSchema.safeParse(PLAN_VIDE).success).toBe(true);
    expect(
      planSchema.safeParse({
        annee: 2027,
        trajets: [trajet],
        abonnements: [
          {
            id: '22222222-2222-4222-8222-222222222222',
            libelle: 'Abonnement fictif',
            montantMensuelHtCents: 50_000,
            depuis: '2027-04',
          },
        ],
      }).success,
    ).toBe(true);
  });

  it('un plan enregistré avant ces réglages reste lisible : départ inconnu, remboursement chaque mois', () => {
    const ancien = planSchema.parse({ annee: 2027, trajets: [], abonnements: [] });
    expect(ancien.tresorerieDepartCents).toBeNull();
    expect(ancien.rembourserAssocie).toBe(true);
  });

  it('accepte une trésorerie de départ, même négative, et refuse une valeur non entière', () => {
    const base = { annee: 2027, trajets: [], abonnements: [] };
    expect(planSchema.safeParse({ ...base, tresorerieDepartCents: -250_000 }).success).toBe(true);
    expect(planSchema.safeParse({ ...base, tresorerieDepartCents: 1.5 }).success).toBe(false);
    expect(planSchema.safeParse({ ...base, rembourserAssocie: 'oui' }).success).toBe(false);
  });

  it('refuse un nombre d’aller-retours nul, un lieu qui n’est pas un identifiant, un mois impossible', () => {
    expect(trajetTypeSchema.safeParse({ ...trajet, allersRetoursParMois: 0 }).success).toBe(false);
    expect(trajetTypeSchema.safeParse({ ...trajet, lieuId: 'lieu-invalide' }).success).toBe(false);
    expect(trajetTypeSchema.safeParse({ ...trajet, depuis: '2027-13' }).success).toBe(false);
  });

  it('refuse un montant négatif', () => {
    expect(trajetTypeSchema.safeParse({ ...trajet, peageCents: -1 }).success).toBe(false);
  });
});

describe('dépenses à placer', () => {
  const depense = {
    id: '44444444-4444-4444-8444-444444444444',
    libelle: 'Dépense fictive',
    montantHtCents: 120_000,
    versements: 1,
    moisPremier: null,
  };
  const base = { annee: 2027, trajets: [], abonnements: [] };

  it('un plan enregistré avant la livraison 3 reste lisible : aucune dépense à placer', () => {
    expect(planSchema.parse(base).depensesAPlacer).toEqual([]);
    expect(PLAN_VIDE.depensesAPlacer).toEqual([]);
  });

  it('accepte une dépense pas encore placée, ou placée un mois précis', () => {
    expect(depenseAPlacerSchema.safeParse(depense).success).toBe(true);
    expect(
      depenseAPlacerSchema.safeParse({ ...depense, versements: 12, moisPremier: '2027-04' })
        .success,
    ).toBe(true);
    expect(planSchema.safeParse({ ...base, depensesAPlacer: [depense] }).success).toBe(true);
  });

  it('refuse zéro ou treize versements, un montant nul ou décimal, un libellé vide, un mois impossible', () => {
    for (const mauvais of [
      { versements: 0 },
      { versements: 13 },
      { versements: 2.5 },
      { montantHtCents: 0 },
      { montantHtCents: 10.5 },
      { libelle: '  ' },
      { moisPremier: '2027-13' },
      { id: 'pas-un-identifiant' },
    ])
      expect(depenseAPlacerSchema.safeParse({ ...depense, ...mauvais }).success).toBe(false);
  });

  it('limite le nombre de dépenses à placer', () => {
    const trop = Array.from({ length: 11 }, (_, i) => ({
      ...depense,
      id: `44444444-4444-4444-8444-${String(i).padStart(12, '0')}`,
    }));
    expect(planSchema.safeParse({ ...base, depensesAPlacer: trop }).success).toBe(false);
  });
});

describe('ikTrajetsTypes', () => {
  // Barème fictif, progressif comme le vrai : la tranche qui contient le cumul s'applique à tous les km.
  const tranches = [
    { deKm: 0, jusquaKm: 5_000, tauxDixMilliemes: 6_000, forfaitCents: 0 },
    { deKm: 5_000, jusquaKm: null, tauxDixMilliemes: 4_000, forfaitCents: 100_000 },
  ];

  it('applique le barème au cumul annuel, jamais « km × taux »', () => {
    // Cumul 5 500 km : 220 000 + 100 000 forfait ; déjà indemnisé à 4 500 km : 270 000.
    expect(ikTrajetsTypes(tranches, 4_500, [{ km: 1_000, nb: 1 }])).toBe(50_000);
  });

  it('déplie les aller-retours : le cumul avance trajet après trajet', () => {
    // 2 trajets de 100 km sous 5 000 km : 0,60 € du km.
    expect(ikTrajetsTypes(tranches, 0, [{ km: 100, nb: 2 }])).toBe(12_000);
  });

  it('additionne plusieurs lieux dans le mois', () => {
    expect(
      ikTrajetsTypes(tranches, 0, [
        { km: 100, nb: 1 },
        { km: 50, nb: 2 },
      ]),
    ).toBe(12_000);
  });

  it('sans trajet, rien', () => {
    expect(ikTrajetsTypes(tranches, 1_000, [])).toBe(0);
  });
});

describe('cascade', () => {
  const entree = {
    mois: '2027-03',
    encaisseCalculeHtCents: 500_000,
    encaisseForceCents: null,
    fraisSocieteHtCents: 60_000,
    ikCents: 65_000,
    peagesPrevusCents: 14_000,
    fraisAvancesCents: 40_000,
    netCents: 150_000,
    urssafCents: 67_500,
    avertissements: ['Un avertissement fictif'],
    detail: DETAIL_VIDE,
  };

  it('retranche les frais, la rémunération et les cotisations ; le compte perso reçoit net + frais remboursés', () => {
    expect(cascade(entree)).toEqual({
      mois: '2027-03',
      encaisseCalculeHtCents: 500_000,
      encaisseHtCents: 500_000,
      fraisSocieteHtCents: 60_000,
      fraisRembourses: {
        ikCents: 65_000,
        peagesPrevusCents: 14_000,
        fraisAvancesCents: 40_000,
        totalCents: 119_000,
      },
      netCents: 150_000,
      urssafCents: 67_500,
      resteSocieteCents: 103_500,
      comptePersoCents: 269_000,
      avertissements: ['Un avertissement fictif'],
      detail: DETAIL_VIDE,
    });
  });

  it('un encaissé forcé remplace le calculé sans le modifier, et le reste peut être négatif', () => {
    const c = cascade({ ...entree, encaisseForceCents: 250_000 });
    expect(c.encaisseHtCents).toBe(250_000);
    expect(c.encaisseCalculeHtCents).toBe(500_000);
    expect(c.resteSocieteCents).toBe(-146_500);
    expect(c.comptePersoCents).toBe(269_000);
  });

  it('un encaissé forcé à zéro reste un encaissé forcé', () => {
    expect(cascade({ ...entree, encaisseForceCents: 0 }).encaisseHtCents).toBe(0);
  });
});

describe('ajusterLigne', () => {
  const ligne = {
    cle: 'revenu:abc',
    libelle: 'Abonnement fictif',
    detail: 'abonnement, chaque mois',
    nature: null,
    montantCents: 50_000,
    origine: {
      kind: 'revenu' as const,
      id: 'abc',
      type: 'abonnement',
      recurrente: true,
      tvaCents: null,
    },
  };

  it('sans ajustement, la ligne garde son montant', () => {
    expect(ajusterLigne(ligne, [])).toMatchObject({
      montantCents: 50_000,
      montantInitialCents: 50_000,
      ajuste: null,
    });
  });

  it('un autre montant remplace celui de la ligne et garde l’initial', () => {
    expect(ajusterLigne(ligne, [{ cle: 'revenu:abc', montantCents: 30_000 }])).toMatchObject({
      montantCents: 30_000,
      montantInitialCents: 50_000,
      ajuste: 'modifie',
    });
  });

  it('une ligne exclue compte zéro mais reste visible, et l’exclusion l’emporte', () => {
    expect(
      ajusterLigne(ligne, [{ cle: 'revenu:abc', exclu: true, montantCents: 30_000 }]),
    ).toMatchObject({ montantCents: 0, montantInitialCents: 50_000, ajuste: 'exclu' });
  });

  it('ignore les ajustements d’autres lignes', () => {
    expect(ajusterLigne(ligne, [{ cle: 'revenu:autre', exclu: true }]).ajuste).toBeNull();
  });
});

describe('ajustementSchema', () => {
  it('refuse un montant négatif ou décimal', () => {
    expect(ajustementSchema.safeParse({ cle: 'a', montantCents: -1 }).success).toBe(false);
    expect(ajustementSchema.safeParse({ cle: 'a', montantCents: 1.5 }).success).toBe(false);
    expect(ajustementSchema.safeParse({ cle: 'a', exclu: true }).success).toBe(true);
  });
});
