import { describe, expect, it } from 'vitest';
import type { Emplacement, UsageDossier } from '../types.js';
import { placer } from './placer.js';

const USAGES: Record<string, UsageDossier> = {
  INBOX: 'boite',
  Sent: 'envoyes',
  Trash: 'corbeille',
  Spam: 'spam',
  Archives: 'archives',
  Clients: 'libelle',
  Perso: 'libelle',
  'Tous les messages': 'aucun',
};

// Où vont les exemplaires d'un mail, écrit « d'où > vers où ».
const plan = (ou: string[], emplacements: Emplacement[], dossiers: string[] = []) =>
  placer(
    { emplacements, dossiers },
    ou.map((dossier, i) => ({ id: `${dossier}-${i}`, dossier })),
    (dossier) => USAGES[dossier]!,
  ).map(({ id, vers }) => `${id.split('-')[0]} > ${vers}`);

describe('Où ranger les exemplaires d’un mail', () => {
  it('ne bouge rien de ce qui est déjà à sa place', () => {
    expect(plan(['INBOX'], ['boite'])).toEqual([]);
    expect(plan(['INBOX', 'Clients'], ['boite'], ['Clients'])).toEqual([]);
    expect(plan(['Archives'], [])).toEqual([]);
    expect(plan(['Sent', 'Clients'], ['envoyes'], ['Clients'])).toEqual([]);
    // Un libellé que l'OS est seul à connaître.
    expect(plan(['INBOX'], ['boite'], ['Clients'])).toEqual([]);
    expect(plan(['Clients'], [], ['Clients', 'Perso'])).toEqual([]);
  });

  it('archive dans le dossier d’un libellé, sinon dans Archives', () => {
    expect(plan(['INBOX'], [])).toEqual(['INBOX > archives']);
    expect(plan(['INBOX'], [], ['Clients', 'Perso'])).toEqual(['INBOX > Clients']);
    expect(plan(['INBOX', 'Clients'], [], ['Clients', 'Perso'])).toEqual(['INBOX > Perso']);
    expect(plan(['INBOX', 'Clients'], [], ['Clients'])).toEqual(['INBOX > archives']);
    expect(plan(['INBOX', 'Sent'], ['envoyes'])).toEqual(['INBOX > archives']);
  });

  it('jette et écarte tous les exemplaires', () => {
    expect(plan(['INBOX', 'Clients', 'Tous les messages'], ['corbeille'], ['Clients'])).toEqual([
      'INBOX > corbeille',
      'Clients > corbeille',
      'Tous les messages > corbeille',
    ]);
    expect(plan(['INBOX', 'Trash'], ['spam'])).toEqual(['INBOX > spam', 'Trash > spam']);
  });

  it('ressort un seul exemplaire de la corbeille, les autres y restent', () => {
    expect(plan(['Trash', 'Trash', 'Trash'], ['boite'], ['Clients'])).toEqual(['Trash > boite']);
    expect(plan(['Trash'], ['envoyes'])).toEqual(['Trash > envoyes']);
    expect(plan(['Spam'], [], ['Perso'])).toEqual(['Spam > Perso']);
    expect(plan(['Trash'], [])).toEqual(['Trash > archives']);
  });

  it('remet dans la boîte depuis les archives, ou depuis un libellé', () => {
    expect(plan(['Archives'], ['boite'])).toEqual(['Archives > boite']);
    expect(plan(['Clients'], ['boite'], ['Clients'])).toEqual(['Clients > boite']);
    expect(plan(['Archives', 'Clients'], ['boite'], ['Clients'])).toEqual(['Archives > boite']);
    expect(plan(['Sent', 'Archives'], ['boite', 'envoyes'])).toEqual(['Archives > boite']);
  });

  it('suit un libellé posé ou retiré', () => {
    expect(plan(['Archives'], [], ['Clients'])).toEqual(['Archives > Clients']);
    expect(plan(['Clients'], [])).toEqual(['Clients > archives']);
    expect(plan(['Clients'], [], ['Perso'])).toEqual(['Clients > Perso']);
    expect(plan(['INBOX', 'Clients'], ['boite'])).toEqual(['Clients > archives']);
  });

  it('ne sort jamais un mail envoyé de ses mails envoyés', () => {
    expect(plan(['Sent'], ['envoyes', 'boite'])).toEqual([]);
    expect(plan(['Sent'], ['envoyes'], ['Clients'])).toEqual([]);
  });
});
