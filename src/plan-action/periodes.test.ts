import { describe, expect, it } from 'vitest';
import { debutPeriode, periodesJusqua, periodeSuivante } from './periodes.js';

describe('Plan d’action : périodes des indicateurs', () => {
  it('la semaine commence le lundi', () => {
    expect(debutPeriode('2027-03-03', 'semaine')).toBe('2027-03-01'); // mercredi
    expect(debutPeriode('2027-03-07', 'semaine')).toBe('2027-03-01'); // dimanche
    expect(debutPeriode('2027-03-01', 'semaine')).toBe('2027-03-01');
    expect(debutPeriode('2027-01-01', 'semaine')).toBe('2026-12-28'); // à cheval sur l’année
  });

  it('le mois commence le 1er, le trimestre en janvier, avril, juillet, octobre', () => {
    expect(debutPeriode('2027-02-17', 'mois')).toBe('2027-02-01');
    expect(debutPeriode('2027-02-17', 'trimestre')).toBe('2027-01-01');
    expect(debutPeriode('2027-05-31', 'trimestre')).toBe('2027-04-01');
    expect(debutPeriode('2027-12-31', 'trimestre')).toBe('2027-10-01');
  });

  it('la période suivante enjambe les fins d’année', () => {
    expect(periodeSuivante('2027-03-01', 'semaine')).toBe('2027-03-08');
    expect(periodeSuivante('2026-12-28', 'semaine')).toBe('2027-01-04');
    expect(periodeSuivante('2027-12-01', 'mois')).toBe('2028-01-01');
    expect(periodeSuivante('2027-10-01', 'trimestre')).toBe('2028-01-01');
  });

  it('liste les périodes de celle du premier jour à celle du dernier, bornes comprises', () => {
    expect(periodesJusqua('2027-01-20', '2027-04-02', 'mois')).toEqual([
      '2027-01-01',
      '2027-02-01',
      '2027-03-01',
      '2027-04-01',
    ]);
    expect(periodesJusqua('2027-03-03', '2027-03-04', 'semaine')).toEqual(['2027-03-01']);
  });

  it('ne remonte pas au-delà du maximum et ne liste rien avant le début', () => {
    expect(periodesJusqua('2000-01-01', '2027-04-02', 'mois', 3)).toEqual([
      '2027-02-01',
      '2027-03-01',
      '2027-04-01',
    ]);
    expect(periodesJusqua('2027-06-01', '2027-04-02', 'mois')).toEqual([]);
  });
});
