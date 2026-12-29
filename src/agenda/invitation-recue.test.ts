import { describe, expect, it } from 'vitest';
import { lireIcs, lireInvitation, repondreIcs, reponseIcs } from './ical.js';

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
  it('l’organisateur, compté parmi les invités sans son nom, le garde', () => {
    const lui = 'ATTENDEE;CN=claire@boreal.example;PARTSTAT=ACCEPTED:mailto:claire@boreal.example';
    expect(lire(fichier('REQUEST', ...champs, lui))?.evenement?.invites).toEqual([
      { adresse: 'claire@boreal.example', nom: 'Claire Dumont', reponse: 'oui' },
    ]);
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

describe('Répondre à une invitation reçue', () => {
  const recue = (...plus: string[]) =>
    fichier(
      'REQUEST',
      'DTSTART;TZID=Romance Standard Time:20270107T090000',
      'DTEND;TZID=Romance Standard Time:20270107T100000',
      'SUMMARY:Point fictif',
      'ORGANIZER;CN=Claire:mailto:claire@boreal.example',
      'ATTENDEE;PARTSTAT=NEEDS-ACTION;RSVP=TRUE;CN=Marc:mailto:Marc@simatis.example',
      'ATTENDEE;PARTSTAT=ACCEPTED:mailto:hugo@verdance.example',
      ...plus,
      'BEGIN:VALARM',
      'ACTION:DISPLAY',
      'TRIGGER:-PT5M',
      'END:VALARM',
    );
  const serie = (n: number, ...plus: string[]) =>
    recue('RRULE:FREQ=WEEKLY;COUNT=3', `SEQUENCE:${n}`, ...plus);
  const deplacee = (n: number) =>
    recue('RECURRENCE-ID;TZID=Romance Standard Time:20270114T090000', `SEQUENCE:${n}`)
      .replace(
        'DTSTART;TZID=Romance Standard Time:20270107T09',
        'DTSTART;TZID=Romance Standard Time:20270115T09',
      )
      .replace(
        'DTEND;TZID=Romance Standard Time:20270107T10',
        'DTEND;TZID=Romance Standard Time:20270115T10',
      );
  const dansLAgenda = (ics: string) =>
    lireIcs(ics, {
      du: new Date('2027-01-01T00:00:00Z'),
      au: new Date('2027-02-28T00:00:00Z'),
      moi: MOI,
      cle: 'c',
      version: '',
    });

  it('dans l’agenda : l’événement de l’organisateur, avec ma réponse, sans son rappel', () => {
    const ics = repondreIcs(recue(), null, MOI, 'oui');
    expect(ics).not.toMatch(/METHOD|VALARM|RSVP/);
    expect(dansLAgenda(ics)).toMatchObject([
      {
        uid: 'u-1',
        titre: 'Point fictif',
        debut: new Date('2027-01-07T08:00:00Z'),
        organisateur: 'claire@boreal.example',
        maReponse: 'oui',
        invites: [{ adresse: 'claire@boreal.example' }, { adresse: 'hugo@verdance.example' }],
      },
    ]);
    // Changer d'avis ne touche pas au reste.
    const non = repondreIcs(recue(), ics, MOI, 'non');
    expect(dansLAgenda(non)).toMatchObject([{ maReponse: 'non', titre: 'Point fictif' }]);
  });

  it('invité par une autre adresse que la mienne : ma réponse s’ajoute', () => {
    const ics = repondreIcs(recue().replace('Marc@simatis', 'equipe@simatis'), null, MOI, 'oui');
    expect(dansLAgenda(ics)[0]!.maReponse).toBe('oui');
  });

  it('déplacé par l’organisateur : le nouvel horaire, avec mon rappel et ma fiche', () => {
    const deja = repondreIcs(recue('SEQUENCE:1'), null, MOI, 'oui').replace(
      'END:VEVENT',
      'X-SIMATIS-OS:os:1\r\nBEGIN:VALARM\r\nACTION:DISPLAY\r\nTRIGGER:-PT30M\r\nEND:VALARM\r\nEND:VEVENT',
    );
    const suite = recue('SEQUENCE:2').replaceAll('20270107T', '20270108T');
    expect(dansLAgenda(repondreIcs(suite, deja, MOI, 'peut_etre'))).toMatchObject([
      {
        debut: new Date('2027-01-08T08:00:00Z'),
        maReponse: 'peut_etre',
        rappelMin: 30,
        idOs: 'os:1',
      },
    ]);
    // Un vieux mail rouvert ne ramène pas l'ancien horaire.
    expect(dansLAgenda(repondreIcs(recue('SEQUENCE:0'), deja, MOI, 'non'))).toMatchObject([
      { debut: new Date('2027-01-07T08:00:00Z'), maReponse: 'non' },
    ]);
  });

  it('une seule date d’une série : les autres ne bougent pas', () => {
    const deja = repondreIcs(serie(1), null, MOI, 'oui');
    const jours = (ics: string) =>
      dansLAgenda(ics).map((e) => [e.debut.toISOString().slice(0, 10), e.maReponse]);
    expect(jours(deja)).toEqual([
      ['2027-01-07', 'oui'],
      ['2027-01-14', 'oui'],
      ['2027-01-21', 'oui'],
    ]);
    const apres = repondreIcs(deplacee(2), deja, MOI, 'non');
    expect(jours(apres)).toEqual([
      ['2027-01-07', 'oui'],
      ['2027-01-15', 'non'],
      ['2027-01-21', 'oui'],
    ]);
    // Toute la série redonnée par l'organisateur : la date à part disparaît.
    expect(jours(repondreIcs(serie(3), apres, MOI, 'oui'))).toHaveLength(3);
    expect(jours(repondreIcs(serie(3), apres, MOI, 'oui'))[1]).toEqual(['2027-01-14', 'oui']);
    // La série inconnue de l'agenda : la date reçue, seule.
    expect(jours(repondreIcs(deplacee(2), null, MOI, 'oui'))).toEqual([['2027-01-15', 'oui']]);
  });

  it('un fichier qui en apporte un autre, ou se dit déjà relié à une fiche : rien de tout ça', () => {
    const autre = [
      'BEGIN:VEVENT',
      'UID:u-2',
      'DTSTART:20270108T080000Z',
      'SUMMARY:Glissé là',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n');
    const recu = recue('X-SIMATIS-OS:os:9').replace('END:VCALENDAR', autre);
    expect(dansLAgenda(repondreIcs(recu, null, MOI, 'oui'))).toMatchObject([
      { uid: 'u-1', idOs: null },
    ]);
    const deja = repondreIcs(recue(), null, MOI, 'oui');
    expect(dansLAgenda(repondreIcs(recu, deja, MOI, 'non'))).toMatchObject([
      { uid: 'u-1', idOs: null, maReponse: 'non' },
    ]);
  });

  it('à l’organisateur : ma réponse seule, que sa messagerie sait lire', () => {
    const le = new Date('2027-01-04T10:15:00Z');
    const ics = reponseIcs(recue('SEQUENCE:4', 'DESCRIPTION:Privé'), MOI, 'peut_etre', le);
    expect(ics).toContain('METHOD:REPLY');
    expect(ics).toContain('SEQUENCE:4');
    expect(ics).toContain('ORGANIZER;CN=Claire:mailto:claire@boreal.example');
    expect(ics).not.toMatch(/VALARM|DESCRIPTION|hugo@/);
    expect(lireInvitation(ics, [])).toMatchObject({
      methode: 'REPLY',
      uid: 'u-1',
      debut: new Date('2027-01-07T08:00:00Z'),
      reponse: { adresse: 'marc@simatis.example', reponse: 'peut_etre', le },
    });
    expect(lireInvitation(reponseIcs(deplacee(2), MOI, 'non', le), [])).toMatchObject({
      occurrence: '2027-01-14T08:00:00.000Z',
      reponse: { reponse: 'non' },
    });
  });
});
