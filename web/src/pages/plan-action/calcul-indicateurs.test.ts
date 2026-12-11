import { describe, expect, it } from 'vitest';
import { courbe, libellePeriode, texteTendance, texteValeur } from './calcul-indicateurs.js';

describe('Indicateurs : affichage', () => {
  it('écrit une valeur avec son unité, à la française', () => {
    expect(texteValeur(12, 'nombre')).toBe('12');
    expect(texteValeur(12.5, 'pourcent')).toBe('12,5 %');
    expect(texteValeur(15000, 'euros')).toBe('15 000 €');
    expect(texteValeur(null, 'nombre')).toBe('—');
  });

  it('nomme la période selon la fréquence', () => {
    expect(libellePeriode('2027-03-01', 'mois')).toBe('mars 2027');
    expect(libellePeriode('2027-03-01', 'semaine')).toBe('semaine du 01/03/2027');
    expect(libellePeriode('2027-04-01', 'trimestre')).toBe('T2 2027');
    expect(libellePeriode('2027-10-01', 'trimestre')).toBe('T4 2027');
  });

  it('dit la tendance et si elle va dans le bon sens', () => {
    expect(texteTendance('hausse', true)).toEqual({ texte: 'En hausse', ton: 'bon' });
    expect(texteTendance('baisse', false)).toEqual({ texte: 'En baisse', ton: 'mauvais' });
    expect(texteTendance('baisse', true)).toEqual({ texte: 'En baisse', ton: 'bon' });
    expect(texteTendance('stable', null)).toEqual({ texte: 'Stable', ton: 'neutre' });
    expect(texteTendance(null, null)).toBeNull();
  });

  it('place les relevés et la cible sur une même échelle, la valeur la plus haute en haut', () => {
    const c = courbe(
      [
        { periode: '2027-01-01', valeur: 0, origine: 'auto' },
        { periode: '2027-02-01', valeur: 10, origine: 'manuel' },
      ],
      20,
      { largeur: 200, hauteur: 100, marge: 10 },
    );
    expect(c.points).toEqual([
      { x: 10, y: 90, manuel: false },
      { x: 190, y: 50, manuel: true },
    ]);
    expect(c.yCible).toBe(10);
  });

  it('un seul relevé se place au centre ; sans relevé ni cible, rien à tracer', () => {
    const un = courbe([{ periode: '2027-01-01', valeur: 5, origine: 'auto' }], null, {
      largeur: 200,
      hauteur: 100,
      marge: 10,
    });
    expect(un.points).toEqual([{ x: 100, y: 50, manuel: false }]);
    expect(un.yCible).toBeNull();
    expect(courbe([], null, { largeur: 200, hauteur: 100, marge: 10 }).points).toEqual([]);
  });

  it('des relevés tous égaux ne divisent pas par zéro', () => {
    const c = courbe(
      [
        { periode: '2027-01-01', valeur: 3, origine: 'auto' },
        { periode: '2027-02-01', valeur: 3, origine: 'auto' },
      ],
      null,
      { largeur: 200, hauteur: 100, marge: 10 },
    );
    expect(c.points.every((p) => Number.isFinite(p.y))).toBe(true);
  });
});
