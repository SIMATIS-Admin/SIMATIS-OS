import { describe, expect, it } from 'vitest';
import { insererDictee } from './insertion.js';
describe('Insertion d’une dictée', () => {
  it('conserve le texte de part et d’autre du curseur', () => {
    expect(insererDictee('Avant après.', 5, 5, 'le texte dicté')).toEqual({
      valeur: 'Avant le texte dicté après.',
      curseur: 20,
    });
  });
  it('remplace uniquement la sélection, y compris après un emoji', () => {
    expect(insererDictee('👍 ancien texte.', 3, 9, 'nouveau')).toEqual({
      valeur: '👍 nouveau texte.',
      curseur: 10,
    });
  });
  it('garde la ponctuation et ignore une dictée vide', () => {
    expect(insererDictee('Bonjour.', 7, 7, 'à tous')).toEqual({
      valeur: 'Bonjour à tous.',
      curseur: 14,
    });
    expect(insererDictee('Déjà écrit', 3, 7, ' ')).toEqual({ valeur: 'Déjà écrit', curseur: 3 });
  });
});
