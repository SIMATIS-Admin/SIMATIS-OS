import { describe, expect, it } from 'vitest';
import { lireDossier } from './miroir.js';
import { cheminsPour } from './pousser.js';

const lire = (path: string, specialUse = '') => lireDossier({ path, delimiter: '/', specialUse });

// Les dossiers tels qu'Infomaniak les donne après un import de Gmail.
describe('À quoi sert un dossier d’Infomaniak', () => {
  it.each([
    ['INBOX', 'boite'],
    ['Archives', 'archives'],
    ['[Gmail]/Tous les messages', 'aucun'],
    ['[Gmail]/Important', 'aucun'],
    ['[Gmail]/Suivis', 'aucun'],
    ['[Gmail]/Messages envoyés', 'envoyes'],
    ['[Gmail]/Brouillons', 'brouillons'],
    ['[Gmail]/Corbeille', 'corbeille'],
    ['[Gmail]/Spam', 'spam'],
    ['Clients/Ateliers fictifs', 'libelle'],
    // Où Infomaniak trie les publicités et les réseaux sociaux à leur arrivée.
    ['Promotions', 'boite'],
    ['SocialNetworks', 'boite'],
    // Un libellé du même mot reste un libellé.
    ['Clients/Promotions', 'libelle'],
    // Ses dossiers de service.
    ['.ik', 'aucun'],
    ['.ik/SnoozedMessages', 'aucun'],
    ['.ik/ScheduledDrafts', 'brouillons'],
  ])('%s : %s', (chemin, usage) => {
    expect(lire(chemin).usage).toBe(usage);
  });
});

it('propose un nom sans point au serveur qui n’en veut pas', () => {
  expect(cheminsPour('Clients/Société.fr', '/')).toEqual([
    'Clients/Société.fr',
    'Clients/Société_fr',
  ]);
  expect(cheminsPour('Clients/Société', '/', 'INBOX/')).toEqual(['INBOX/Clients/Société']);
  // Ici le point sépare déjà les dossiers.
  expect(cheminsPour('Clients/Société.fr', '.')).toEqual(['Clients.Société-fr']);
});
