import { describe, expect, it } from 'vitest';
import {
  avancer,
  dureeDite,
  heureDite,
  instantDe,
  joursDe,
  jourDit,
  minutesDe,
  plusMois,
  titrePeriode,
} from './temps.js';

const net = (s: string) => s.replaceAll('\u00a0', ' ');

describe('Heures et dates de l’agenda', () => {
  it('à l’horloge de Paris, été comme hiver', () => {
    expect(minutesDe('2027-01-06T10:00:00Z')).toBe(11 * 60);
    expect(minutesDe('2027-07-06T10:30:00Z')).toBe(12 * 60 + 30);
    expect(instantDe('2027-01-06', 11 * 60)).toBe('2027-01-06T10:00:00.000Z');
    expect(instantDe('2027-07-06', 24 * 60 + 15)).toBe('2027-07-06T22:15:00.000Z');
  });

  it('se disent en français', () => {
    expect([9 * 60, 14 * 60 + 5, 0, 24 * 60].map((m) => net(heureDite(m)))).toEqual([
      '9 h',
      '14 h 05',
      '0 h',
      'minuit',
    ]);
    expect([45, 60, 90].map((m) => net(dureeDite(m)))).toEqual(['45 min', '1 h', '1 h 30']);
    expect(jourDit('2027-01-01')).toBe('vendredi 1er janvier');
    expect(jourDit('2027-01-11')).toBe('lundi 11 janvier');
  });

  it('titres', () => {
    const titre = (vue: 'jour' | 'semaine' | 'mois', jour: string) =>
      titrePeriode(vue, jour, '2027-01-06');
    expect(titre('semaine', '2027-01-06')).toBe('4 – 10 janvier 2027');
    expect(titre('semaine', '2027-01-01')).toBe('28 décembre 2026 – 3 janvier 2027');
    expect(titre('semaine', '2027-03-31')).toBe('29 mars – 4 avril 2027');
    expect(titre('semaine', '2027-02-03')).toBe('1er – 7 février 2027');
    expect(titre('jour', '2027-01-06')).toBe('Mercredi 6 janvier');
    expect(titre('jour', '2026-12-31')).toBe('Jeudi 31 décembre 2026');
    expect(titre('mois', '2027-01-06')).toBe('Janvier 2027');
  });

  it('périodes', () => {
    expect(joursDe('semaine', '2027-01-10')[0]).toBe('2027-01-04');
    const mois = joursDe('mois', '2027-01-31');
    expect([mois[0], mois.at(-1), mois.length]).toEqual(['2026-12-28', '2027-01-31', 35]);
    expect(joursDe('mois', '2027-05-12')).toHaveLength(42);
    expect(joursDe('mois', '2027-02-12')).toHaveLength(28);
    expect(plusMois('2027-01-31', 1)).toBe('2027-02-28');
    expect(plusMois('2027-01-31', -2)).toBe('2026-11-30');
    expect(avancer('semaine', '2027-01-06', -1)).toBe('2026-12-30');
  });
});
