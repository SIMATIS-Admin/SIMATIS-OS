import { describe, expect, it } from 'vitest';
import { arrondir, insecable, raisonDe } from './outils.js';

describe('arrondir', () => {
  it.each([
    [8, 8],
    [19, 19],
    [24, 20],
    [76, 75],
  ])('%i minutes', (exactes, dites) => {
    expect(arrondir(exactes)).toBe(dites);
  });
});

describe('insecable', () => {
  it.each([
    ['1 h 10 devant vous', '1_h_10 devant vous'],
    ['relire, 10 min environ', 'relire, 10_min environ'],
    ['40 minutes, 5 relances', '40_minutes, 5 relances'],
    ['à 9 h', 'à 9_h'],
  ])('« %s »', (texte, attendu) => {
    expect(insecable(texte).replaceAll('\u00a0', '_')).toBe(attendu);
  });
});

describe('raisonDe', () => {
  it('garde une raison écrite pour le pilote, et traduit les pannes techniques', () => {
    expect(raisonDe(new Error('Cette tâche est déjà cochée.'))).toBe(
      'Cette tâche est déjà cochée.',
    );
    expect(raisonDe(new Error('Erreur 500 sur /api/i/essai/cockpit/jour?jour=2027-01-12'))).toBe(
      "L'OS a rencontré une erreur.",
    );
    expect(raisonDe(new TypeError('Failed to fetch'))).toBe(
      "L'OS ne répond pas : vérifiez votre connexion.",
    );
  });
});
