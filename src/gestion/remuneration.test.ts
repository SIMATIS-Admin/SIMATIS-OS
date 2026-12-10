import { describe, expect, it } from 'vitest';
import {
  cotisationsDuMois,
  cotisationsPourNet,
  decomposer,
  mouvementsRemuneration,
  netDuMois,
  REMUNERATION_PAR_DEFAUT,
  remunerationSchema,
  type Remuneration,
} from './remuneration.js';

const r = (o: Partial<Remuneration> = {}): Remuneration => ({
  actif: true,
  netMensuelCents: 150_000,
  tauxCotisations: 45,
  minimumAnnuelCents: 120_000,
  paliers: [],
  ...o,
});
const p = { soldeDate: null, aujourdhui: '2027-01-12', fin: '2027-02-28' };

describe('cotisationsDuMois et decomposer', () => {
  it('applique le taux au net : cotisations et coût pour la société', () => {
    expect(cotisationsDuMois(r(), '2027-01')).toBe(67_500);
    expect(decomposer(r(), '2027-01')).toEqual({
      netCents: 150_000,
      urssafCents: 67_500,
      coutCents: 217_500,
    });
  });

  it('à 0 € de net, les cotisations valent le minimum annuel divisé par douze', () => {
    expect(cotisationsDuMois(r({ netMensuelCents: 0 }), '2027-01')).toBe(10_000);
  });

  it('quand le taux donne moins que le minimum, le minimum s’applique', () => {
    expect(cotisationsDuMois(r({ netMensuelCents: 20_000 }), '2027-01')).toBe(10_000);
  });
});

describe('cotisationsPourNet', () => {
  it('essaie un net que la rémunération enregistrée ne porte pas', () => {
    expect(cotisationsPourNet(r(), 300_000)).toBe(135_000);
    expect(cotisationsPourNet({ tauxCotisations: 50, minimumAnnuelCents: 120_000 }, 0)).toBe(
      10_000,
    );
  });
});

describe('netDuMois', () => {
  it('suit le dernier palier échu, sinon le net de base', () => {
    const avecPalier = r({ paliers: [{ depuis: '2027-03', netMensuelCents: 200_000 }] });
    expect(netDuMois(avecPalier, '2027-02')).toBe(150_000);
    expect(netDuMois(avecPalier, '2027-03')).toBe(200_000);
    expect(netDuMois(avecPalier, '2027-09')).toBe(200_000);
  });

  it('retient le palier le plus récent même rangé dans le désordre', () => {
    const desordre = r({
      paliers: [
        { depuis: '2027-06', netMensuelCents: 300_000 },
        { depuis: '2027-03', netMensuelCents: 200_000 },
      ],
    });
    expect(netDuMois(desordre, '2027-04')).toBe(200_000);
    expect(netDuMois(desordre, '2027-07')).toBe(300_000);
  });
});

describe('mouvementsRemuneration', () => {
  it('net en fin de mois, cotisations le 15 du mois suivant, rien dans le passé', () => {
    const m = mouvementsRemuneration(r(), p);
    expect(m.map((x) => [x.date, x.montantCents])).toEqual([
      // Cotisations de décembre, encore à payer le 15 janvier.
      ['2027-01-15', 67_500],
      ['2027-01-31', 150_000],
      ['2027-02-15', 67_500],
      ['2027-02-28', 150_000],
    ]);
    expect(m.every((x) => x.sens === 'sortie' && x.estime)).toBe(true);
  });

  it('un palier change le net des mois concernés et les cotisations du mois d’après', () => {
    const m = mouvementsRemuneration(
      r({ paliers: [{ depuis: '2027-02', netMensuelCents: 200_000 }] }),
      p,
    );
    expect(m.map((x) => [x.date, x.montantCents])).toEqual([
      ['2027-01-15', 67_500],
      ['2027-01-31', 150_000],
      ['2027-02-15', 67_500],
      ['2027-02-28', 200_000],
    ]);
  });

  it('inactive : rien', () => {
    expect(mouvementsRemuneration(r({ actif: false }), p)).toEqual([]);
  });

  it('avec un solde, ne projette que ce qui suit sa date', () => {
    const m = mouvementsRemuneration(r(), { ...p, soldeDate: '2027-01-20' });
    expect(m[0]!.date).toBe('2027-01-31');
  });
});

describe('remunerationSchema', () => {
  it('accepte la proposition par défaut', () => {
    expect(remunerationSchema.safeParse(REMUNERATION_PAR_DEFAUT).success).toBe(true);
  });

  it('refuse un taux au-delà de 100 %, un net négatif et un palier mal formé', () => {
    expect(remunerationSchema.safeParse(r({ tauxCotisations: 120 })).success).toBe(false);
    expect(remunerationSchema.safeParse(r({ netMensuelCents: -1 })).success).toBe(false);
    expect(
      remunerationSchema.safeParse(r({ paliers: [{ depuis: '2027-13', netMensuelCents: 1 }] }))
        .success,
    ).toBe(false);
  });

  it('refuse l’ancien format salarié', () => {
    expect(
      remunerationSchema.safeParse({
        actif: true,
        base: 'net',
        montantCents: 320_000,
        tauxSalarial: 20,
        tauxPatronal: 40,
        periodicite: 'mensuelle',
      }).success,
    ).toBe(false);
  });
});
