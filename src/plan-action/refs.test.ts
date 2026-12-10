import { describe, expect, it } from 'vitest';
import { refSuivante } from './refs.js';

describe("Plan d'action : références automatiques", () => {
  it('commence à 1 dans un chantier vide', () => {
    expect(refSuivante('2', [])).toBe('2.1');
  });

  it('prend le plus grand suffixe plus un, pas le nombre de lignes', () => {
    expect(refSuivante('2', ['2.1', '2.2', '2.10'])).toBe('2.11');
  });

  it('ignore les sous-actions et les autres chantiers', () => {
    expect(refSuivante('2', ['2.1', '2.1.1', '3.4'])).toBe('2.2');
  });

  it("numérote une sous-action à partir de la référence de l'action parente", () => {
    expect(refSuivante('2.3', ['2.3.1'])).toBe('2.3.2');
  });

  it('ignore une référence saisie à la main et non numérique', () => {
    expect(refSuivante('2', ['2.a', '2.1'])).toBe('2.2');
  });

  it('ne confond pas le chantier 1 et le chantier 11', () => {
    expect(refSuivante('1', ['11.5', '1.2'])).toBe('1.3');
  });
});
