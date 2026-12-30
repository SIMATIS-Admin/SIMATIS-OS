import { describe, expect, it } from 'vitest';
import {
  ecrireIcs,
  invitation,
  lireIcs,
  modifierIcs,
  pourGoogle,
  repetitionDe,
  retirerOccurrence,
} from './ical.js';
import { GesteImpossible, IcsIllisible, type SaisieEvenement } from './types.js';

const MOI = ['marc@pilote.example'];
const lire = (ics: string, du = '2027-01-01', au = '2027-12-31') =>
  lireIcs(ics, {
    du: new Date(`${du}T00:00:00Z`),
    au: new Date(`${au}T00:00:00Z`),
    moi: MOI,
    cle: '/marc/1.ics',
    version: '"1"',
  });
const ics = (...lignes: string[]) =>
  [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Essai//FR',
    ...lignes.flatMap((l) => (l.startsWith('BEGIN') ? [l] : [l])),
    'END:VCALENDAR',
  ].join('\r\n');
const vevent = (...lignes: string[]) =>
  ics('BEGIN:VEVENT', 'UID:u1@essai', 'DTSTAMP:20270101T000000Z', ...lignes, 'END:VEVENT');
const iso = (e: { debut: Date; fin: Date }) => [e.debut.toISOString(), e.fin.toISOString()];

const saisie = (s: Partial<SaisieEvenement> = {}): SaisieEvenement => ({
  titre: 'Point d’étape',
  description: null,
  lieu: null,
  debut: '2027-01-05T09:00:00.000Z',
  fin: '2027-01-05T10:00:00.000Z',
  journee: false,
  repetition: null,
  invites: [],
  rappelMin: null,
  occupe: true,
  lienVisio: null,
  ...s,
});
const neuf = (s: Partial<SaisieEvenement> = {}, idOs: string | null = null) =>
  ecrireIcs('u1@essai', saisie(s), {
    organisateur: { adresse: 'marc@pilote.example', nom: 'Marc' },
    idOs,
    maintenant: new Date('2027-01-01T00:00:00Z'),
  });
const changer = (
  source: string,
  portee: Parameters<typeof modifierIcs>[1],
  s: Partial<SaisieEvenement>,
) => modifierIcs(source, portee, s, new Date('2027-01-02T00:00:00Z'));

