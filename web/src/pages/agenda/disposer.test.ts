import { describe, expect, it } from 'vitest';
import { disposer, type Bloc } from './disposer.js';

const b = (id: string, de: number, a: number, genre: Bloc['genre'] = 'pave'): Bloc => ({
  id,
  de: de * 60,
  a: a * 60,
  genre,
});
const places = (...blocs: Bloc[]) => Object.fromEntries(disposer(blocs));

describe('Placer les rendez-vous d’un jour', () => {
  it('ceux qui se chevauchent se partagent la largeur, les autres la gardent entière', () => {
    const p = places(b('a', 9, 11), b('b', 10, 12), b('c', 11, 12), b('d', 14, 15));
    expect([p.a, p.b, p.c].map((x) => [x!.colonne, x!.colonnes])).toEqual([
      [0, 2],
      [1, 2],
      [0, 2],
    ]);
    expect(p.d).toMatchObject({ colonne: 0, colonnes: 1 });
  });

  it('deux rendez-vous qui se suivent ne se gênent pas', () => {
    const p = places(b('a', 9, 10), b('b', 10, 11));
    expect([p.a!.colonnes, p.b!.colonnes]).toEqual([1, 1]);
  });

  it('un ruban ne prend de la place qu’à ses heures', () => {
    const p = places(b('a', 9, 10), b('b', 14, 15), b('p', 9, 12, 'ruban'), b('q', 9, 10, 'ruban'));
    expect([p.a!.rubans, p.b!.rubans]).toEqual([2, 0]);
    expect([p.p!.colonne, p.q!.colonne]).toEqual([0, 1]);
  });

  it('côte à côte, même marge', () => {
    const p = places(b('a', 9, 12), b('b', 9, 10), b('p', 11, 12, 'ruban'));
    expect([p.a!.rubans, p.b!.rubans]).toEqual([1, 1]);
  });

  it('un créneau réservé passe dessous sans rien prendre', () => {
    const p = places(b('fond', 9, 12, 'creneau'), b('a', 10, 11));
    expect(p.a).toMatchObject({ colonne: 0, colonnes: 1, rubans: 0 });
    expect(p.fond).toMatchObject({ colonne: 0, colonnes: 1 });
  });

  it('un rendez-vous de cinq minutes se lit, même en fin de journée', () => {
    const p = places(
      { id: 'a', de: 600, a: 605, genre: 'pave' },
      { id: 'b', de: 1435, a: 1440, genre: 'pave' },
    );
    expect(p.a).toMatchObject({ de: 600, a: 624 });
    expect(p.b).toMatchObject({ de: 1416, a: 1440 });
  });
});
