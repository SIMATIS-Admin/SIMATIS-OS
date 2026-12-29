import { describe, expect, it } from 'vitest';
import { CALENDAR_EVENTS_SCOPE, type FetchLike } from '../connecteurs/google/oauth.js';
import type { Instance } from '../instances/schema.js';
import { sourceGoogle } from './google.js';
import { GesteImpossible, ModifieAilleurs, type Cible, type SaisieEvenement } from './types.js';

const ctx = {
  instance: { nom: 'Siège' } as Instance,
  secrets: {
    GOOGLE_CLIENT_ID: 'c',
    GOOGLE_CLIENT_SECRET: 's',
    GOOGLE_REFRESH_TOKEN: 'r',
    GOOGLE_SCOPE: CALENDAR_EVENTS_SCOPE,
  },
};
const PERIODE = { du: new Date('2026-01-01T00:00:00Z'), au: new Date('2028-01-01T00:00:00Z') };
const heure = (dateTime: string) => ({ dateTime });

// Répond par page, dans l'ordre, à tout ce qui n'est pas l'autorisation.
function fauxGoogle(...pages: (object | number)[]) {
  const appels: URL[] = [];
  const fetch: FetchLike = (url) => {
    if (url.includes('oauth2'))
      return Promise.resolve(Response.json({ access_token: 'jeton', expires_in: 3600 }));
    appels.push(new URL(url));
    const page = pages[appels.length - 1] ?? {};
    return Promise.resolve(
      typeof page === 'number'
        ? Response.json({ error: { message: 'Refusé' } }, { status: page })
        : Response.json(page),
    );
  };
  return { source: sourceGoogle(ctx, { fetch }), appels };
}
async function lire(...items: object[]) {
  const { source } = fauxGoogle({ items });
  const l = await source.lire('primary', { repere: null, connus: new Map() }, PERIODE);
  return 'evenements' in l ? l.evenements : [];
}
const evenement = (plus: object = {}) => ({
  id: 'g1',
  iCalUID: 'g1@google.com',
  etag: '"e1"',
  status: 'confirmed',
  summary: 'Point',
  start: heure('2027-01-12T10:00:00+01:00'),
  end: heure('2027-01-12T11:00:00+01:00'),
  ...plus,
});