describe('lireIcs', () => {
  it('lit un événement simple', () => {
    const [e, ...reste] = lire(
      vevent(
        'DTSTART;TZID=Europe/Paris:20270105T100000',
        'DTEND;TZID=Europe/Paris:20270105T113000',
        'SUMMARY:Visite\\, atelier',
        'DESCRIPTION:Ligne 1\\nLigne 2',
        'LOCATION:Valence',
        'ORGANIZER;CN=Marc:mailto:marc@pilote.example',
        'ATTENDEE;CN=Marc;PARTSTAT=ACCEPTED:mailto:marc@pilote.example',
        'ATTENDEE;CN=Zoé Fictive;PARTSTAT=TENTATIVE:MAILTO:Zoe@Acme.example',
        'ATTENDEE;CUTYPE=ROOM;CN=Salle:mailto:salle@acme.example',
        'BEGIN:VALARM',
        'ACTION:DISPLAY',
        'TRIGGER:-PT15M',
        'END:VALARM',
      ),
    );
    expect(reste).toEqual([]);
    expect(e).toMatchObject({
      cle: '/marc/1.ics',
      uid: 'u1@essai',
      occurrence: '',
      titre: 'Visite, atelier',
      description: 'Ligne 1\nLigne 2',
      lieu: 'Valence',
      journee: false,
      occupe: true,
      organisateur: 'marc@pilote.example',
      invites: [{ adresse: 'zoe@acme.example', nom: 'Zoé Fictive', reponse: 'peut_etre' }],
      maReponse: 'oui',
      rappelMin: 15,
      regle: null,
      version: '"1"',
    });
    expect(iso(e!)).toEqual(['2027-01-05T09:00:00.000Z', '2027-01-05T10:30:00.000Z']);
  });

  it('lit des journées entières, fin exclue', () => {
    const [e] = lire(vevent('DTSTART;VALUE=DATE:20270707', 'DTEND;VALUE=DATE:20270710'));
    expect(e).toMatchObject({ journee: true, titre: '' });
    expect(iso(e!)).toEqual(['2027-07-06T22:00:00.000Z', '2027-07-09T22:00:00.000Z']);
    const [seul] = lire(vevent('DTSTART;VALUE=DATE:20270707'));
    expect(iso(seul!)).toEqual(['2027-07-06T22:00:00.000Z', '2027-07-07T22:00:00.000Z']);
  });

  it('garde 9 h à Paris de part et d’autre du changement d’heure', () => {
    const lus = lire(
      vevent(
        'DTSTART;TZID=Europe/Paris:20270322T090000',
        'DURATION:PT1H',
        'RRULE:FREQ=WEEKLY;UNTIL=20270405T070000Z',
      ),
    );
    expect(lus.map((e) => e.debut.toISOString())).toEqual([
      '2027-03-22T08:00:00.000Z',
      '2027-03-29T07:00:00.000Z',
      '2027-04-05T07:00:00.000Z',
    ]);
    expect(lus.map((e) => e.occurrence)).toEqual(lus.map((e) => e.debut.toISOString()));
    expect(lus[0]!.regle).toContain('FREQ=WEEKLY');
  });

  it('retire les dates exclues et déplace une occurrence', () => {
    const lus = lire(
      ics(
        'BEGIN:VEVENT',
        'UID:u1@essai',
        'DTSTART;TZID=Europe/Paris:20270322T090000',
        'DTEND;TZID=Europe/Paris:20270322T100000',
        'RRULE:FREQ=WEEKLY;COUNT=4',
        'EXDATE;TZID=Europe/Paris:20270329T090000',
        'SUMMARY:Point',
        'END:VEVENT',
        'BEGIN:VEVENT',
        'UID:u1@essai',
        'RECURRENCE-ID;TZID=Europe/Paris:20270405T090000',
        'DTSTART;TZID=Europe/Paris:20270406T140000',
        'DTEND;TZID=Europe/Paris:20270406T150000',
        'SUMMARY:Point décalé',
        'END:VEVENT',
        'BEGIN:VEVENT',
        'UID:u1@essai',
        'RECURRENCE-ID;TZID=Europe/Paris:20270412T090000',
        'DTSTART;TZID=Europe/Paris:20270412T090000',
        'STATUS:CANCELLED',
        'END:VEVENT',
      ),
    );
    expect(lus.map((e) => [e.occurrence, e.debut.toISOString(), e.titre])).toEqual([
      ['2027-03-22T08:00:00.000Z', '2027-03-22T08:00:00.000Z', 'Point'],
      ['2027-04-05T07:00:00.000Z', '2027-04-06T12:00:00.000Z', 'Point décalé'],
    ]);
    expect(lus[1]!.regle).toContain('FREQ=WEEKLY');
  });

  it('garde une occurrence déplacée dans la période, même si sa date prévue n’y est pas', () => {
    const source = ics(
      'BEGIN:VEVENT',
      'UID:u1@essai',
      'DTSTART;TZID=Europe/Paris:20270322T090000',
      'RRULE:FREQ=WEEKLY;COUNT=2',
      'END:VEVENT',
      'BEGIN:VEVENT',
      'UID:u1@essai',
      'RECURRENCE-ID;TZID=Europe/Paris:20270329T090000',
      'DTSTART;TZID=Europe/Paris:20270610T090000',
      'END:VEVENT',
    );
    expect(lire(source, '2027-06-01').map((e) => e.debut.toISOString())).toEqual([
      '2027-06-10T07:00:00.000Z',
    ]);
  });

  it('s’arrête à la période demandée pour une série sans fin', () => {
    const lus = lire(
      vevent('DTSTART;VALUE=DATE:20200101', 'RRULE:FREQ=DAILY'),
      '2027-02-01',
      '2027-02-04',
    );
    expect(lus.map((e) => e.occurrence)).toEqual([
      '2027-02-01',
      '2027-02-02',
      '2027-02-03',
      '2027-02-04',
    ]);
  });

  it('ne rend jamais plus de 2 000 occurrences', () => {
    expect(
      lire(vevent('DTSTART:20270101T000000Z', 'DURATION:PT1M', 'RRULE:FREQ=MINUTELY')).length,
    ).toBe(2000);
  });

  it.each(['FREQ=DAILY;BYMONTH=2;BYMONTHDAY=30', 'FREQ=SECONDLY;BYMONTH=2;BYMONTHDAY=30'])(
    'une règle impossible (%s) ne bloque pas l’OS : reste la première date',
    (regle) => {
      const debut = performance.now();
      const lus = lire(vevent('DTSTART:20270105T100000Z', `RRULE:${regle}`));
      expect(lus.map((e) => e.debut.toISOString())).toEqual(['2027-01-05T10:00:00.000Z']);
      expect(performance.now() - debut).toBeLessThan(15_000);
    },
  );

  it('plusieurs jours avec des heures, ou jusqu’à minuit', () => {
    const [long] = lire(
      vevent(
        'DTSTART;TZID=Europe/Paris:20270105T180000',
        'DTEND;TZID=Europe/Paris:20270108T000000',
      ),
    );
    expect(iso(long!)).toEqual(['2027-01-05T17:00:00.000Z', '2027-01-07T23:00:00.000Z']);
    // Déjà commencé au début de la période : il y est. Fini juste avant : il n'y est pas.
    const source = vevent('DTSTART:20270105T100000Z', 'DTEND:20270108T000000Z');
    expect(lire(source, '2027-01-07')).toHaveLength(1);
    expect(lire(source, '2027-01-08')).toHaveLength(0);
  });

  it.each([
    ['fuseau de Windows', 'DTSTART;TZID=Romance Standard Time:20270105T100000'],
    ['fuseau inconnu', 'DTSTART;TZID=Ma Zone:20270105T100000'],
    ['fuseau préfixé', 'DTSTART;TZID=/exemple.org/2020/Europe/Paris:20270105T100000'],
    ['sans fuseau', 'DTSTART:20270105T100000'],
  ])('%s : heure de Paris', (_, ligne) => {
    expect(lire(vevent(ligne))[0]!.debut.toISOString()).toBe('2027-01-05T09:00:00.000Z');
  });

  it('respecte les autres fuseaux', () => {
    const [e] = lire(vevent('DTSTART;TZID=America/New_York:20270105T100000'));
    expect(iso(e!)).toEqual(['2027-01-05T15:00:00.000Z', '2027-01-05T15:00:00.000Z']);
  });

  it('ne laisse pas une fin passer avant le début', () => {
    const [e] = lire(vevent('DTSTART:20270105T100000Z', 'DTEND:20270105T090000Z'));
    expect(e!.fin).toEqual(e!.debut);
  });

  it.each([
    ['CONFERENCE;VALUE=URI;FEATURE=VIDEO:https://kmeet.infomaniak.com/essai-abcdef'],
    ['X-GOOGLE-CONFERENCE:https://meet.google.com/abc-defg-hij'],
    ['LOCATION:https://zoom.us/j/123456789?pwd=abc'],
    [
      'DESCRIPTION:Rejoindre : https://teams.microsoft.com/l/meetup-join/19%3ameeting_x/0?context=y\\nMerci',
    ],
  ])('trouve la visio dans %s', (ligne) => {
    const { lienVisio } = lire(vevent('DTSTART:20270105T100000Z', ligne))[0]!;
    expect(lienVisio).toBe(/https:\S+?(?=\\n|$)/.exec(ligne)![0]);
  });

  it('ne prend pas un lien quelconque pour une visio', () => {
    const [e] = lire(
      vevent('DTSTART:20270105T100000Z', 'URL:https://acme.example', 'LOCATION:Meet.google.com'),
    );
    expect(e!.lienVisio).toBeNull();
  });

  it('dit si l’événement laisse libre, et l’organisateur absent des invités', () => {
    const [e] = lire(
      vevent(
        'DTSTART:20270105T100000Z',
        'TRANSP:TRANSPARENT',
        'ORGANIZER;CN=Paul Fictif:mailto:paul@acme.example',
        'ATTENDEE;PARTSTAT=NEEDS-ACTION:mailto:marc@pilote.example',
      ),
    );
    expect(e).toMatchObject({
      occupe: false,
      maReponse: 'attente',
      invites: [{ adresse: 'paul@acme.example', nom: 'Paul Fictif', reponse: 'oui' }],
    });
  });

  it('refuse un fichier illisible sans en montrer le contenu', () => {
    for (const mauvais of ['', '<html>secret</html>', 'BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nsecret'])
      expect(() => lire(mauvais)).toThrow(IcsIllisible);
    try {
      lire('<html>secret</html>');
    } catch (e) {
      expect(String(e)).not.toContain('secret');
    }
  });

  it('passe un événement sans date et garde les autres', () => {
    const lus = lire(
      ics(
        'BEGIN:VEVENT',
        'UID:vide@essai',
        'END:VEVENT',
        'BEGIN:VEVENT',
        'UID:u2@essai',
        'DTSTART:20270105T100000Z',
        'END:VEVENT',
        'BEGIN:VTODO',
        'UID:t1@essai',
        'END:VTODO',
      ),
    );
    expect(lus.map((e) => e.uid)).toEqual(['u2@essai']);
  });
});

