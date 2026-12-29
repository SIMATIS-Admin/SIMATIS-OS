import { describe, expect, it } from 'vitest';
import { reunirNotes } from './reunir.js';

describe('Réunir des notes écrites à deux endroits', () => {
  it.each<[string, string[], string, string, string]>([
    ['rien n’a bougé sur le serveur', ['Ancien'], 'Ancien', 'Ancien, corrigé', 'Ancien, corrigé'],
    ['le serveur a déjà mon envoi', ['Ancien', 'Ancien un'], 'Ancien un', 'Ancien 2', 'Ancien 2'],
    ['mon texte contient déjà le sien', [''], 'Un', 'Un deux', 'Un deux'],
    ['chacun a continué', ['Ancien'], 'Ancien. Du Mac.', 'Ancien x', 'Ancien. Du Mac.\n\nx'],
    ['j’ai corrigé, il a continué', ['Ancien'], 'Ancien plus', 'Nouveau', 'Nouveau\n\nplus'],
    [
      'ma dernière ligne termine encore son texte',
      ['Moi'],
      'Lui\n\nMoi',
      'Moi, ici',
      'Lui\n\nMoi, ici',
    ],
    ['tout diffère', ['Ancien'], 'Du Mac', 'Du téléphone', 'Du Mac\n\nDu téléphone'],
    ['j’ai tout effacé, il n’a rien ajouté', ['Ancien'], 'Ancien', '', ''],
    ['j’ai tout effacé, il a continué', ['Ancien'], 'Ancien. Du Mac.', '', '. Du Mac.'],
  ])('%s', (_, connues, serveur, miennes, attendu) => {
    expect(reunirNotes(connues, serveur, miennes)).toBe(attendu);
  });
});
