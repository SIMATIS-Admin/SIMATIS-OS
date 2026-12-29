import { describe, expect, it } from 'vitest';
import { feriesEntre, joursFeries } from './feries.js';

const jour = (annee: number, nom: string, am = false) =>
  joursFeries(annee, am).find((f) => f.nom === nom)?.jour;

describe('Jours fériés de France', () => {
  it.each([
    [2024, '2024-04-01', '2024-05-09', '2024-05-20'],
    [2025, '2025-04-21', '2025-05-29', '2025-06-09'],
    [2026, '2026-04-06', '2026-05-14', '2026-05-25'],
    [2027, '2027-03-29', '2027-05-06', '2027-05-17'],
    // Pâques au plus tard, puis au plus tôt.
    [2038, '2038-04-26', '2038-06-03', '2038-06-14'],
    [2008, '2008-03-24', '2008-05-01', '2008-05-12'],
  ])('%s : Pâques, Ascension, Pentecôte', (annee, paques, ascension, pentecote) => {
    expect(jour(annee, 'Lundi de Pâques')).toBe(paques);
    expect(jour(annee, 'Ascension')).toBe(ascension);
    expect(jour(annee, 'Lundi de Pentecôte')).toBe(pentecote);
  });

  it('onze jours, treize en Alsace-Moselle', () => {
    expect(joursFeries(2027)).toHaveLength(11);
    expect(joursFeries(2027, true)).toHaveLength(13);
    expect(jour(2027, 'Vendredi saint', true)).toBe('2027-03-26');
    expect(jour(2027, 'Vendredi saint')).toBeUndefined();
  });

  it('à cheval sur deux années', () => {
    expect(feriesEntre('2026-12-25', '2027-01-01', false).map((f) => f.nom)).toEqual([
      'Noël',
      'Jour de l’An',
    ]);
  });
});
