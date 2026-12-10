import { describe, expect, it } from 'vitest';
import { PLAN_VIDE, planSchema, trajetTypeSchema } from './plan.js';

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