describe('Agendas de Google', () => {
  it('toutes les pages de la période', async () => {
    const { source, appels } = fauxGoogle(
      { items: [evenement()], nextPageToken: 'p2' },
      { items: [evenement({ id: 'g2', iCalUID: 'g2@google.com' })] },
    );
    const l = await source.lire('a b@groupe', { repere: null, connus: new Map() }, PERIODE);
    expect('evenements' in l && l.evenements.map((e) => e.cle)).toEqual(['g1', 'g2']);
    expect(appels[0]!.pathname).toBe('/calendar/v3/calendars/a%20b%40groupe/events');
    expect(Object.fromEntries(appels[0]!.searchParams)).toMatchObject({
      timeMin: '2026-01-01T00:00:00.000Z',
      timeMax: '2028-01-01T00:00:00.000Z',
      singleEvents: 'true',
    });
    expect(appels[1]!.searchParams.get('pageToken')).toBe('p2');
  });

  it('une page en panne : rien n’est rendu', async () => {
    const { source } = fauxGoogle({ items: [evenement()], nextPageToken: 'p2' }, 503);
    await expect(
      source.lire('primary', { repere: null, connus: new Map() }, PERIODE),
    ).rejects.toThrow('Google 503');
  });

  it('un rendez-vous et tout ce qu’il porte', async () => {
    const [e] = await lire(
      evenement({
        description: 'Ordre du jour',
        location: 'Annecy',
        htmlLink: 'https://calendar.google.com/x',
        colorId: '11',
        hangoutLink: 'https://meet.google.com/aaa-bbbb-ccc',
        organizer: { email: 'Lea@acme.example' },
        attendees: [
          { email: 'moi@exemple.example', self: true, responseStatus: 'needsAction' },
          { email: 'Lea@acme.example', displayName: 'Léa Fictive', responseStatus: 'accepted' },
          { email: 'paul@acme.example', responseStatus: 'tentative' },
          { email: 'zoe@acme.example', responseStatus: 'declined' },
          { email: 'salle@resource.calendar.google.com', resource: true },
        ],
        reminders: {
          overrides: [
            { method: 'email', minutes: 60 },
            { method: 'popup', minutes: 10 },
          ],
        },
        extendedProperties: { private: { simatisOs: 'os:123' } },
      }),
    );
    expect(e).toEqual({
      cle: 'g1',
      uid: 'g1@google.com',
      occurrence: '',
      titre: 'Point',
      description: 'Ordre du jour',
      lieu: 'Annecy',
      debut: new Date('2027-01-12T09:00:00Z'),
      fin: new Date('2027-01-12T10:00:00Z'),
      journee: false,
      occupe: true,
      organisateur: 'lea@acme.example',
      invites: [
        { adresse: 'lea@acme.example', nom: 'Léa Fictive', reponse: 'oui' },
        { adresse: 'paul@acme.example', nom: null, reponse: 'peut_etre' },
        { adresse: 'zoe@acme.example', nom: null, reponse: 'non' },
      ],
      maReponse: 'attente',
      lienVisio: 'https://meet.google.com/aaa-bbbb-ccc',
      lien: 'https://calendar.google.com/x',
      couleur: '#d50000',
      regle: null,
      rappelMin: 10,
      idOs: 'os:123',
      version: '"e1"',
    });
  });

  it('une date d’une série garde l’heure prévue, même déplacée', async () => {
    const [deplacee, journee] = await lire(
      evenement({
        id: 'g1_20270112T090000Z',
        recurringEventId: 'g1',
        originalStartTime: heure('2027-01-11T10:00:00+01:00'),
      }),
      evenement({
        id: 'g3_20270112',
        iCalUID: 'g3@google.com',
        recurringEventId: 'g3',
        originalStartTime: { date: '2027-01-12' },
        start: { date: '2027-01-12' },
        end: { date: '2027-01-13' },
        transparency: 'transparent',
      }),
    );
    expect(deplacee!.occurrence).toBe('2027-01-11T09:00:00.000Z');
    expect(journee).toMatchObject({
      occurrence: '2027-01-12',
      journee: true,
      debut: new Date('2027-01-11T23:00:00Z'),
      fin: new Date('2027-01-12T23:00:00Z'),
      occupe: false,
    });
  });

  it('une autre visio, un événement annulé ou sans date', async () => {
    const lus = await lire(
      evenement({
        conferenceData: {
          entryPoints: [
            { entryPointType: 'phone', uri: 'tel:+33' },
            { entryPointType: 'video', uri: 'https://visio.example/x' },
          ],
        },
      }),
      evenement({ id: 'g2', status: 'cancelled' }),
      evenement({ id: 'g3', start: undefined }),
      evenement({ id: 'g4', iCalUID: undefined, location: 'https://kmeet.infomaniak.com/abc' }),
    );
    expect(lus.map((e) => [e.cle, e.uid, e.lienVisio])).toEqual([
      ['g1', 'g1@google.com', 'https://visio.example/x'],
      ['g4', 'g4@google.com', 'https://kmeet.infomaniak.com/abc'],
    ]);
  });

  it('les agendas et leurs droits', async () => {
    const { source, appels } = fauxGoogle(
      {
        items: [
          { id: 'moi@exemple.example', summary: 'Marc', primary: true, accessRole: 'owner' },
          {
            id: 'x@group.calendar.google.com',
            summary: 'Long nom',
            summaryOverride: 'Équipe',
            accessRole: 'writer',
            backgroundColor: '#33b679',
          },
          { id: 'zoe@exemple.example', summary: 'Zoé', accessRole: 'freeBusyReader' },
        ],
        nextPageToken: 'p2',
      },
      {
        items: [
          {
            id: 'fr.french#holiday@group.v.calendar.google.com',
            summary: 'Jours fériés',
            accessRole: 'reader',
          },
          { summary: 'Sans identifiant' },
        ],
      },
    );
    const sans = { genre: 'simple', principal: false, couleur: null };
    expect(await source.agendas()).toEqual([
      {
        ...sans,
        cle: 'moi@exemple.example',
        nom: 'Marc',
        principal: true,
        aMoi: true,
        droits: 'modification',
      },
      {
        ...sans,
        cle: 'x@group.calendar.google.com',
        nom: 'Équipe',
        aMoi: false,
        droits: 'modification',
        couleur: '#33b679',
      },
      { ...sans, cle: 'zoe@exemple.example', nom: 'Zoé', aMoi: false, droits: 'occupe' },
      {
        ...sans,
        cle: 'fr.french#holiday@group.v.calendar.google.com',
        nom: 'Jours fériés',
        aMoi: false,
        droits: 'lecture',
        genre: 'feries',
      },
    ]);
    expect(appels[1]!.searchParams.get('pageToken')).toBe('p2');
  });

  it('l’adresse du compte', async () => {
    const { source } = fauxGoogle({ id: 'Moi@Exemple.example' });
    expect(await source.adresses()).toEqual(['moi@exemple.example']);
  });
});

