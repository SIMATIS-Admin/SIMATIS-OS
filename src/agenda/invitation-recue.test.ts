import { describe, expect, it } from 'vitest';
import { lireInvitation } from './ical.js';

const MOI = ['marc@simatis.example'];
const fichier = (methode: string, ...lignes: string[]) =>
  [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    ...(methode ? [`METHOD:${methode}`] : []),
    'BEGIN:VEVENT',
    'UID:u-1',
    ...lignes,
    'END:VEVENT',
    'END:VCALENDAR',
    '',
  ].join('\r\n');
const lire = (ics: string) => lireInvitation(ics, MOI);

describe('lireInvitation : une réponse', () => {
  it('de Gmail, l’heure en temps universel', () => {
    const lue = lire(
      fichier(
        'REPLY',
        'DTSTART:20270107T080000Z',
        'DTEND:20270107T090000Z',
        'DTSTAMP:20270104T101500Z',
        'ORGANIZER;CN=Marc:mailto:marc@simatis.example',
        'ATTENDEE;CUTYPE=INDIVIDUAL;ROLE=REQ-PARTICIPANT;PARTSTAT=ACCEPTED;CN=Claire',
        '  Dumont;X-NUM-GUESTS=0:mailto:Claire@boreal.example',
      ),
    );
    expect(lue).toMatchObject({
      methode: 'REPLY',
      uid: 'u-1',
      occurrence: '',
      organisateur: 'marc@simatis.example',
      debut: new Date('2027-01-07T08:00:00Z'),
      reponse: {
        adresse: 'claire@boreal.example',
        reponse: 'oui',
        le: new Date('2027-01-04T10:15:00Z'),
      },
    });
  });
  it('d’Outlook, avec son fuseau Windows, pour une seule date d’une série', () => {
    const lue = lire(
      fichier(
        'REPLY',
        'DTSTART;TZID=Romance Standard Time:20270114T100000',
        'RECURRENCE-ID;TZID=Romance Standard Time:20270114T090000',
        'DTSTAMP:20270104T101500Z',
        'ATTENDEE;PARTSTAT=TENTATIVE:MAILTO:hugo@verdance.example',
      ),
    );
    expect(lue).toMatchObject({
      occurrence: '2027-01-14T08:00:00.000Z',
      debut: new Date('2027-01-14T09:00:00Z'),
      reponse: { adresse: 'hugo@verdance.example', reponse: 'peut_etre' },
    });
  });
  it('d’Apple, un refus, sans date de réponse', () => {
    const lue = lire(
      fichier(
        'REPLY',
        'DTSTART;TZID=Europe/Paris:20270107T090000',
        'ATTENDEE;PARTSTAT=DECLINED:mailto:ines@atelier.example',
      ),
    );
    expect(lue?.reponse).toEqual({ adresse: 'ines@atelier.example', reponse: 'non', le: null });
  });
  it('sans personne ou sans réponse : ce n’en est pas une', () => {
    expect(lire(fichier('REPLY', 'DTSTART:20270107T080000Z'))).toBeNull();
    expect(
      lire(fichier('REPLY', 'ATTENDEE;PARTSTAT=NEEDS-ACTION:mailto:claire@boreal.example')),
    ).toBeNull();
  });
});

describe('lireInvitation : une invitation', () => {
  const champs = [
    'SUMMARY:Point trimestriel',
    'DTSTART;TZID=Europe/Paris:20270107T090000',
    'DTEND;TZID=Europe/Paris:20270107T100000',
    'LOCATION:https://teams.microsoft.com/l/meetup-join/abc',
    'ORGANIZER;CN=Claire Dumont:mailto:claire@boreal.example',
    'ATTENDEE;PARTSTAT=NEEDS-ACTION:mailto:marc@simatis.example',
  ];
  it('donne l’événement, l’organisateur et la place de Marc', () => {
    const lue = lire(fichier('REQUEST', ...champs));
    expect(lue).toMatchObject({
      methode: 'REQUEST',
      organisateur: 'claire@boreal.example',
      reponse: null,
      evenement: {
        titre: 'Point trimestriel',
        debut: new Date('2027-01-07T08:00:00Z'),
        fin: new Date('2027-01-07T09:00:00Z'),
        lienVisio: 'https://teams.microsoft.com/l/meetup-join/abc',
        maReponse: 'attente',
        invites: [{ adresse: 'claire@boreal.example', nom: 'Claire Dumont', reponse: 'oui' }],
      },
    });
  });
  it('d’une série : la première date et sa règle', () => {
    expect(lire(fichier('REQUEST', ...champs, 'RRULE:FREQ=WEEKLY'))?.evenement).toMatchObject({
      debut: new Date('2027-01-07T08:00:00Z'),
      regle: 'FREQ=WEEKLY',
    });
  });
  it('annulée par l’organisateur', () => {
    const lue = lire(fichier('CANCEL', ...champs, 'STATUS:CANCELLED'));
    expect(lue).toMatchObject({ methode: 'CANCEL', evenement: { titre: 'Point trimestriel' } });
  });
});

describe('lireInvitation : tout le reste', () => {
  it('un simple fichier d’agenda, une autre méthode ou un fichier abîmé ne disent rien', () => {
    const date = 'DTSTART:20270107T080000Z';
    expect(lire(fichier('', date))).toBeNull();
    expect(lire(fichier('PUBLISH', date))).toBeNull();
    expect(lire('<html>Votre session a expiré</html>')).toBeNull();
    expect(lire('')).toBeNull();
    // Une invitation sans date ne se range nulle part.
    expect(lire(fichier('REQUEST', 'SUMMARY:Sans date'))).toBeNull();
  });
});
