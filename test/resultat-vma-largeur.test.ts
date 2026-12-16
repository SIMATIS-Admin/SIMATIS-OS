import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// La mise en page ne se mesure pas dans jsdom : on vérifie les règles qui l'ont cassée une fois
// (résultat du Test de VMA réduit à un mot par ligne dans la page Résultat complet).
const css = readFileSync(new URL('../web/src/diagnostics.css', import.meta.url), 'utf8');
const regle = (selecteur: string) => {
  const i = css.indexOf(`\n${selecteur} {`);
  expect(i, `règle ${selecteur} absente`).toBeGreaterThanOrEqual(0);
  return css.slice(i, css.indexOf('}', i));
};

describe('largeur du résultat du Test de VMA (méthode 3.3)', () => {
  it('occupe toute la largeur de la page Résultat complet', () => {
    expect(regle('.rc > .rs-grille')).toMatch(/grid-column:\s*1\s*\/\s*-1/);
  });

  it('passe la préparation sous le résultat quand la place manque', () => {
    expect(regle('.rs-grille')).toMatch(/flex-wrap:\s*wrap/);
    expect(regle('.rs-grille > :first-child')).toMatch(/min-width:\s*0/);
  });
});
