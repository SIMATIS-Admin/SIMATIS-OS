import { describe, expect, it } from 'vitest';
import { lireTitre, nommerRdv } from './nomenclature.js';

describe('nommerRdv', () => {
  const base = { lettre: 'V' as const, entreprise: 'Atelier Fictif', hote: 'SIMATIS' };

  it('assemble V, l’entreprise, l’hôte et le motif', () => {
    expect(nommerRdv({ ...base, motif: 'Restitution' })).toBe(
      'V - Atelier Fictif x SIMATIS - Restitution',
    );
  });

  it('omet le motif absent, nul ou blanc', () => {
    const attendu = 'V - Atelier Fictif x SIMATIS';
    expect(nommerRdv(base)).toBe(attendu);
    expect(nommerRdv({ ...base, motif: null })).toBe(attendu);
    expect(nommerRdv({ ...base, motif: '  ' })).toBe(attendu);
  });

  it('ramène les espaces multiples à un seul', () => {
    expect(nommerRdv({ ...base, entreprise: '  Atelier   Fictif ' })).toBe(
      'V - Atelier Fictif x SIMATIS',
    );
  });

  it('sur place et par téléphone, la lettre change', () => {
    expect(nommerRdv({ ...base, lettre: 'P' })).toBe('P - Atelier Fictif x SIMATIS');
    expect(nommerRdv({ ...base, lettre: 'T', motif: 'Relance' })).toBe(
      'T - Atelier Fictif x SIMATIS - Relance',
    );
  });

  it('refuse une entreprise vide', () => {
    expect(() => nommerRdv({ ...base, entreprise: '   ' })).toThrow();
  });
});

describe('Lire un titre d’agenda', () => {
  it.each([
    ['V - Acme x Marc - Point d’étape', { client: 'Acme', motif: 'Point d’étape' }],
    ['P - Bois Fictif x SIMATIS', { client: 'Bois Fictif', motif: null }],
    ['T - Bois Fictif x SIMATIS', { client: 'Bois Fictif', motif: null }],
    ['B - Bois Fictif x SIMATIS - Bilan', { client: 'Bois Fictif', motif: 'Bilan' }],
    ['v -  Acme & Fils  X Marc -  Un - deux ', { client: 'Acme & Fils', motif: 'Un - deux' }],
    [
      nommerRdv({ lettre: 'V', entreprise: 'Acme', hote: 'Marc', motif: null }),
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
