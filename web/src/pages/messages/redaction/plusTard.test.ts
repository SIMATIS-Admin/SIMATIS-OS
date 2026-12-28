import { describe, expect, it } from 'vitest';
import { moments } from './plusTard.js';

const noms = (d: Date) =>
  moments(d).map((m) => `${m.nom} ${m.le.getDate()}/${m.le.getMonth() + 1} ${m.le.getHours()}`);

describe('Envoyer plus tard', () => {
  it('propose ce soir, demain matin et lundi matin', () => {
    // Mardi 5 janvier 2027.
    expect(noms(new Date(2027, 0, 5, 10))).toEqual([
      'Ce soir 5/1 18',
      'Demain matin 6/1 8',
      'Lundi matin 11/1 8',
    ]);
  });
  it('ne propose ni une heure passée, ni deux fois la même', () => {
    expect(noms(new Date(2027, 0, 5, 17, 45))).toEqual([
      'Demain matin 6/1 8',
      'Lundi matin 11/1 8',
    ]);
    expect(noms(new Date(2027, 0, 10, 19))).toEqual(['Demain matin 11/1 8']);
    expect(noms(new Date(2027, 0, 11, 10))).toEqual([
      'Ce soir 11/1 18',
      'Demain matin 12/1 8',
      'Lundi matin 18/1 8',
    ]);
  });
});