describe('ecrireIcs', () => {
  it('se relit tel quel', () => {
    const source = neuf(
      {
        lieu: '12, rue Fictive ; Valence',
        description: 'Ordre du jour\n- devis',
        invites: [{ adresse: 'zoe@acme.example', nom: 'Zoé, Fictive' }],
        rappelMin: 30,
        lienVisio: 'https://kmeet.infomaniak.com/essai-abcdef',
      },
      'os:123',
    );
    const [e] = lire(source);
    expect(e).toMatchObject({
      uid: 'u1@essai',
      titre: 'Point d’étape',
      lieu: '12, rue Fictive ; Valence',
      description: 'Ordre du jour\n- devis',
      invites: [{ adresse: 'zoe@acme.example', nom: 'Zoé, Fictive', reponse: 'attente' }],
      organisateur: 'marc@pilote.example',
      rappelMin: 30,
      lienVisio: 'https://kmeet.infomaniak.com/essai-abcdef',
      idOs: 'os:123',
    });
    expect(iso(e!)).toEqual(['2027-01-05T09:00:00.000Z', '2027-01-05T10:00:00.000Z']);
    // L'heure est écrite à Paris, avec son fuseau : une série garde son heure en été.
    expect(source).toContain('DTSTART;TZID=Europe/Paris:20270105T100000');
    expect(source).toContain('BEGIN:VTIMEZONE');
    // Le serveur n'écrit pas aux invités à la place de Marc.
    expect(source.replaceAll('\r\n ', '')).toMatch(/ATTENDEE;[^:]*SCHEDULE-AGENT=CLIENT/);
  });

  it('écrit une journée entière et chaque rythme', () => {
    const journee = neuf({ journee: true, debut: '2027-05-06', fin: '2027-05-08' });
    expect(journee).toContain('DTSTART;VALUE=DATE:20270506');
    expect(iso(lire(journee)[0]!)).toEqual([
      '2027-05-05T22:00:00.000Z',
      '2027-05-07T22:00:00.000Z',
    ]);
    const jours = (repetition: SaisieEvenement['repetition']) =>
      lire(neuf({ repetition }), '2027-01-01', '2027-03-15').map((e) =>
        e.debut.toISOString().slice(0, 10),
      );
    expect(jours({ rythme: 'semaine', jusquau: '2027-01-19' })).toEqual([
      '2027-01-05',
      '2027-01-12',
      '2027-01-19',
    ]);
    expect(jours({ rythme: 'quinzaine', jusquau: '2027-02-10' })).toEqual([
      '2027-01-05',
      '2027-01-19',
      '2027-02-02',
    ]);
    expect(jours({ rythme: 'mois', jusquau: null })).toEqual([
      '2027-01-05',
      '2027-02-05',
      '2027-03-05',
    ]);
  });

  it('une fin de mois répétée ne saute aucun mois', () => {
    const source = neuf({
      debut: '2027-01-31T09:00:00.000Z',
      fin: '2027-01-31T10:00:00.000Z',
      repetition: { rythme: 'mois', jusquau: '2027-04-30' },
    });
    expect(lire(source).map((e) => e.debut.toISOString().slice(0, 10))).toEqual([
      '2027-01-31',
      '2027-02-28',
      '2027-03-31',
      '2027-04-30',
    ]);
    expect(repetitionDe(lire(source)[0]!.regle)).toEqual({ rythme: 'mois', jusquau: '2027-04-30' });
  });

  it('reconnaît les rythmes de l’OS, et rien d’autre', () => {
    const lu = (r: SaisieEvenement['repetition']) =>
      repetitionDe(lire(neuf({ repetition: r }))[0]!.regle);
    for (const r of [
      { rythme: 'semaine', jusquau: null },
      { rythme: 'quinzaine', jusquau: '2027-03-02' },
      { rythme: 'mois', jusquau: null },
    ] as const)
      expect(lu(r)).toEqual(r);
    expect(repetitionDe('FREQ=WEEKLY;BYDAY=MO,WE')).toBeNull();
    expect(repetitionDe('FREQ=DAILY')).toBeNull();
    expect(repetitionDe(null)).toBeNull();
  });
});

