// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { agendaFictif, BOREAL, ficheDe, MARC, PIERRE } from './essais.js';
import {
  agendasPossibles,
  changements,
  nouvelleSaisie,
  saisieDe,
  texteDe,
  versEvenement,
} from './saisie.js';

const neuve = nouvelleSaisie('rdv', { jour: '2027-01-06', de: 660 });

describe('Le formulaire d’un rendez-vous', () => {
  it('se traduit en instants, ou en dates pour des journées entières', () => {
    expect(versEvenement(neuve)).toMatchObject({
      titre: 'Rendez-vous',
      debut: '2027-01-06T10:00:00.000Z',
      fin: '2027-01-06T11:00:00.000Z',
      lieu: null,
      occupe: true,
      rappelMin: 30,
    });
    const conge = { ...neuve, journee: true, jourFin: '2027-01-08' };
    expect(versEvenement(conge)).toMatchObject({ debut: '2027-01-06', fin: '2027-01-09' });
    // Une fin restée avant le début : ce jour-là seulement.
    expect(versEvenement({ ...conge, jourFin: '2027-01-02' }).fin).toBe('2027-01-07');
    expect(
      versEvenement(nouvelleSaisie('creneau', { jour: neuve.jour, de: neuve.de })),
    ).toMatchObject({
      titre: 'Créneau réservé',
      occupe: false,
      rappelMin: null,
    });
  });

  it('la nuit du changement d’heure, une heure reste une heure', () => {
    const s = versEvenement({ ...neuve, jour: '2027-03-28', de: 90 });
    expect(Date.parse(s.fin) - Date.parse(s.debut)).toBe(3_600_000);
  });

  it('n’envoie que ce qui a changé, l’horaire toujours entier', () => {
    const f = ficheDe(BOREAL, {
      rappelMin: 10,
      participants: [{ adresse: 'c@boreal.example', nom: null, reponse: 'oui', contact: null }],
    });
    const s = saisieDe(f);
    expect(changements(s, s)).toEqual({});
    expect(changements(s, { ...s, lieu: ' Bureau ' })).toEqual({ lieu: 'Bureau' });
    expect(changements(s, { ...s, duree: 90 })).toEqual({
      debut: BOREAL.debut,
      fin: '2027-01-06T11:30:00.000Z',
      journee: false,
    });
    expect(changements(s, { ...s, invites: [] })).toEqual({ invites: [] });
  });

  it('la description de Google se lit sans ses balises', () => {
    expect(texteDe('<p>Ordre du jour</p>1 &amp; 2<br>Fin')).toBe('Ordre du jour\n1 & 2\nFin');
    expect(texteDe('a < b')).toBe('a < b');
    const s = saisieDe(ficheDe(BOREAL, { description: '<b>Gras</b>' }));
    expect(changements(s, { ...s, lieu: 'Ici' })).toEqual({ lieu: 'Ici' });
  });

  it('agendas proposés : ceux qui s’écrivent, le principal d’abord', () => {
    const salle = agendaFictif('salle', { sorte: 'os', genre: 'salle' });
    const lu = { ...PIERRE, droits: 'lecture' as const };
    expect(agendasPossibles([lu, salle, MARC]).map((a) => a.id)).toEqual(['marc', 'salle']);
  });
});