describe('Écrire dans Google Agenda', () => {
  type Appel = {
    methode: string;
    url: URL;
    corps: Record<string, unknown>;
    siVersion: string | null;
  };
  // Répond à chaque demande par la suivante ; un nombre est un refus.
  function ecrivain(...suite: (object | number | null)[]) {
    const appels: Appel[] = [];
    const fetch: FetchLike = (url, init) => {
      if (url.includes('oauth2')) return Promise.resolve(Response.json({ access_token: 'jeton' }));
      appels.push({
        methode: init.method ?? 'GET',
        url: new URL(url),
        corps: init.body ? (JSON.parse(init.body as string) as Record<string, unknown>) : {},
        siVersion: new Headers(init.headers).get('if-match'),
      });
      const page = suite[appels.length - 1] ?? null;
      return Promise.resolve(
        typeof page === 'number'
          ? Response.json({ error: { message: 'Refusé' } }, { status: page })
          : page === null
            ? new Response(null, { status: 204 })
            : Response.json(page),
      );
    };
    return { source: sourceGoogle(ctx, { fetch }), appels };
  }
  const SAISIE: SaisieEvenement = {
    titre: 'Point fictif',
    description: null,
    lieu: 'Annecy',
    debut: '2027-01-12T09:00:00.000Z',
    fin: '2027-01-12T10:00:00.000Z',
    journee: false,
    repetition: null,
    invites: [{ adresse: 'zoe@acme.example', nom: 'Zoé' }],
    rappelMin: 10,
    occupe: true,
    lienVisio: null,
  };
  const ID = '0b9a5a8e-8a0e-4a51-9a51-0c6f7a1c2d3e';
  const CLE = ID.replaceAll('-', '');
  // Ce que Marc a sous les yeux.
  const cible = (plus: Partial<Cible> = {}): Cible => ({
    cle: 'g1',
    uid: 'g1@google.com',
    occurrence: '',
    titre: 'Point',
    description: null,
    lieu: null,
    debut: new Date('2027-01-12T09:00:00Z'),
    fin: new Date('2027-01-12T10:00:00Z'),
    journee: false,
    ...plus,
  });
  const maitre = (plus: object = {}) =>
    evenement({
      id: 'serie',
      iCalUID: 'serie@google.com',
      etag: '"m1"',
      start: { dateTime: '2027-01-05T10:00:00+01:00', timeZone: 'Europe/Paris' },
      end: { dateTime: '2027-01-05T11:00:00+01:00', timeZone: 'Europe/Paris' },
      recurrence: ['RRULE:FREQ=WEEKLY;BYDAY=TU'],
      ...plus,
    });
  const instance = (plus: object = {}) =>
    evenement({
      id: 'serie_20270112T090000Z',
      iCalUID: 'serie@google.com',
      recurringEventId: 'serie',
      originalStartTime: heure('2027-01-12T10:00:00+01:00'),
      ...plus,
    });
  const deSerie = cible({
    cle: 'serie_20270112T090000Z',
    uid: 'serie@google.com',
    occurrence: '2027-01-12T09:00:00.000Z',
  });

  it('crée sans prévenir personne, avec un identifiant choisi par l’OS', async () => {
    const { source, appels } = ecrivain(evenement({ id: CLE, iCalUID: `${CLE}@google.com` }));
    const fait = await source.creer('a b', SAISIE, { id: ID, idOs: 'os:1', organisateur: null });
    expect(fait.uid).toBe(`${CLE}@google.com`);
    expect(fait.lecture).toMatchObject({ evenements: [{ cle: CLE }], partiel: true });
    expect(appels).toHaveLength(1);
    expect(appels[0]).toMatchObject({ methode: 'POST', siVersion: null });
    expect(appels[0]!.url.pathname).toBe('/calendar/v3/calendars/a%20b/events');
    expect(appels[0]!.url.searchParams.get('sendUpdates')).toBe('none');
    expect(appels[0]!.corps).toMatchObject({
      id: CLE,
      summary: 'Point fictif',
      location: 'Annecy',
      start: { dateTime: '2027-01-12T10:00:00', timeZone: 'Europe/Paris' },
      end: { dateTime: '2027-01-12T11:00:00', timeZone: 'Europe/Paris' },
      attendees: [{ email: 'zoe@acme.example', displayName: 'Zoé' }],
      reminders: { useDefault: false, overrides: [{ method: 'popup', minutes: 10 }] },
      transparency: 'opaque',
      extendedProperties: { private: { simatisOs: 'os:1' } },
    });
    expect(appels[0]!.corps).not.toHaveProperty('recurrence');
  });

  describe('répondre à une invitation reçue', () => {
    const recue = (h = '09') =>
      [
        'BEGIN:VCALENDAR',
        'METHOD:REQUEST',
        'BEGIN:VEVENT',
        'UID:recu@boreal.example',
        'SEQUENCE:2',
        `DTSTART:20270112T${h}0000Z`,
        `DTEND:20270112T${Number(h) + 1}0000Z`,
        'SUMMARY:Point reçu',
        'DESCRIPTION:Ordre du jour',
        'CONFERENCE;VALUE=URI:https://visio.example/abc',
        'ORGANIZER;CN=Claire:mailto:claire@boreal.example',
        'ATTENDEE;PARTSTAT=ACCEPTED:mailto:hugo@verdance.example',
        'ATTENDEE;PARTSTAT=NEEDS-ACTION:mailto:moi@exemple.example',
        'END:VEVENT',
        'END:VCALENDAR',
        '',
      ].join('\r\n');
    const o = { cle: null, id: ID, moi: ['moi@exemple.example'], reponse: 'oui' as const };

    it('absente de l’agenda : copiée telle que l’organisateur l’a écrite', async () => {
      const copie = evenement({ id: 'imp', iCalUID: 'recu@boreal.example', etag: '"1"' });
      const { source, appels } = ecrivain(copie, null);
      const fait = await source.repondre('a b', { ...o, ics: recue() });
      expect(fait).toMatchObject({ uid: 'recu@boreal.example', lecture: { partiel: true } });
      expect(appels[0]).toMatchObject({
        methode: 'POST',
        corps: {
          iCalUID: 'recu@boreal.example',
          sequence: 2,
          summary: 'Point reçu',
          description: 'Ordre du jour\nVisio : https://visio.example/abc',
          start: { dateTime: '2027-01-12T09:00:00', timeZone: 'UTC' },
          organizer: { email: 'claire@boreal.example' },
          attendees: [
            { email: 'claire@boreal.example', displayName: 'Claire', responseStatus: 'accepted' },
            { email: 'hugo@verdance.example', responseStatus: 'accepted' },
            { email: 'moi@exemple.example', responseStatus: 'accepted' },
          ],
        },
      });
      expect(appels[0]!.url.pathname).toBe('/calendar/v3/calendars/a%20b/events/import');
      expect(appels[0]!.url.search).toBe('');
      await fait.defaire();
      expect(appels[1]).toMatchObject({ methode: 'DELETE', siVersion: '"1"' });
    });

    it('déjà dans l’agenda : ma réponse change, et l’horaire s’il a bougé', async () => {
      const attendees = [
        { email: 'claire@boreal.example', responseStatus: 'accepted' },
        { email: 'moi@exemple.example', self: true, responseStatus: 'needsAction' },
      ];
      const deja = evenement({ id: 'g1', etag: '"1"', attendees });
      const { source, appels } = ecrivain(deja, { ...deja, etag: '"2"' }, deja);
      const fait = await source.repondre('a', { ...o, cle: 'g1', ics: recue(), reponse: 'non' });
      expect(appels[1]).toMatchObject({ methode: 'PATCH', siVersion: '"1"' });
      expect(appels[1]!.corps).toEqual({
        attendees: [attendees[0], { ...attendees[1], responseStatus: 'declined' }],
      });
      await fait.defaire();
      expect(appels[2]!.corps).toEqual({ attendees });

      const bouge = ecrivain(deja, { ...deja, etag: '"2"' });
      await bouge.source.repondre('a', { ...o, cle: 'g1', ics: recue('14') });
      expect(bouge.appels[1]!.corps).toMatchObject({
        start: { dateTime: '2027-01-12T14:00:00', timeZone: 'UTC' },
        end: { dateTime: '2027-01-12T15:00:00', timeZone: 'UTC' },
      });
    });

    it('une date retirée de ma série : sa voisine ne bouge pas', async () => {
      const autre = recue('14').replace('SEQUENCE:2', 'RECURRENCE-ID:20270119T090000Z');
      const { source, appels } = ecrivain(instance());
      await expect(
        source.repondre('a', { ...o, cle: 'serie_20270112T090000Z', ics: autre }),
      ).rejects.toThrow('Cette date n’est plus dans votre agenda.');
      expect(appels.map((a) => a.methode)).toEqual(['GET']);
      // Une date reçue seule n'a pas de série : la sienne se reconnaît à son heure.
      const seule = evenement({ id: 'g1', etag: '"1"' });
      const bouge = ecrivain(seule, { ...seule, etag: '"2"' });
      const suite = recue('14').replace('SEQUENCE:2', 'RECURRENCE-ID:20270112T090000Z');
      await bouge.source.repondre('a', { ...o, cle: 'g1', ics: suite });
      expect(bouge.appels[1]!.corps).toMatchObject({
        start: { dateTime: '2027-01-12T14:00:00', timeZone: 'UTC' },
      });
    });

    it('l’invitation à toute une série répond pour toutes ses dates', async () => {
      const { source, appels } = ecrivain(instance(), maitre(), maitre());
      const serie = recue().replace('SEQUENCE:2', 'RRULE:FREQ=WEEKLY;BYDAY=TU');
      const fait = await source.repondre('a', { ...o, cle: 'serie_20270112T090000Z', ics: serie });
      expect(fait.lecture).toBe('relire');
      expect(appels[2]!.url.pathname).toMatch(/\/serie$/);
    });
  });

  it('formulaire envoyé deux fois : le même événement, corrigé si la saisie a changé', async () => {
    const deja = evenement({
      id: CLE,
      summary: 'Point fictif',
      location: 'Annecy',
      attendees: [{ email: 'zoe@acme.example', displayName: 'Zoé' }],
      reminders: { overrides: [{ method: 'popup', minutes: 10 }] },
    });
    const { source, appels } = ecrivain(409, deja);
    const o = { id: ID, idOs: null, organisateur: null };
    const fait = await source.creer('p', SAISIE, o);
    expect(fait.lecture).toMatchObject({ evenements: [{ cle: CLE }] });
    expect(appels.map((a) => a.methode)).toEqual(['POST', 'GET']);
    expect(appels[1]!.url.pathname).toMatch(new RegExp(`/events/${CLE}$`));
    const autre = ecrivain(409, deja, evenement({ id: CLE, summary: 'Corrigé' }));
    const corrige = await autre.source.creer('p', { ...SAISIE, titre: 'Corrigé' }, o);
    expect(autre.appels[2]).toMatchObject({ methode: 'PATCH', corps: { summary: 'Corrigé' } });
    expect(corrige.lecture).toMatchObject({ evenements: [{ titre: 'Corrigé' }] });
  });

  it('annuler après un aller-retour : la version a changé, pas l’événement', async () => {
    const apres = evenement({ etag: '"e2"', start: heure('2027-01-13T10:00:00+01:00') });
    const horaire = { debut: '2027-01-13T09:00:00.000Z', fin: '2027-01-13T10:00:00.000Z' };
    const revenu = { ...apres, etag: '"e4"', start: heure('2027-01-13T09:00:00Z') };
    const oui = ecrivain(evenement(), apres, 412, revenu, evenement({ etag: '"e5"' }));
    await (await oui.source.modifier('p', cible(), 'tout', horaire)).defaire();
    expect(oui.appels[4]).toMatchObject({ methode: 'PATCH', siVersion: '"e4"' });
    const ailleurs = { ...revenu, start: heure('2027-01-20T09:00:00Z') };
    const non = ecrivain(evenement(), apres, 412, ailleurs);
    const fait = await non.source.modifier('p', cible(), 'tout', horaire);
    await expect(fait.defaire()).rejects.toBeInstanceOf(ModifieAilleurs);
    // Une création se retire de même.
    const cree = evenement({ id: CLE });
    const encore = ecrivain(cree, 412, { ...cree, etag: '"e9"' }, null);
    const neuf = await encore.source.creer('p', SAISIE, { id: ID, idOs: null, organisateur: null });
    await neuf.defaire();
    expect(encore.appels[3]).toMatchObject({ methode: 'DELETE', siVersion: '"e9"' });
  });

  it('un invité ajouté ailleurs n’est pas effacé sans le dire', async () => {
    const zoe = { adresse: 'zoe@acme.example', nom: null };
    const vu = { ...cible(), invites: [{ ...zoe, reponse: 'attente' as const }] };
    const { source, appels } = ecrivain(
      evenement({ attendees: [{ email: zoe.adresse }, { email: 'paul@acme.example' }] }),
    );
    await expect(
      source.modifier('p', vu, 'tout', {
        invites: [zoe, { adresse: 'lea@acme.example', nom: null }],
      }),
    ).rejects.toBeInstanceOf(ModifieAilleurs);
    expect(appels).toHaveLength(1);
  });

  it('une série ou une journée entière', async () => {
    const { source, appels } = ecrivain(maitre({ id: CLE }));
    const fait = await source.creer(
      'p',
      {
        ...SAISIE,
        journee: true,
        debut: '2027-01-12',
        fin: '2027-01-13',
        repetition: { rythme: 'quinzaine', jusquau: '2027-03-31' },
      },
      { id: ID, idOs: null, organisateur: null },
    );
    expect(fait.lecture).toBe('relire');
    expect(appels[0]!.corps).toMatchObject({
      start: { date: '2027-01-12' },
      end: { date: '2027-01-13' },
      recurrence: ['RRULE:FREQ=WEEKLY;INTERVAL=2;UNTIL=20270331'],
    });
  });

  it('déplace un rendez-vous, puis le remet', async () => {
    const { source, appels } = ecrivain(
      evenement(),
      evenement({ etag: '"e2"', start: heure('2027-01-13T10:00:00+01:00') }),
      evenement({ etag: '"e3"' }),
    );
    const fait = await source.modifier('p', cible(), 'tout', {
      debut: '2027-01-13T09:00:00.000Z',
      fin: '2027-01-13T10:00:00.000Z',
    });
    expect(appels[1]).toMatchObject({ methode: 'PATCH', siVersion: '"e1"' });
    expect(appels[1]!.url.searchParams.get('sendUpdates')).toBe('none');
    // Seul l'horaire part : le reste n'est pas touché.
    expect(Object.keys(appels[1]!.corps).sort()).toEqual(['end', 'start']);
    expect(appels[1]!.corps.start).toEqual({
      dateTime: '2027-01-13T10:00:00',
      timeZone: 'Europe/Paris',
      date: null,
    });
    expect(fait.lecture).toMatchObject({ evenements: [{ version: '"e2"' }], partiel: true });
    await fait.defaire();
    expect(appels[2]).toMatchObject({ methode: 'PATCH', siVersion: '"e2"' });
    expect(appels[2]!.corps.start).toMatchObject({ dateTime: '2027-01-12T10:00:00+01:00' });
  });

  it('changé ailleurs entre-temps : rien n’est écrit', async () => {
    const avant = ecrivain(evenement({ summary: 'Changé au téléphone' }));
    await expect(
      avant.source.modifier('p', cible(), 'tout', { titre: 'Neuf' }),
    ).rejects.toBeInstanceOf(ModifieAilleurs);
    expect(avant.appels).toHaveLength(1);
    const pendant = ecrivain(evenement(), 412);
    await expect(
      pendant.source.modifier('p', cible(), 'tout', { titre: 'Neuf' }),
    ).rejects.toBeInstanceOf(ModifieAilleurs);
    for (const parti of [404, 410, evenement({ status: 'cancelled' })])
      await expect(
        ecrivain(parti).source.modifier('p', cible(), 'tout', { titre: 'Neuf' }),
      ).rejects.toBeInstanceOf(ModifieAilleurs);
  });

  it('les invités gardent leur réponse ; un ajout et un retrait', async () => {
    const zoe = { email: 'zoe@acme.example', responseStatus: 'accepted' };
    const max = { email: 'max@acme.example', responseStatus: 'declined' };
    const salle = { email: 'salle@acme.example', resource: true };
    const { source, appels } = ecrivain(evenement({ attendees: [zoe, max, salle] }), evenement());
    await source.modifier('p', cible(), 'tout', {
      invites: [
        { adresse: 'Zoe@acme.example', nom: null },
        { adresse: 'lea@acme.example', nom: 'Léa' },
      ],
    });
    expect(appels[1]!.corps).toEqual({
      attendees: [zoe, salle, { email: 'lea@acme.example', displayName: 'Léa' }],
    });
  });

  it('le lien de visio s’écrit dans la description, une seule fois', async () => {
    const { source, appels } = ecrivain(
      evenement({ description: 'Ordre du jour\nVisio : https://kmeet.infomaniak.com/ancien' }),
      evenement(),
    );
    await source.modifier(
      'p',
      cible({ description: 'Ordre du jour\nVisio : https://kmeet.infomaniak.com/ancien' }),
      'tout',
      { lienVisio: 'https://kmeet.infomaniak.com/neuf' },
    );
    expect(appels[1]!.corps).toEqual({
      description: 'Ordre du jour\nVisio : https://kmeet.infomaniak.com/neuf',
    });
  });

  it('une seule date d’une série', async () => {
    const { source, appels } = ecrivain(instance(), instance({ etag: '"e2"' }));
    const fait = await source.modifier(
      'p',
      deSerie,
      { occurrence: deSerie.occurrence },
      { debut: '2027-01-13T14:00:00.000Z', fin: '2027-01-13T15:00:00.000Z' },
    );
    expect(appels[1]!.url.pathname).toMatch(/\/events\/serie_20270112T090000Z$/);
    expect(fait.lecture).toMatchObject({ partiel: true });
    expect(fait.invitation('REQUEST', { adresse: 'moi@exemple.example', nom: null }, [])).toMatch(
      /RECURRENCE-ID;TZID=Europe\/Paris:20270112T100000/,
    );
  });

  it('toute la série suit l’occurrence déplacée', async () => {
    const { source, appels } = ecrivain(instance(), maitre(), maitre({ etag: '"m2"' }));
    const fait = await source.modifier('p', deSerie, 'tout', {
      debut: '2027-01-13T13:00:00.000Z',
      fin: '2027-01-13T14:30:00.000Z',
    });
    expect(appels.map((a) => a.url.pathname.split('/').at(-1))).toEqual([
      'serie_20270112T090000Z',
      'serie',
      'serie',
    ]);
    expect(appels[2]).toMatchObject({
      siVersion: '"m1"',
      corps: {
        start: { dateTime: '2027-01-06T14:00:00', timeZone: 'Europe/Paris' },
        end: { dateTime: '2027-01-06T15:30:00', timeZone: 'Europe/Paris' },
        recurrence: ['RRULE:FREQ=WEEKLY;BYDAY=WE'],
      },
    });
    expect(fait.lecture).toBe('relire');
  });

  it('supprime, puis remet', async () => {
    const { source, appels } = ecrivain(evenement(), null, evenement({ etag: '"e9"' }));
    const fait = await source.supprimer('p', cible(), 'tout');
    expect(appels[1]).toMatchObject({ methode: 'DELETE', siVersion: '"e1"' });
    expect(appels[1]!.url.searchParams.get('sendUpdates')).toBe('none');
    expect(fait.lecture).toEqual({ evenements: [], partiel: true, retires: ['g1'] });
    expect(await fait.defaire()).toMatchObject({ evenements: [{ cle: 'g1' }] });
    expect(appels[2]).toMatchObject({ methode: 'PATCH', corps: { status: 'confirmed' } });
  });

  it('supprime toute une série', async () => {
    const { source, appels } = ecrivain(instance(), maitre(), null);
    const fait = await source.supprimer('p', deSerie, 'tout');
    expect(appels[2]!.methode).toBe('DELETE');
    expect(appels[2]!.url.pathname).toMatch(/\/events\/serie$/);
    expect(fait.lecture).toBe('relire');
    expect(fait.invitation('CANCEL', { adresse: 'moi@exemple.example', nom: null }, [])).toMatch(
      /^RRULE:FREQ=WEEKLY;BYDAY=TU/m,
    );
  });

  it('déjà supprimé ailleurs : c’est ce que Marc voulait', async () => {
    const { source, appels } = ecrivain(410);
    expect((await source.supprimer('p', cible(), 'tout')).lecture).toMatchObject({
      retires: ['g1'],
    });
    expect(appels).toHaveLength(1);
  });

  it('une répétition se lit sur la série', async () => {
    const { source, appels } = ecrivain(instance(), maitre());
    expect(await source.regle('p', deSerie.cle)).toBe('FREQ=WEEKLY;BYDAY=TU');
    expect(appels).toHaveLength(2);
  });

  it('refus de Google : la raison, en français', async () => {
    const { source } = ecrivain(evenement(), 403);
    await expect(source.modifier('p', cible(), 'tout', { titre: 'X' })).rejects.toThrow(
      new GesteImpossible(
        'Google n’autorise pas ce changement : seul l’organisateur peut le faire.',
      ),
    );
  });

  it('autorisation d’écriture absente : à reconnecter, sans rien demander à Google', async () => {
    const appels: string[] = [];
    const source = sourceGoogle(
      {
        ...ctx,
        secrets: {
          ...ctx.secrets,
          GOOGLE_SCOPE: 'https://www.googleapis.com/auth/calendar.readonly',
        },
      },
      {
        fetch: (url) => {
          appels.push(url);
          return Promise.resolve(Response.json({}));
        },
      },
    );
    await expect(source.supprimer('p', cible(), 'tout')).rejects.toThrow(
      'L’OS n’a pas le droit d’écrire dans Google Agenda : reconnectez le compte dans Paramètres > Connexions.',
    );
    expect(appels).toEqual([]);
  });
});