describe('modifierIcs', () => {
  const serie = () =>
    neuf({
      debut: '2027-03-22T08:00:00.000Z',
      fin: '2027-03-22T09:00:00.000Z',
      repetition: { rythme: 'semaine', jusquau: '2027-04-12' },
    });
  const debuts = (s: string) => lire(s).map((e) => e.debut.toISOString());

  it('déplace un événement et garde ce que l’OS ne connaît pas', () => {
    const source = neuf({ invites: [{ adresse: 'zoe@acme.example', nom: null }] })
      .replace('END:VEVENT', 'X-AUTRE-LOGICIEL:à garder\r\nEND:VEVENT')
      .replace('PARTSTAT=NEEDS-ACTION', 'PARTSTAT=ACCEPTED');
    const apres = changer(source, 'tout', {
      debut: '2027-01-07T13:00:00.000Z',
      fin: '2027-01-07T14:00:00.000Z',
    });
    expect(debuts(apres)).toEqual(['2027-01-07T13:00:00.000Z']);
    expect(apres).toContain('X-AUTRE-LOGICIEL:à garder');
    expect(apres).toContain('SEQUENCE:1');
    // Sa réponse valait pour l'ancien horaire.
    expect(lire(apres)[0]!.invites[0]!.reponse).toBe('attente');
    const renomme = changer(source, 'tout', { titre: 'Autre nom' });
    expect(lire(renomme)[0]).toMatchObject({ titre: 'Autre nom' });
    expect(lire(renomme)[0]!.invites[0]!.reponse).toBe('oui');
  });

  it('déplace une seule occurrence, deux fois, sans toucher aux autres', () => {
    const portee = { occurrence: '2027-03-29T07:00:00.000Z' };
    const une = changer(serie(), portee, {
      debut: '2027-03-30T12:00:00.000Z',
      fin: '2027-03-30T13:00:00.000Z',
    });
    const deux = changer(une, portee, {
      debut: '2027-03-31T12:00:00.000Z',
      fin: '2027-03-31T13:00:00.000Z',
      titre: 'Déplacé',
    });
    expect(lire(deux).map((e) => [e.occurrence, e.debut.toISOString(), e.titre])).toEqual([
      ['2027-03-22T08:00:00.000Z', '2027-03-22T08:00:00.000Z', 'Point d’étape'],
      ['2027-03-29T07:00:00.000Z', '2027-03-31T12:00:00.000Z', 'Déplacé'],
      ['2027-04-05T07:00:00.000Z', '2027-04-05T07:00:00.000Z', 'Point d’étape'],
      ['2027-04-12T07:00:00.000Z', '2027-04-12T07:00:00.000Z', 'Point d’étape'],
    ]);
    expect(deux.match(/BEGIN:VEVENT/g)).toHaveLength(2);
  });

  it('change l’heure de toute la série, dates retirées et occurrence déplacée comprises', () => {
    let s = retirerOccurrence(serie(), '2027-04-05T07:00:00.000Z', new Date());
    s = changer(
      s,
      { occurrence: '2027-03-29T07:00:00.000Z' },
      { debut: '2027-03-30T12:00:00.000Z', fin: '2027-03-30T13:00:00.000Z' },
    );
    // Marc a tiré celle du 12 avril de 9 h à 11 h, et choisi « Toute la série ».
    const apres = modifierIcs(
      s,
      'tout',
      { debut: '2027-04-12T09:00:00.000Z', fin: '2027-04-12T10:30:00.000Z' },
      new Date(),
      '2027-04-12T07:00:00.000Z',
    );
    expect(lire(apres).map(iso)).toEqual([
      ['2027-03-22T10:00:00.000Z', '2027-03-22T11:30:00.000Z'],
      ['2027-03-30T12:00:00.000Z', '2027-03-30T13:00:00.000Z'],
      ['2027-04-12T09:00:00.000Z', '2027-04-12T10:30:00.000Z'],
    ]);
  });

  it('change le jour d’une série simple, et le refuse quand elle tombe plusieurs jours', () => {
    const mardi = modifierIcs(
      serie(),
      'tout',
      { debut: '2027-03-23T08:00:00.000Z', fin: '2027-03-23T09:00:00.000Z' },
      new Date(),
      '2027-03-22T08:00:00.000Z',
    );
    expect(debuts(mardi)).toEqual([
      '2027-03-23T08:00:00.000Z',
      '2027-03-30T07:00:00.000Z',
      '2027-04-06T07:00:00.000Z',
      '2027-04-13T07:00:00.000Z',
    ]);
    const plusieurs = serie().replace(/RRULE:.*/, 'RRULE:FREQ=WEEKLY;BYDAY=MO,WE;COUNT=4');
    const bouger = (debut: string, fin: string) =>
      modifierIcs(plusieurs, 'tout', { debut, fin }, new Date(), '2027-03-22T08:00:00.000Z');
    expect(() => bouger('2027-03-23T08:00:00.000Z', '2027-03-23T09:00:00.000Z')).toThrow(
      GesteImpossible,
    );
    expect(debuts(bouger('2027-03-22T09:00:00.000Z', '2027-03-22T10:00:00.000Z'))[1]).toBe(
      '2027-03-24T09:00:00.000Z',
    );
  });

  it('ajoute et retire un invité sans perdre la réponse des autres', () => {
    const source = neuf({
      invites: [
        { adresse: 'zoe@acme.example', nom: 'Zoé' },
        { adresse: 'paul@acme.example', nom: null },
      ],
    }).replace('PARTSTAT=NEEDS-ACTION', 'PARTSTAT=DECLINED');
    const apres = changer(source, 'tout', {
      invites: [
        { adresse: 'zoe@acme.example', nom: 'Zoé' },
        { adresse: 'luc@acme.example', nom: null },
      ],
    });
    expect(lire(apres)[0]!.invites).toEqual([
      { adresse: 'zoe@acme.example', nom: 'Zoé', reponse: 'non' },
      { adresse: 'luc@acme.example', nom: null, reponse: 'attente' },
    ]);
  });

  it('arrête, change ou retire une répétition', () => {
    const portee = 'tout' as const;
    expect(debuts(changer(serie(), portee, { repetition: null }))).toHaveLength(1);
    expect(
      debuts(
        changer(serie(), portee, { repetition: { rythme: 'quinzaine', jusquau: '2027-04-12' } }),
      ),
    ).toEqual(['2027-03-22T08:00:00.000Z', '2027-04-05T07:00:00.000Z']);
    expect(
      debuts(changer(neuf(), portee, { repetition: { rythme: 'mois', jusquau: '2027-03-01' } })),
    ).toHaveLength(2);
  });

  it('passe d’une heure à une journée entière, et retour', () => {
    const journee = changer(neuf(), 'tout', {
      journee: true,
      debut: '2027-01-05',
      fin: '2027-01-06',
    });
    expect(lire(journee)[0]!.journee).toBe(true);
    const retour = changer(journee, 'tout', {
      journee: false,
      debut: '2027-01-05T09:00:00.000Z',
      fin: '2027-01-05T10:00:00.000Z',
    });
    expect(debuts(retour)).toEqual(['2027-01-05T09:00:00.000Z']);
  });

  it('dit qu’une occurrence n’existe plus', () => {
    expect(() =>
      changer(serie(), { occurrence: '2027-03-23T07:00:00.000Z' }, { titre: 'X' }),
    ).toThrow(GesteImpossible);
  });
});

