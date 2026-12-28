import { describe, expect, it } from 'vitest';
import { lireSaisie, valable } from './adresses.js';

const seule = (adresse: string, nom: string | null = null) => ({ nom, adresse });

describe('Adresses saisies ou collées', () => {
  it.each([
    ['paul@acme.example', [seule('paul@acme.example')]],
    [' Paul@Acme.example , ', [seule('paul@acme.example')]],
    ['Paul Fictif <paul@acme.example>', [seule('paul@acme.example', 'Paul Fictif')]],
    [
      '"Fictif, Paul" <paul@acme.example>; lea@acme.example\nzoe@bati.example',
      [
        seule('paul@acme.example', 'Fictif, Paul'),
        seule('lea@acme.example'),
        seule('zoe@bati.example'),
      ],
    ],
    ['a@b.example c@d.example', [seule('a@b.example'), seule('c@d.example')]],
    ['paul', [seule('paul')]],
    ['mailto:paul@acme.example', [seule('paul@acme.example')]],
    ['  ;, ', []],
  ])('%s', (saisie, attendu) => {
    expect(lireSaisie(saisie)).toEqual(attendu);
  });

  it('reconnaît une adresse complète', () => {
    expect(['paul@acme.example', 'paul@acme', 'paul', 'a b@c.example'].map(valable)).toEqual([
      true,
      false,
      false,
      false,
    ]);
  });
});
