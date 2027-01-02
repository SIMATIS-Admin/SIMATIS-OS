import { describe, expect, it } from 'vitest';
import { couleursDesBoites } from './boites.js';
import { COULEURS } from './couleurs.js';
import { teinteLibelle } from './textes.js';

const PALETTE = COULEURS.flatMap((c) => (c.fond ? [teinteLibelle(c.fond)] : []));

describe('Couleur de chaque boîte', () => {
  it('garde celle que le client a déjà, assez foncée pour se lire', () => {
    const couleurs = couleursDesBoites([
      { slug: 'siege', voulue: '#41A594' },
      { slug: 'acme', voulue: '#9A7BE0' },
    ]);
    expect(couleurs.get('siege')).toBe(teinteLibelle('#41A594'));
    expect(couleurs.get('acme')).toBe(teinteLibelle('#9A7BE0'));
  });

  it('n’en donne jamais deux fois la même, ni celle qu’une autre demande', () => {
    const premiere = COULEURS[0]!.fond;
    const couleurs = couleursDesBoites([
      { slug: 'a', voulue: '#D9675B' },
      { slug: 'b', voulue: '#D9675B' },
      { slug: 'c', voulue: null },
      { slug: 'd', voulue: premiere },
    ]);
    expect(new Set(couleurs.values()).size).toBe(4);
    expect(couleurs.get('a')).toBe(teinteLibelle('#D9675B'));
    expect(couleurs.get('d')).toBe(PALETTE[0]);
    expect(couleurs.get('b')).toBe(PALETTE[1]);
    expect(couleurs.get('c')).toBe(PALETTE[2]);
  });

  it('remplace une couleur illisible par une de la palette', () => {
    expect(couleursDesBoites([{ slug: 'a', voulue: 'rouge' }]).get('a')).toBe(PALETTE[0]);
  });
});