describe('retirerOccurrence', () => {
  it('retire une date, même déplacée, et la dernière laisse la série vide', () => {
    const source = neuf({ repetition: { rythme: 'semaine', jusquau: '2027-01-12' } });
    const deplacee = changer(
      source,
      { occurrence: '2027-01-12T09:00:00.000Z' },
      { debut: '2027-01-13T09:00:00.000Z', fin: '2027-01-13T10:00:00.000Z' },
    );
    const une = retirerOccurrence(deplacee, '2027-01-12T09:00:00.000Z', new Date());
    expect(lire(une).map((e) => e.occurrence)).toEqual(['2027-01-05T09:00:00.000Z']);
    expect(lire(retirerOccurrence(une, '2027-01-05T09:00:00.000Z', new Date()))).toEqual([]);
  });

  it('retire une journée entière', () => {
    const source = neuf({
      journee: true,
      debut: '2027-01-05',
      fin: '2027-01-06',
      repetition: { rythme: 'semaine', jusquau: '2027-01-19' },
    });
    const apres = retirerOccurrence(source, '2027-01-12', new Date());
    expect(lire(apres).map((e) => e.occurrence)).toEqual(['2027-01-05', '2027-01-19']);
  });
});

describe('invitation', () => {
  const inviter = (source: string, plus: Partial<Parameters<typeof invitation>[1]> = {}) =>
    invitation(source, {
      methode: 'REQUEST',
      organisateur: { adresse: 'marc@pilote.example', nom: 'Marc' },
      invites: [{ adresse: 'zoe@acme.example', nom: 'Zoé' }],
      maintenant: new Date('2027-01-02T00:00:00Z'),
      ...plus,
    }).replace(/\r\n /g, '');
  const source = neuf(
    { rappelMin: 10, invites: [{ adresse: 'zoe@acme.example', nom: 'Zoé' }] },
    'os:1',
  );

  it('l’événement, sans ce qui ne regarde que Marc', () => {
    const envoi = inviter(source);
    expect(envoi).toMatch(/^METHOD:REQUEST\r$/m);
    expect(envoi).not.toMatch(/VALARM|X-SIMATIS-OS|SCHEDULE-AGENT/);
    expect(lire(envoi)).toMatchObject([
      { titre: 'Point d’étape', organisateur: 'marc@pilote.example' },
    ]);
    expect(envoi).toContain('mailto:zoe@acme.example');
  });

  it('le lien de la visio se voit dans l’agenda de l’invité, sans cacher le lieu ni les notes', () => {
    const lienVisio = 'https://kmeet.infomaniak.com/simatis-fictif';
    const rejoindre = `Rejoindre la visio : ${lienVisio}`;
    const vu = (s: Partial<SaisieEvenement>) => lire(inviter(neuf(s)))[0];
    expect(vu({ lienVisio, lieu: null, description: null })).toMatchObject({
      lieu: lienVisio,
      description: rejoindre,
    });
    expect(vu({ lienVisio, lieu: 'Salle Mistral', description: 'Ordre du jour' })).toMatchObject({
      lieu: 'Salle Mistral',
      description: `${rejoindre}\n\nOrdre du jour`,
    });
    // Déjà dans les notes : pas deux fois.
    expect(vu({ lienVisio, description: `Lien : ${lienVisio}` })!.description).toBe(
      `Lien : ${lienVisio}`,
    );
    expect(vu({ lienVisio: null, lieu: null, description: null })).toMatchObject({
      lieu: null,
      description: null,
    });
  });

  it('sans organisateur dans l’agenda (Google) : l’invitation en porte un, une seule fois', () => {
    const sans = source.replace(/^ORGANIZER.*(\r\n .*)*\r\n/m, '');
    for (const methode of ['REQUEST', 'CANCEL'] as const) {
      const envoi = inviter(sans, { methode });
      expect(envoi.match(/^ORGANIZER.*$/gm)).toEqual([
        'ORGANIZER;CN=Marc:mailto:marc@pilote.example\r'.trim(),
      ]);
    }
  });

  it('annulé : l’état, et un numéro plus grand que le précédent', () => {
    const envoi = inviter(changer(source, 'tout', { titre: 'Neuf' }), { methode: 'CANCEL' });
    expect(envoi).toMatch(/^METHOD:CANCEL\r$/m);
    expect(envoi).toMatch(/^STATUS:CANCELLED\r$/m);
    expect(envoi).toMatch(/^SEQUENCE:2\r$/m);
  });

  it('une seule date d’une série, changée ou non', () => {
    const serie = neuf({ repetition: { rythme: 'semaine', jusquau: null } });
    const occurrence = '2027-01-12T09:00:00.000Z';
    const deplacee = changer(
      serie,
      { occurrence },
      {
        debut: '2027-01-13T14:00:00.000Z',
        fin: '2027-01-13T15:00:00.000Z',
      },
    );
    for (const [ics, debut] of [
      [serie, occurrence],
      [deplacee, '2027-01-13T14:00:00.000Z'],
    ] as const) {
      const envoi = inviter(ics, { occurrence });
      expect(envoi).toContain('RECURRENCE-ID;TZID=Europe/Paris:20270112T100000');
      expect(envoi).not.toContain('RRULE:FREQ=WEEKLY');
      expect(lire(envoi).map((e) => e.debut.toISOString())).toEqual([debut]);
    }
  });
});

