import Fastify, { type FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { createInstance } from '../instances/service.js';
import { tournerAgendas } from './acces.js';
import type { EvenementVu } from './ecran.js';
import type { AgendaVue } from './lecture.js';
import { lireLien, type ReponseLien } from './lien.js';
import { registerAgendaRoutes } from './routes.js';
import { agendaEvenements, agendas } from './schema.js';

const LIEN = 'https://agenda.exemple.example/secret-fictif/basic.ics';
const MIN = 60_000;
const jour = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const compact = (j: string) => j.replaceAll('-', '');
const ics = (titre: string, plus = '') =>
  [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'X-WR-CALNAME:Alternantes',
    'BEGIN:VEVENT',
    'UID:cours@exemple.example',
    `DTSTART:${compact(jour(2))}T080000Z`,
    `DTEND:${compact(jour(2))}T110000Z`,
    ...(plus ? [plus] : []),
    `SUMMARY:${titre}`,
    'END:VEVENT',
    'END:VCALENDAR',
    '',
  ].join('\r\n');
const reponse = (corps: string, plus: Partial<ReponseLien> = {}): ReponseLien => ({
  statut: 200,
  entetes: {},
  corps,
  ...plus,
});

describe('Lire un agenda par son lien', () => {
  const lire = (r: ReponseLien | ((url: URL) => ReponseLien), lien = LIEN) =>
    lireLien(lien, null, (url) => Promise.resolve(typeof r === 'function' ? r(url) : r));

  it('webcal:// est du https ; une redirection se suit', async () => {
    const vues: string[] = [];
    const lu = await lire((url) => {
      vues.push(url.href);
      return vues.length === 1
        ? reponse('', { statut: 302, entetes: { location: '/ailleurs.ics' } })
        : reponse(ics('Cours'), { entetes: { etag: '"1"' } });
    }, 'webcal://agenda.exemple.example/a.ics');
    expect(vues).toEqual([
      'https://agenda.exemple.example/a.ics',
      'https://agenda.exemple.example/ailleurs.ics',
    ]);
    expect(lu).toMatchObject({ nom: 'Alternantes', repere: '"1"' });
  });

  it.each([
    ['http://agenda.exemple.example/a.ics', 'https://'],
    ['https://moi:secret@agenda.exemple.example/a.ics', 'https://'],
    ['https://agenda.exemple.example:8443/a.ics', 'https://'],
    ['pas un lien', 'https://'],
  ])('refuse %s', async (lien, message) => {
    await expect(lire(reponse(ics('x')), lien)).rejects.toThrow(message);
  });

  it.each([
    [reponse('<html>Connexion</html>'), 'une page, pas un agenda'],
    [reponse('', { statut: 404 }), 'ne donne plus accès'],
    [reponse('', { statut: 500 }), 'erreur (500)'],
    [reponse('BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nEND:VCALENDAR'), 'abîmé'],
    [reponse('', { statut: 302, entetes: { location: LIEN } }), 'sans fin'],
    [reponse('', { statut: 302, entetes: { location: 'http://10.0.0.1/' } }), 'https://'],
  ])('dit pourquoi', async (r, message) => {
    await expect(lire(r)).rejects.toThrow(message);
  });

  // Le vrai réseau, mais vers cette machine : rien ne sort.
  it.each([
    'https://127.0.0.1/a.ics',
    'https://[::ffff:127.0.0.1]/a.ics',
    'https://localhost/a.ics',
  ])('n’ouvre jamais %s', async (lien) => {
    await expect(lireLien(lien, null)).rejects.toThrow('réseau privé');
  });
});

describe('Agendas reliés et agendas de l’OS', () => {
  let t: TestApp;
  let app: FastifyInstance;
  let siege: Instance;
  let servi: ReponseLien | Error;
  const demandes: Record<string, string>[] = [];
  const telecharger = (_url: URL, entetes: Record<string, string>) => {
    demandes.push(entetes);
    return servi instanceof Error ? Promise.reject(servi) : Promise.resolve(servi);
  };
  type Reponse = { id: string; error?: string; agendas: AgendaVue[]; evenements: EvenementVu[] };
  const appel = async (
    method: 'GET' | 'POST' | 'DELETE' | 'PATCH',
    quoi: string,
    payload?: object,
  ) => {
    const r = await app.inject({
      method,
      url: `/api/i/siege/${quoi}`,
      ...(payload ? { payload } : {}),
    });
    return { ...r.json<Reponse>(), code: r.statusCode, brut: r.body };
  };
  const vus = async (du = jour(0), au = jour(20)) =>
    (await appel('GET', `agenda?du=${du}&au=${au}`)).evenements.map((e) => e.titre);
  const tourner = (dans: number) =>
    tournerAgendas(
      t.app.db,
      { secretsDir: '/inexistant', telecharger },
      (e) => {
        throw e;
      },
      new Date(Date.now() + dans),
    );

  beforeAll(async () => {
    t = await setupTestApp();
    siege = await createInstance(t.owner.db, { slug: 'siege', nom: 'Siège', type: 'propre' });
    app = Fastify();
    registerAgendaRoutes(app, { db: t.app.db, secretsDir: '/inexistant', telecharger });
  });
  afterAll(async () => {
    await app.close();
    await t.drop();
  });
  beforeEach(async () => {
    await t.owner.db.delete(agendas);
    demandes.length = 0;
    servi = reponse(ics('Cours'), { entetes: { etag: '"1"' } });
  });

  it('par lien : lu aussitôt, sans jamais rendre le lien', async () => {
    const r = await appel('POST', 'agendas', { lien: LIEN });
    expect(r.agendas).toMatchObject([
      {
        nom: 'Alternantes',
        sorte: 'relie',
        droits: 'lecture',
        suivi: false,
        site: 'agenda.exemple.example',
        supprimable: true,
      },
    ]);
    expect(r.brut).not.toContain('secret-fictif');
    expect(await vus()).toEqual(['Cours']);
    servi = reponse('<html>', {});
    expect(await appel('POST', 'agendas', { lien: 'https://autre.example/' })).toMatchObject({
      code: 400,
      error: expect.stringContaining('pas un agenda') as string,
    });
  });

  it('relu toutes les trente minutes ; une panne garde la dernière lecture', async () => {
    await appel('POST', 'agendas', { lien: LIEN });
    await tourner(10 * MIN);
    expect(demandes).toHaveLength(1);
    servi = reponse('', { statut: 304 });
    await tourner(30 * MIN);
    expect(demandes[1]).toMatchObject({ 'if-none-match': '"1"' });
    expect(await vus()).toEqual(['Cours']);
    servi = reponse(ics('Examen'));
    await tourner(60 * MIN);
    expect(await vus()).toEqual(['Examen']);
    servi = reponse('', { statut: 404 });
    await tourner(90 * MIN);
    expect(await vus()).toEqual(['Examen']);
    expect((await appel('GET', 'agendas')).agendas[0]!.erreur).toContain('ne donne plus accès');
  });

  it('retiré, puis remis', async () => {
    const { id } = await appel('POST', 'agendas', { lien: LIEN, nom: 'Mes alternantes' });
    expect((await appel('DELETE', `agendas/${id}`)).agendas).toEqual([]);
    expect(await vus()).toEqual([]);
    expect((await appel('POST', `agendas/${id}/retour`)).agendas).toMatchObject([
      { nom: 'Mes alternantes' },
    ]);
    expect(await vus()).toEqual(['Cours']);
    expect((await appel('DELETE', `agendas/${siege.id}`)).code).toBe(404);
  });

  it('un agenda de l’OS reçoit des rendez-vous sans agenda branché, et ses séries avancent', async () => {
    const { id, agendas: lus } = await appel('POST', 'agendas', {
      genre: 'salle',
      nom: 'Salle de réunion',
      couleur: '#5f6b1f',
    });
    expect(lus).toMatchObject([{ genre: 'salle', sorte: 'os', suivi: false, couleur: '#5f6b1f' }]);
    const cree = await appel('POST', 'agenda/evenements', {
      id: '00000000-0000-4000-8000-000000000001',
      agendaId: id,
      saisie: {
        titre: 'Réunion',
        description: null,
        lieu: null,
        debut: `${jour(1)}T09:00:00Z`,
        fin: `${jour(1)}T10:00:00Z`,
        journee: false,
        repetition: { rythme: 'semaine', jusquau: null },
        invites: [],
        rappelMin: null,
        occupe: true,
        lienVisio: null,
      },
    });
    expect(cree.code).toBe(201);
    expect(await vus()).toEqual(['Réunion', 'Réunion', 'Réunion']);
    const derniere = () =>
      withInstance(t.app.db, siege.id, (tx) =>
        tx.select({ debut: agendaEvenements.debut }).from(agendaEvenements),
      ).then((l) => Math.max(...l.map((e) => e.debut.getTime())));
    const avant = await derniere();
    await tourner(14 * 24 * 60 * MIN);
    expect(await derniere()).toBeGreaterThan(avant);
  });

  it('jours fériés : calculés, un seul calendrier, rien à modifier', async () => {
    await appel('POST', 'agendas', { genre: 'feries', alsaceMoselle: false });
    expect(await vus('2027-03-22', '2027-04-04')).toEqual(['Lundi de Pâques']);
    const { agendas: lus } = await appel('POST', 'agendas', {
      genre: 'feries',
      alsaceMoselle: true,
    });
    expect(lus).toMatchObject([{ nom: 'Jours fériés', genre: 'feries', droits: 'lecture' }]);
    expect(await vus('2027-03-22', '2027-04-04')).toEqual(['Vendredi saint', 'Lundi de Pâques']);
  });
});
