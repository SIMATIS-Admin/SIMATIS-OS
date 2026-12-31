import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { buildApp } from '../app.js';
import { connexions } from '../connexions/schema.js';
import { configureConnexion } from '../connexions/service.js';
import { rendezVous } from '../crm/schema.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { createInstance } from '../instances/service.js';
import { createToken } from '../mcp/tokens.js';
import { decaler, jourDe } from '../pilotage/realisees.js';
import { SOURCE_RDV_LIBRE } from '../visio/enregistrement.js';
import { lirePeriode, type AgendaPeriode } from './periode.js';
import { agendaEvenements, agendas } from './schema.js';

type TextResult = { isError?: boolean; content: { type: string; text: string }[] };

describe('Agenda sur une période', () => {
  let t: TestApp;
  let propre: Instance;
  let mandat: Instance;

  const agenda = async (
    nom: string,
    plus: Partial<typeof agendas.$inferInsert> = {},
    i = propre,
  ): Promise<string> => {
    const [a] = await t.owner.db
      .insert(agendas)
      .values({
        instanceId: i.id,
        sorte: 'moi',
        fournisseur: 'infomaniak',
        cle: nom,
        nom,
        droits: 'modification',
        suivi: true,
        releveLe: new Date(),
        ...plus,
      })
      .returning({ id: agendas.id });
    return a!.id;
  };
  const evenement = (
    agendaId: string,
    cle: string,
    debut: string,
    plus: Partial<typeof agendaEvenements.$inferInsert> = {},
    i = propre,
  ) =>
    t.owner.db.insert(agendaEvenements).values({
      instanceId: i.id,
      agendaId,
      eventId: `ev:${cle}`,
      cle,
      uid: cle,
      titre: `Point ${cle}`,
      debut: new Date(debut),
      fin: new Date(new Date(debut).getTime() + 3_600_000),
      version: '1',
      ...plus,
    });
  const lire = (du = '2026-11-01', au = '2026-11-30') =>
    withInstance(t.app.db, propre.id, (tx) => lirePeriode(tx, { du, au }));
  const titres = async (...bornes: string[]) =>
    (await lire(...bornes)).rendezVous.map((r) => r.titre);

  beforeAll(async () => {
    t = await setupTestApp();
    propre = await createInstance(t.owner.db, { slug: 'pilote', nom: 'Pilote', type: 'propre' });
    mandat = await createInstance(t.owner.db, { slug: 'mandat', nom: 'Mandat', type: 'mandat' });
  });
  afterAll(() => t.drop());
  beforeEach(async () => {
    await t.owner.db.delete(agendas);
    await t.owner.db.delete(connexions);
    await t.owner.db.delete(rendezVous);
  });

  it('rend chaque rendez-vous à l’heure de Paris, avec son lieu, sa description et son agenda', async () => {
    const id = await agenda('Travail', { nomChoisi: 'Mon agenda' });
    await evenement(id, 'visite', '2026-11-03T08:00:00Z', {
      titre: 'Visite Acme',
      lieu: '1 rue Fictive, Exempleville',
      description: 'Venir en voiture',
    });
    await evenement(id, 'sans-rien', '2026-11-02T08:00:00Z', {
      titre: '',
      lienVisio: 'https://visio.example/1',
    });
    expect(await lire()).toEqual({
      agendas: [{ nom: 'Mon agenda', retireLe: null, enPanne: false }],
      rendezVous: [
        {
          debut: '2026-11-02 09:00',
          fin: '2026-11-02 10:00',
          journee: false,
          titre: '(sans titre)',
          lieu: null,
          description: null,
          visio: true,
          agenda: 'Mon agenda',
        },
        {
          debut: '2026-11-03 09:00',
          fin: '2026-11-03 10:00',
          journee: false,
          titre: 'Visite Acme',
          lieu: '1 rue Fictive, Exempleville',
          description: 'Venir en voiture',
          visio: false,
          agenda: 'Mon agenda',
        },
      ],
    });
  });

  it('compte le premier et le dernier jour en entier, à l’heure de Paris', async () => {
    const id = await agenda('Travail');
    await evenement(id, 'veille', '2026-10-31T21:30:00Z');
    await evenement(id, 'premier', '2026-10-31T23:30:00Z');
    await evenement(id, 'dernier', '2026-11-30T22:30:00Z');
    await evenement(id, 'lendemain', '2026-11-30T23:30:00Z');
    expect(await titres()).toEqual(['Point premier', 'Point dernier']);
  });

  it('une journée entière est une date, son dernier jour compris', async () => {
    const id = await agenda('Travail');
    await evenement(id, 'salon', '2026-11-09T23:00:00Z', {
      fin: new Date('2026-11-12T23:00:00Z'),
      journee: true,
    });
    expect((await lire()).rendezVous[0]).toMatchObject({
      debut: '2026-11-10',
      fin: '2026-11-12',
      journee: true,
    });
  });

  it('une série donne une ligne par date', async () => {
    const id = await agenda('Travail');
    for (const jour of ['02', '09', '16'])
      await evenement(id, `bureau-${jour}`, `2026-11-${jour}T08:00:00Z`, {
        uid: 'bureau',
        occurrence: `202611${jour}`,
        titre: 'Bureau',
      });
    expect((await lire()).rendezVous.map((r) => r.debut)).toEqual([
      '2026-11-02 09:00',
      '2026-11-09 09:00',
      '2026-11-16 09:00',
    ]);
  });

  it('un rendez-vous présent dans deux agendas sort une fois, depuis l’agenda principal', async () => {
    const autre = await agenda('Autre');
    const principal = await agenda('Principal', { principal: true });
    for (const id of [autre, principal]) await evenement(id, 'commun', '2026-11-03T08:00:00Z');
    // Une copie importée change d'uid et garde l'identifiant de l'OS.
    await evenement(autre, 'importe', '2026-11-04T08:00:00Z');
    await evenement(principal, 'importe', '2026-11-04T08:00:00Z', { uid: 'importe-ailleurs' });
    expect((await lire()).rendezVous.map((r) => r.agenda)).toEqual(['Principal', 'Principal']);
  });

  it('déplacé dans l’agenda principal, il sort à sa nouvelle date même si un autre retarde', async () => {
    const autre = await agenda('Relié', { sorte: 'relie', fournisseur: 'lien' });
    const principal = await agenda('Principal', { principal: true });
    await evenement(autre, 'deplace', '2026-11-03T08:00:00Z');
    await evenement(principal, 'deplace', '2026-11-10T08:00:00Z');
    await evenement(principal, 'entre-deux', '2026-11-05T08:00:00Z');
    expect((await lire()).rendezVous.map((r) => r.debut)).toEqual([
      '2026-11-05 09:00',
      '2026-11-10 09:00',
    ]);
  });

  it('rend aussi un rendez-vous de l’OS qu’aucun agenda n’a reçu', async () => {
    const id = await agenda('Travail');
    const fiche = (eventId: string, plus: Partial<typeof rendezVous.$inferInsert> = {}) =>
      t.owner.db.insert(rendezVous).values({
        instanceId: propre.id,
        eventId,
        titre: `Fiche ${eventId}`,
        debut: new Date('2026-11-12T08:00:00Z'),
        fin: new Date('2026-11-12T09:00:00Z'),
        lieu: '1 rue Fictive, Exempleville',
        statut: 'rdv',
        ...plus,
      });
    await fiche('os:refuse');
    await fiche('os:ignore', { statut: 'ignore' });
    // Un enregistrement lancé hors agenda n'est pas un rendez-vous prévu.
    await fiche('os:libre', { source: SOURCE_RDV_LIBRE });
    await fiche('os:copie');
    await evenement(id, 'copie', '2026-11-13T08:00:00Z', { idOs: 'os:copie' });
    const lu = await lire();
    expect(lu.rendezVous.map((r) => [r.debut, r.titre, r.lieu, r.agenda])).toEqual([
      ['2026-11-12 09:00', 'Fiche os:refuse', '1 rue Fictive, Exempleville', 'SIMATIS OS'],
      ['2026-11-13 09:00', 'Point copie', null, 'Travail'],
    ]);
  });

  it('sans les rendez-vous déclinés ou supprimés, les agendas non cochés ni les jours fériés', async () => {
    const id = await agenda('Travail');
    await evenement(id, 'tenu', '2026-11-03T08:00:00Z', { maReponse: 'oui' });
    await evenement(id, 'decline', '2026-11-03T08:00:00Z', { maReponse: 'non' });
    await evenement(id, 'supprime', '2026-11-03T08:00:00Z', { supprimeLe: new Date() });
    await evenement(await agenda('Collègue', { suivi: false }), 'collegue', '2026-11-03T08:00:00Z');
    await evenement(await agenda('Fériés', { genre: 'feries' }), 'ferie', '2026-11-03T08:00:00Z');
    const lu = await lire();
    expect(lu.rendezVous.map((r) => r.titre)).toEqual(['Point tenu']);
    expect(lu.agendas.map((a) => a.nom)).toEqual(['Travail']);
  });

  it('garde ce qu’un agenda retiré disait jusqu’à son retrait, et le signale', async () => {
    await agenda('Travail');
    const ancien = await agenda('Ancien bureau', {
      fournisseur: 'google',
      supprimeLe: new Date('2026-11-20T10:00:00Z'),
    });
    await evenement(ancien, 'avant', '2026-11-19T08:00:00Z');
    await evenement(ancien, 'apres', '2026-11-24T08:00:00Z');
    const lu = await lire();
    expect(lu.rendezVous.map((r) => [r.titre, r.agenda])).toEqual([
      ['Point avant', 'Ancien bureau'],
    ]);
    expect(lu.agendas).toEqual([
      { nom: 'Ancien bureau', retireLe: '2026-11-20', enPanne: false },
      { nom: 'Travail', retireLe: null, enPanne: false },
    ]);
  });

  it('cite un agenda retiré qui prévoyait quelque chose après son retrait', async () => {
    const ancien = await agenda('Ancien bureau', {
      fournisseur: 'google',
      supprimeLe: new Date('2026-11-05T10:00:00Z'),
    });
    await evenement(ancien, 'apres', '2026-11-12T08:00:00Z');
    expect(await lire()).toEqual({
      agendas: [{ nom: 'Ancien bureau', retireLe: '2026-11-05', enPanne: false }],
      rendezVous: [],
    });
  });

  it('ne cite pas un agenda retiré qui n’apporte rien', async () => {
    const id = await agenda('Travail');
    const ancien = await agenda('Ancien', { fournisseur: 'google', supprimeLe: new Date() });
    for (const a of [id, ancien]) await evenement(a, 'copie', '2026-11-03T08:00:00Z');
    const lu = await lire();
    expect(lu.rendezVous.map((r) => r.agenda)).toEqual(['Travail']);
    expect(lu.agendas.map((a) => a.nom)).toEqual(['Travail']);
  });

  it('ce que l’agenda actuel sait d’un rendez-vous l’emporte sur l’agenda retiré', async () => {
    const id = await agenda('Travail');
    const ancien = await agenda('Ancien', { fournisseur: 'google', supprimeLe: new Date() });
    for (const cle of ['inconnu', 'supprime', 'deplace', 'decline', 'autre-identifiant'])
      await evenement(ancien, cle, '2026-11-03T08:00:00Z');
    await evenement(id, 'supprime', '2026-11-03T08:00:00Z', { supprimeLe: new Date() });
    await evenement(id, 'deplace', '2026-12-03T08:00:00Z');
    await evenement(id, 'decline', '2026-11-03T08:00:00Z', { maReponse: 'non' });
    await evenement(id, 'autre-identifiant', '2026-12-03T08:00:00Z', { eventId: 'ev:nouveau' });
    await evenement(ancien, 'importe', '2026-11-03T08:00:00Z');
    await evenement(id, 'importe', '2026-12-03T08:00:00Z', { uid: 'importe-ailleurs' });
    expect(await titres()).toEqual(['Point inconnu']);
  });

  it('rend le texte d’une description, coupé quand il est long', async () => {
    const id = await agenda('Travail');
    await evenement(id, 'html', '2026-11-03T08:00:00Z', {
      description: '<p>Venir\n en <b>voiture</b></p><p>Parking</p>',
    });
    await evenement(id, 'long', '2026-11-04T08:00:00Z', { description: 'a'.repeat(2000) });
    await evenement(id, 'vide', '2026-11-05T08:00:00Z', { description: '<br>' });
    const [html, long, vide] = (await lire()).rendezVous.map((r) => r.description);
    expect(html).toBe('Venir en voiture Parking');
    expect(long).toBe(`${'a'.repeat(499)}…`);
    expect(vide).toBeNull();
  });

  it('dit quel agenda le dernier relevé n’a pas pu lire', async () => {
    await agenda('Travail', { erreur: 'Panne fictive' });
    expect((await lire()).agendas).toEqual([{ nom: 'Travail', retireLe: null, enPanne: true }]);
  });

  describe('outil MCP agenda_periode', () => {
    let app: FastifyInstance;
    let base: string;
    const clients: Client[] = [];
    const jeton = async (slug: string) => {
      const { token } = await createToken(t.owner.db, {
        nom: slug,
        portee: 'instance',
        instanceSlug: slug,
      });
      const c = new Client({ name: 'test', version: '0' });
      await c.connect(
        new StreamableHTTPClientTransport(new URL('/mcp', base), {
          requestInit: { headers: { Authorization: `Bearer ${token}` } },
        }),
      );
      clients.push(c);
      return c;
    };
    const appeler = async (c: Client, du: string, au: string) => {
      const r = (await c.callTool({
        name: 'agenda_periode',
        arguments: { du, au },
      })) as TextResult;
      return { erreur: r.isError === true, texte: r.content[0]?.text ?? '' };
    };
    const brancher = async (i: Instance, fournisseur = 'infomaniak-agenda') => {
      await withInstance(t.app.db, i.id, (tx) =>
        configureConnexion(tx, { kind: 'agenda', fournisseur, reglages: {} }),
      );
      // Copie toute fraîche : aucun relevé ne part pendant l'essai.
      await t.owner.db.update(connexions).set({ derniereSynchro: new Date(), etat: 'ok' });
    };
    const aujourdhui = jourDe(new Date());
    const hier = decaler(aujourdhui, -1);
    let pilote: Client;

    beforeAll(async () => {
      app = buildApp({
        pool: t.app.pool,
        db: t.app.db,
        version: 'test',
        lectureRole: t.lectureRole,
      });
      base = await app.listen({ host: '127.0.0.1', port: 0 });
      pilote = await jeton('pilote');
    });
    afterAll(async () => {
      await Promise.all(clients.map((c) => c.close()));
      await app.close();
    });

    it('ne lit que l’espace du jeton', async () => {
      await brancher(propre);
      await brancher(mandat);
      await evenement(await agenda('À moi'), 'moi', `${hier}T10:00:00Z`);
      await evenement(
        await agenda('Au mandat', {}, mandat),
        'mandat',
        `${hier}T10:00:00Z`,
        {},
        mandat,
      );
      const lire = async (c: Client) =>
        (JSON.parse((await appeler(c, hier, hier)).texte) as AgendaPeriode).rendezVous.map(
          (r) => r.titre,
        );
      expect(await lire(pilote)).toEqual(['Point moi']);
      expect(await lire(await jeton('mandat'))).toEqual(['Point mandat']);
    });

    it('accepte un mois entier, refuse au-delà, à l’envers, ou hors de ce que l’OS garde', async () => {
      await brancher(propre);
      expect((await appeler(pilote, decaler(hier, -30), hier)).erreur).toBe(false);
      for (const [du, au, raison] of [
        [decaler(hier, -31), hier, '31 jours au plus'],
        [hier, decaler(hier, -1), 'avant'],
        [decaler(hier, -430), decaler(hier, -405), 'ne garde'],
        // La copie s'arrête à ce jour-là, à minuit.
        [decaler(aujourdhui, 550), decaler(aujourdhui, 550), 'ne garde'],
        ['2026-02-30', '2026-03-01', 'du'],
      ] as const)
        expect(await appeler(pilote, du, au)).toEqual({
          erreur: true,
          texte: expect.stringContaining(raison) as string,
        });
    });

    it('sans agenda branché : le dit ; dans une démonstration : rien', async () => {
      expect(await appeler(pilote, hier, hier)).toEqual({
        erreur: true,
        texte: 'Agenda non configurée pour Pilote.',
      });
      const demo = await createInstance(t.owner.db, {
        slug: 'demo-fictive',
        nom: 'Démo',
        type: 'prospect',
      });
      await brancher(demo, 'fake');
      expect(JSON.parse((await appeler(await jeton('demo-fictive'), hier, hier)).texte)).toEqual({
        copieDu: null,
        alerte: null,
        agendas: [],
        rendezVous: [],
      });
    });

    it('dit de quand date la copie, et ce que le dernier relevé a raté', async () => {
      await brancher(propre);
      const lire = async () => JSON.parse((await appeler(pilote, hier, hier)).texte) as unknown;
      expect(await lire()).toMatchObject({
        copieDu: expect.stringMatching(/^\d{4}-\d\d-\d\d \d\d:\d\d$/) as string,
        alerte: null,
      });
      await t.owner.db.update(connexions).set({ derniereErreur: 'Accès refusé (fictif)' });
      expect(await lire()).toMatchObject({ alerte: 'Accès refusé (fictif)' });
      // Trop vieille, elle ne sert plus : mieux vaut ne rien rendre.
      await t.owner.db.update(connexions).set({
        derniereSynchro: new Date(Date.now() - 48 * 3_600_000),
        derniereTentative: new Date(),
      });
      const r = await appeler(pilote, hier, hier);
      expect(r).toMatchObject({ erreur: true });
      expect(r.texte).toContain('Agenda pas relu depuis');
    });
  });
});
