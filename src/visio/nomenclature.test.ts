import { describe, expect, it } from 'vitest';
import { lireTitre, titreVisio } from './nomenclature.js';

describe('titreVisio', () => {
  const base = { entreprise: 'Atelier Fictif', hote: 'Simatis' };

  it('assemble V, l’entreprise, l’hôte et le motif', () => {
    expect(titreVisio({ ...base, motif: 'Restitution' })).toBe(
      'V - Atelier Fictif x Simatis - Restitution',
    );
  });

  it('omet le motif absent, nul ou blanc', () => {
    const attendu = 'V - Atelier Fictif x Simatis';
    expect(titreVisio(base)).toBe(attendu);
    expect(titreVisio({ ...base, motif: null })).toBe(attendu);
    expect(titreVisio({ ...base, motif: '  ' })).toBe(attendu);
  });

  it('ramène les espaces multiples à un seul', () => {
    expect(titreVisio({ ...base, entreprise: '  Atelier   Fictif ' })).toBe(
      'V - Atelier Fictif x Simatis',
    );
  });

  it('refuse une entreprise vide', () => {
    expect(() => titreVisio({ ...base, entreprise: '   ' })).toThrow();
  });
});

describe('Lire un titre d’agenda', () => {
  it.each([
    ['V - Acme x Marc - Point d’étape', { client: 'Acme', motif: 'Point d’étape' }],
    ['P - Bois Fictif x SIMATIS', { client: 'Bois Fictif', motif: null }],
    ['v -  Acme & Fils  X Marc -  Un - deux ', { client: 'Acme & Fils', motif: 'Un - deux' }],
    [
      titreVisio({ entreprise: 'Acme', hote: 'Marc', motif: null }),
      { client: 'Acme', motif: null },
    ],
  ])('%s', (titre, lu) => {
    expect(lireTitre(titre)).toEqual(lu);
  });
  it.each(['Dentiste', 'B - Marc', 'V - Marc', 'Rexel - Point', 'V - x Marc'])(
    '%s : pas un rendez-vous client',
    (titre) => {
      expect(lireTitre(titre)).toBeNull();
    },
  );
});