describe('pourGoogle', () => {
  const depuis = (plus: object = {}) => ({
    organisateur: null,
    idOs: null,
    maintenant: new Date('2027-01-01T00:00:00Z'),
    depuis: { fuseau: 'America/New_York', regles: [], occurrence: '', numero: 3, ...plus },
  });

  it('une série garde son fuseau, ses dates retirées, et suit le jour voulu', () => {
    const source = ecrireIcs(
      'u1@essai',
      saisie(),
      depuis({
        regles: ['RRULE:FREQ=WEEKLY;BYDAY=TU', 'EXDATE;TZID=America/New_York:20270119T040000'],
      }),
    );
    expect(pourGoogle(source)).toEqual({
      start: { dateTime: '2027-01-05T04:00:00', timeZone: 'America/New_York' },
      end: { dateTime: '2027-01-05T05:00:00', timeZone: 'America/New_York' },
      recurrence: ['RRULE:FREQ=WEEKLY;BYDAY=TU', 'EXDATE;TZID=America/New_York:20270119T040000'],
    });
    expect(source).toMatch(/^SEQUENCE:3\r$/m);
    const apres = modifierIcs(
      source,
      'tout',
      { debut: '2027-01-13T10:00:00.000Z', fin: '2027-01-13T11:00:00.000Z' },
      new Date('2027-01-02T00:00:00Z'),
      '2027-01-12T09:00:00.000Z',
    );
    expect(pourGoogle(apres)).toEqual({
      start: { dateTime: '2027-01-06T05:00:00', timeZone: 'America/New_York' },
      end: { dateTime: '2027-01-06T06:00:00', timeZone: 'America/New_York' },
      recurrence: ['RRULE:FREQ=WEEKLY;BYDAY=WE', 'EXDATE;TZID=America/New_York:20270120T050000'],
    });
  });

  it('un fuseau nommé par Outlook, que Google refuse : la même heure, à Paris', () => {
    const outlook = [
      'BEGIN:VCALENDAR',
      'BEGIN:VTIMEZONE',
      'TZID:Bureau de Londres',
      'BEGIN:STANDARD',
      'DTSTART:16010101T000000',
      'TZOFFSETFROM:+0000',
      'TZOFFSETTO:+0000',
      'END:STANDARD',
      'END:VTIMEZONE',
      'BEGIN:VEVENT',
      'UID:u1',
      'DTSTART;TZID=Bureau de Londres:20270107T090000',
      'DTEND;TZID=Bureau de Londres:20270107T100000',
      'RRULE:FREQ=WEEKLY;COUNT=3',
      'EXDATE;TZID=Bureau de Londres:20270114T090000',
      'END:VEVENT',
      'END:VCALENDAR',
      '',
    ].join('\r\n');
    expect(pourGoogle(outlook)).toEqual({
      start: { dateTime: '2027-01-07T10:00:00', timeZone: 'Europe/Paris' },
      end: { dateTime: '2027-01-07T11:00:00', timeZone: 'Europe/Paris' },
      recurrence: ['RRULE:FREQ=WEEKLY;COUNT=3', 'EXDATE:20270114T090000Z'],
    });
  });

  it('des journées entières, et une date d’une série', () => {
    const source = ecrireIcs(
      'u1@essai',
      saisie({ journee: true, debut: '2027-01-12', fin: '2027-01-14' }),
      depuis({ occurrence: '2027-01-05' }),
    );
    expect(pourGoogle(source)).toEqual({
      start: { date: '2027-01-12' },
      end: { date: '2027-01-14' },
      recurrence: [],
    });
    expect(source).toContain('RECURRENCE-ID;VALUE=DATE:20270105');
  });
});
