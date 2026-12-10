import { describe, expect, it } from 'vitest';
import { ikTrajetsTypes, PLAN_VIDE, planSchema, trajetTypeSchema } from './plan.js';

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

  it('refuse un nombre d’aller-retours nul, un lieu qui n’est pas un identifiant, un mois impossible', () => {
    expect(trajetTypeSchema.safeParse({ ...trajet, allersRetoursParMois: 0 }).success).toBe(false);
    expect(trajetTypeSchema.safeParse({ ...trajet, lieuId: 'creusot' }).success).toBe(false);
    expect(trajetTypeSchema.safeParse({ ...trajet, depuis: '2027-13' }).success).toBe(false);
  });

  it('refuse un montant négatif', () => {
    expect(trajetTypeSchema.safeParse({ ...trajet, peageCents: -1 }).success).toBe(false);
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
