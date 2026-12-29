import { describe, expect, it } from 'vitest';
import { piecesDe, piecesLues, type Partie } from './mime.js';

const partie = (cle: string, type: string, plus: Partial<Partie> = {}): Partie => ({
  cle,
  type,
  nom: '',
  cid: null,
  taille: 10,
  parties: [],
  ...plus,
});
const mail = (...parties: Partie[]) => partie('', 'multipart/alternative', { parties });

describe('Une invitation dans un mail', () => {
  it('se garde même sans nom de fichier (Outlook)', () => {
    const recu = mail(partie('1', 'text/html'), partie('2', 'text/calendar'));
    expect(piecesLues(recu, '<p>Bonjour</p>')).toEqual([
      { cle: '2', nom: 'invitation.ics', type: 'text/calendar', taille: 10, cid: null },
    ]);
  });
  it('ne se garde pas deux fois quand elle est aussi jointe (Gmail)', () => {
    const jointe = partie('2', 'application/ics', { nom: 'invite.ics' });
    const recu = partie('', 'multipart/mixed', {
      parties: [mail(partie('1.1', 'text/plain'), partie('1.2', 'text/calendar')), jointe],
    });
    expect(piecesDe(recu).map((p) => p.cle)).toEqual(['2']);
  });
  it('laisse le texte du mail où il est', () => {
    expect(piecesDe(mail(partie('1', 'text/plain'), partie('2', 'text/html')))).toEqual([]);
  });
});
