import { describe, expect, it } from 'vitest';
import type { FetchLike } from '../connecteurs/google/oauth.js';
import type { Instance } from '../instances/schema.js';
import { sourceGoogle } from './google.js';

const ctx = {
  instance: { nom: 'Siège' } as Instance,
  secrets: { GOOGLE_CLIENT_ID: 'c', GOOGLE_CLIENT_SECRET: 's', GOOGLE_REFRESH_TOKEN: 'r' },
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
