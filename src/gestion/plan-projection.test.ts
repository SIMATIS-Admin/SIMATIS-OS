import { describe, expect, it } from 'vitest';
import { cascade, DETAIL_VIDE, type Cascade } from './plan.js';
import { impotSocietes, projeterAnnee } from './plan-projection.js';

// Données fictives : aucun client, montant ni lieu réels.
const mois = (i: number) => `2027-${String(i).padStart(2, '0')}`;
const unMois = (
  i: number,
  v: Partial<{
    encaisse: number;
    frais: number;
    rembourses: number;
    net: number;
    urssaf: number;
  }> = {},
): Cascade =>
  cascade({
    mois: mois(i),
    encaisseCalculeHtCents: v.encaisse ?? 500_000,
    encaisseForceCents: null,
    fraisSocieteHtCents: v.frais ?? 60_000,
    ikCents: v.rembourses ?? 119_000,
    peagesPrevusCents: 0,
    fraisAvancesCents: 0,
    netCents: v.net ?? 150_000,
    urssafCents: v.urssaf ?? 68_000,
    avertissements: [],
    detail: DETAIL_VIDE,
  });
const annee = (v: Parameters<typeof unMois>[1] = {}) =>
  Array.from({ length: 12 }, (_, i) => unMois(i + 1, v));
const options = { tresorerieDepartCents: 1_000_000, rembourserAssocie: true, seuilCents: null };

describe('impotSocietes', () => {
  it('ne taxe pas un résultat nul ou négatif', () => {
    expect(impotSocietes(0)).toBe(0);
    expect(impotSocietes(-500_000)).toBe(0);
  });

  it('applique 15 % jusqu’à 42 500 €', () => {
    expect(impotSocietes(1_000_000)).toBe(150_000);
    expect(impotSocietes(4_250_000)).toBe(637_500);
  });

  it('applique 25 % sur la part au-delà de 42 500 €, 15 % sur le reste', () => {
    // 42 500 × 15 % + 7 500 × 25 %
    expect(impotSocietes(5_000_000)).toBe(637_500 + 187_500);
  });
});

describe('projeterAnnee : les douze mois', () => {
  it('garde un mois par cascade, avec ce que le mois ajoute à la société', () => {
    const p = projeterAnnee(annee(), options);
    expect(p.mois).toHaveLength(12);
    expect(p.mois[0]).toMatchObject({
      mois: '2027-01',
      encaisseHtCents: 500_000,
      fraisSocieteHtCents: 60_000,
      fraisRemboursesCents: 119_000,
      netCents: 150_000,
      urssafCents: 68_000,
      resteCents: 103_000,
    });
  });

  it('cumule la trésorerie à partir du solde du 1er janvier', () => {
    const p = projeterAnnee(annee(), options);
    expect(p.mois[0]!.tresorerieFinCents).toBe(1_103_000);
    expect(p.mois[11]!.tresorerieFinCents).toBe(1_000_000 + 12 * 103_000);
  });

  it('n’invente pas un solde de départ : sans lui, aucune trésorerie n’est affirmée', () => {
    const p = projeterAnnee(annee(), { ...options, tresorerieDepartCents: null });
    expect(p.mois.every((m) => m.tresorerieFinCents === null)).toBe(true);
    expect(p.tresorerieFinApresIsCents).toBeNull();
    expect(p.resultatCents).toBe(12 * 103_000);
  });
});

describe('projeterAnnee : résultat, impôt et provision', () => {
  it('somme le résultat de l’année et en tire l’impôt à mettre de côté pour mai suivant', () => {
    const p = projeterAnnee(annee(), options);
    expect(p.resultatCents).toBe(1_236_000);
    expect(p.impotCents).toBe(185_400);
    expect(p.tresorerieFinApresIsCents).toBe(2_236_000 - 185_400);
  });

  it('ne provisionne rien quand l’année est déficitaire', () => {
    const p = projeterAnnee(annee({ encaisse: 100_000 }), options);
    expect(p.resultatCents).toBeLessThan(0);
    expect(p.impotCents).toBe(0);
  });
});

describe('projeterAnnee : remboursement des frais à l’associé', () => {
  it('rembourse chaque mois par défaut : rien n’est dû à Marc', () => {
    const p = projeterAnnee(annee(), options);
    expect(p.soldeDuAssocieCents).toBe(0);
  });

  it('sans remboursement, l’argent reste dans la société et le solde dû à Marc grandit', () => {
    const p = projeterAnnee(annee(), { ...options, rembourserAssocie: false });
    expect(p.soldeDuAssocieCents).toBe(12 * 119_000);
    expect(p.mois[0]!.tresorerieFinCents).toBe(1_000_000 + 103_000 + 119_000);
    // Le résultat ne change pas : ces frais restent une charge de la société.
    expect(p.resultatCents).toBe(1_236_000);
  });
});

describe('projeterAnnee : seuil d’alerte', () => {
  it('signale les mois où la trésorerie passe sous le seuil, et le premier', () => {
    const cascades = [
      ...Array.from({ length: 3 }, (_, i) => unMois(i + 1, { encaisse: 100_000 })),
      ...Array.from({ length: 9 }, (_, i) => unMois(i + 4)),
    ];
    const p = projeterAnnee(cascades, {
      tresorerieDepartCents: 500_000,
      rembourserAssocie: true,
      seuilCents: 400_000,
    });
    // Un mois à 1 000 € encaissés perd 2 970 € : 5 000 € de départ deviennent 2 030 €, sous le seuil de 4 000 €.
    expect(p.mois[0]!.souSeuil).toBe(true);
    expect(p.premierMoisSousSeuil).toBe('2027-01');
    expect(p.mois[11]!.souSeuil).toBe(false);
  });

  it('ne calcule aucune alerte sans seuil', () => {
    const p = projeterAnnee(annee({ encaisse: 0 }), { ...options, seuilCents: null });
    expect(p.premierMoisSousSeuil).toBeNull();
    expect(p.mois.some((m) => m.souSeuil)).toBe(false);
  });
});
