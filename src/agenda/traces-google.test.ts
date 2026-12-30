import { describe, expect, it } from 'vitest';
import { estMeet, sansBlocMeet, sansInvitesGoogle } from './traces-google.js';

const BORD = '-::~:~::~:~:~:~:~:~:~:~:~:~:~::~:~::-';
const BLOC = `${BORD}\nJoin with Google Meet: https://meet.google.com/abc-defg-hij\nOr dial: (FR) +33 1 00 00 00 00 PIN: 000#\n\nPlease do not edit this section.\n${BORD}`;

describe('Les traces de Google dans une description', () => {
  it('retire la liste des invités, garde le reste', () => {
    expect(sansInvitesGoogle('Invités (copie Google) : lea@acme.example, x@acme.example')).toBe(
      null,
    );
    expect(sansInvitesGoogle('Ordre du jour\nInvités (copie Google) : lea@acme.example')).toBe(
      'Ordre du jour',
    );
    expect(sansInvitesGoogle('Invités : Léa')).toBe('Invités : Léa');
    expect(sansInvitesGoogle(null)).toBeNull();
  });

  it('retire le bloc de Google Meet, pas ce que Marc a écrit autour', () => {
    expect(sansBlocMeet(BLOC)).toBeNull();
    expect(sansBlocMeet(`Ordre du jour\n\n${BLOC}\n\nÀ préparer`)).toBe(
      'Ordre du jour\n\nÀ préparer',
    );
    expect(sansBlocMeet('Voir https://meet.google.com/abc')).toBe(
      'Voir https://meet.google.com/abc',
    );
  });

  it('reconnaît un lien Google Meet', () => {
    expect(estMeet('https://meet.google.com/abc-defg-hij')).toBe(true);
    expect(estMeet('https://kmeet.infomaniak.com/x')).toBe(false);
    expect(estMeet(null)).toBe(false);
  });
});
