import { describe, expect, it } from 'vitest';
import type { MoisProjection } from './plan-projection.js';
import { placerDepense, versementsDe } from './plan-placement.js';

// Données fictives : aucun montant ni dépense réels.
const eur = (n: number) => n * 100;
const mois = (i: number) => `2027-${String(i).padStart(2, '0')}`;
// Trésorerie de fin de mois (en euros) sans la dépense : elle descend jusqu'en mai puis remonte.
const COURBE = [5000, 4000, 3000, 2000, 1000, 2000, 3000, 4000, 5000, 6000, 7000, 8000];
const base = (courbe: (number | null)[] = COURBE): MoisProjection[] =>
  courbe.map((v, i) => ({
    mois: mois(i + 1),
    encaisseHtCents: 0,
    fraisSocieteHtCents: 0,
    fraisRemboursesCents: 0,
    netCents: 0,
    urssafCents: 0,
    resteCents: 0,
    tresorerieFinCents: v == null ? null : eur(v),
    souSeuil: false,
  }));
const placer = (
  versements: number[],
  o: { courbe?: (number | null)[]; seuil?: number | null } = {},
) =>
  placerDepense(base(o.courbe), {
    depenseId: 'd1',
    versementsCents: versements.map(eur),
    seuilCents: o.seuil === undefined ? eur(500) : o.seuil == null ? null : eur(o.seuil),
  });

describe('versementsDe', () => {
  it('un seul versement : le montant entier', () => {
    expect(versementsDe(123_400, 1)).toEqual([123_400]);
  });

  it('répartit en parts égales quand le montant tombe juste', () => {
    expect(versementsDe(120_000, 4)).toEqual([30_000, 30_000, 30_000, 30_000]);
  });

  it('le dernier versement absorbe le reste : la somme est toujours exacte', () => {
    const v = versementsDe(10_000, 3);
    expect(v).toEqual([3_333, 3_333, 3_334]);
    expect(v.reduce((t, x) => t + x, 0)).toBe(10_000);
  });
});

describe('placerDepense', () => {
  it('propose chaque mois de début, et la trésorerie la plus basse de l’année avec la dépense', () => {
    const p = placer([2500]);
    expect(p.candidats).toHaveLength(12);
    const janvier = p.candidats[0]!;
    // Payée en janvier, la dépense pèse sur tous les mois suivants : le creux de mai tombe sous zéro.
    expect(janvier).toMatchObject({
      moisPremier: '2027-01',
      moisDuMinimum: '2027-05',
      tresorerieMinCents: eur(1000 - 2500),
      passe: false,
    });
  });

  it('le premier mois qui passe est celui où la trésorerie reste au moins au seuil, seuil compris', () => {
    const p = placer([2500]);
    // Juillet : 3 000 − 2 500 = 500, juste au seuil ; le creux de mai (1 000) n'est pas touché.
    expect(p.premierMoisQuiPasse).toBe('2027-07');
    const juillet = p.candidats.find((c) => c.moisPremier === '2027-07')!;
    expect(juillet).toMatchObject({ passe: true, tresorerieMinCents: eur(500), margeCents: 0 });
    expect(p.candidats.find((c) => c.moisPremier === '2027-06')!.passe).toBe(false);
  });

  it('la marge est l’écart au seuil, négative quand il est franchi', () => {
    const p = placer([2500]);
    expect(p.candidats[0]!.margeCents).toBe(eur(1000 - 2500 - 500));
    expect(p.candidats.at(-1)!.margeCents).toBe(eur(1000 - 500));
  });

  it('étaler la dépense en plusieurs versements la fait passer plus tôt', () => {
    const unSeul = placer([3000]);
    const trois = placer([1000, 1000, 1000]);
    expect(unSeul.premierMoisQuiPasse).toBe('2027-08');
    // Trois mensualités de 1 000 € commençant en juin : le creux reste à 1 000 € (juin et mai).
    expect(trois.premierMoisQuiPasse).toBe('2027-06');
    expect(trois.candidats.find((c) => c.moisPremier === '2027-06')).toMatchObject({
      passe: true,
      tresorerieMinCents: eur(1000),
    });
  });

  it('ne propose que les mois où tous les versements tiennent dans l’année', () => {
    const p = placer([1000, 1000, 1000]);
    expect(p.candidats.map((c) => c.moisPremier)).toEqual(
      Array.from({ length: 10 }, (_, i) => mois(i + 1)),
    );
    expect(
      placer(Array.from({ length: 12 }, () => 100)).candidats.map((c) => c.moisPremier),
    ).toEqual(['2027-01']);
  });

  it('sans trésorerie de départ, aucun verdict : on n’invente pas un solde', () => {
    const p = placer([2500], { courbe: Array(12).fill(null) });
    expect(p).toMatchObject({ tresorerieConnue: false, candidats: [], premierMoisQuiPasse: null });
  });

  it('sans seuil réglé en montant, le zéro sert de seuil et le dit', () => {
    const p = placer([2500], { seuil: null });
    expect(p).toMatchObject({ seuilCents: 0, seuilParDefaut: true });
    // Au zéro, juin ne passe pas (2 000 − 2 500 = −500), juillet passe (3 000 − 2 500 = 500).
    expect(p.premierMoisQuiPasse).toBe('2027-07');
    expect(placer([2500]).seuilParDefaut).toBe(false);
  });

  it('un seuil déjà franchi sans la dépense : aucun mois ne passe, et le dit', () => {
    const p = placer([100], { seuil: 1500 });
    expect(p.baseSousSeuilEn).toBe('2027-05');
    expect(p.premierMoisQuiPasse).toBeNull();
    expect(p.candidats.every((c) => !c.passe)).toBe(true);
  });

  it('sans creux sous le seuil, la base ne signale rien', () => {
    expect(placer([100]).baseSousSeuilEn).toBeNull();
  });

  it('une dépense qui ne passe nulle part laisse le premier mois qui passe vide', () => {
    expect(placer([50_000]).premierMoisQuiPasse).toBeNull();
  });
});
