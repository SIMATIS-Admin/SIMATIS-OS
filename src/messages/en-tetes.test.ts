import { describe, expect, it } from 'vitest';
import { decoderEnTete, lireAdresses } from './en-tetes.js';

describe('En-têtes des mails', () => {
  it('sépare les adresses sans couper un nom à virgule', () => {
    expect(
      lireAdresses(
        '"Client, \\"Paul\\"" <Paul@client.example>, lea@client.example; Équipe <equipe@client.example>',
      ),
    ).toEqual([
      { nom: 'Client, "Paul"', adresse: 'paul@client.example' },
      { nom: null, adresse: 'lea@client.example' },
      { nom: 'Équipe', adresse: 'equipe@client.example' },
    ]);
  });

  it('ignore ce qui n’est pas une adresse et un nom qui la répète', () => {
    expect(lireAdresses(null)).toEqual([]);
    expect(lireAdresses('undisclosed-recipients:;')).toEqual([]);
    expect(lireAdresses('paul@client.example <paul@client.example>')).toEqual([
      { nom: null, adresse: 'paul@client.example' },
    ]);
  });

  it('décode un nom codé en plusieurs morceaux, même d’un jeu inconnu', () => {
    expect(decoderEnTete('=?utf-8?Q?R=C3=A9union?= =?utf-8?B?IGRlIGp1aW4=?=')).toBe(
      'Réunion de juin',
    );
    expect(decoderEnTete('=?jeu-inconnu?B?YWJj?= et suite')).toBe('abc et suite');
  });

  it('ne se bloque pas sur un en-tête fabriqué pour ralentir', () => {
    const debut = performance.now();
    lireAdresses('<'.repeat(200_000));
    lireAdresses('"'.repeat(199_999));
    lireAdresses('a<'.repeat(100_000));
    expect(performance.now() - debut).toBeLessThan(1500);
  });
});
