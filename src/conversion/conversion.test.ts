import { deposerReunion } from '../inbox/reunions.js';
import { statutsAgenda } from './classement-rdv.js';
import type { Evenement } from '../connecteurs/google/google.js';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { fauxAgendaGoogle, oublierReleves } from '../../test/google-agenda.js';
import { buildApp } from '../app.js';
import { configureConnexion } from '../connexions/service.js';
import { withInstance } from '../db/context.js';
import { seedDemoIfEmpty } from '../demo/seed.js';
import { getInstanceBySlug } from '../instances/service.js';
import { writeGoogleAppSecret, writeGoogleToken } from '../secrets.js';
import { getFiche } from '../crm/fiches.js';
import { transfererRendezVous } from '../crm/rdv-liens.js';
import {
  compterATrier,
  creerRendezVousOs,
  getRendezVous,
  listerRendezVous,
  RdvIndisponible,
} from './rdv.js';

type Row = Record<string, unknown>;

describe('Rendez-vous and Devis', () => {
  let t: TestApp;
  let app: FastifyInstance;
  let secretsDir: string;

  const send = async (
    method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE',
    url: string,
    payload?: unknown,
  ) => {
    const res = await app.inject({ method, url, payload: payload as object });
    return { status: res.statusCode, body: res.json<Row & Row[]>() };
  };
  const oppOf = async (slug: string) => {
    const { rows } = await t.owner.pool.query<{ id: string; contact_id: string }>(
      "select o.id, o.contact_id from opportunites o join instances i on i.id = o.instance_id where i.slug = $1 and o.clos is null and o.etape in ('qualification', 'proposition', 'negociation') and o.contact_id is not null order by o.titre limit 1",
      [slug],
    );
    if (!rows[0]) throw new Error('no open deal');
    return rows[0];
  };

  beforeAll(async () => {
    t = await setupTestApp();
    await seedDemoIfEmpty(t.owner.db);
    secretsDir = await mkdtemp(path.join(tmpdir(), 'simatis-conversion-'));
    app = buildApp({ pool: t.app.pool, db: t.app.db, version: 'test', secretsDir });
  });

  afterAll(async () => {
    await app.close();
    await t.drop();
    await rm(secretsDir, { recursive: true, force: true });
  });

  it('has no quotes outside SIMATIS’s own instance', async () => {
    expect((await send('GET', '/api/i/helioval/devis')).status).toBe(404);
    expect(
      (await send('POST', '/api/i/helioval/devis', { opportuniteId: crypto.randomUUID() })).status,
    ).toBe(404);
  });

  it('prepares a quote without prices, refuses to validate it until every price is set', async () => {
    const opp = await oppOf('simatis');
    const created = await send('POST', '/api/i/simatis/devis', { opportuniteId: opp.id });
    expect(created.status).toBe(200);
    expect(created.body.existant).toBe(false);
    const id = created.body.id as string;
    expect(created.body.lignes).toEqual([expect.objectContaining({ prixUnitaire: null })]);

    const again = await send('POST', '/api/i/simatis/devis', { opportuniteId: opp.id });
    expect(again.body).toMatchObject({ id, existant: true });

    const tooSoon = await send('POST', `/api/i/simatis/devis/${id}/valider`);
    expect(tooSoon.status).toBe(400);
    expect(tooSoon.body.error).toMatch(/prix/);

    const lu = (await send('GET', `/api/i/simatis/devis/${id}`)).body;
    const champs = [
      'titre',
      'contexte',
      'objectifs',
      'inclus',
      'exclu',
      'livrables',
      'debut',
      'duree',
      'lignes',
      'remisePct',
      'acomptePct',
      'frais',
      'validiteJours',
      'clauses',
    ];
    const contenu = Object.fromEntries(champs.map((c) => [c, lu[c]]));
    const lignes = (lu.lignes as Row[]).map((l) => ({ ...l, prixUnitaire: 4500 }));
    const saved = await send('PUT', `/api/i/simatis/devis/${id}`, {
      ...contenu,
      inclus: 'Une prestation fictive',
      lignes,
    });
    expect(saved.status).toBe(200);
    expect((await send('POST', `/api/i/simatis/devis/${id}/valider`)).status).toBe(200);
    const list = await send('GET', '/api/i/simatis/devis');
    expect(list.body[0]).toMatchObject({ statut: 'valide' });
    expect((list.body[0] as Row).totaux).toMatchObject({ ht: 4500, prixManquant: false });
    const refused = await send('PUT', `/api/i/simatis/devis/${id}`, {
      ...contenu,
      inclus: 'Autre',
      lignes,
    });
    expect(refused.status).toBe(400);
    expect((await send('GET', `/api/i/simatis/devis/${id}`)).body.inclus).toBe(
      'Une prestation fictive',
    );
    expect((await send('PUT', `/api/i/simatis/devis/${id}`, { titre: '' })).status).toBe(400);
  });

  it('refuses to prepare a quote from a Radar affair', async () => {
    const { rows } = await t.owner.pool.query<{ id: string }>(
      "select o.id from opportunites o join instances i on i.id = o.instance_id where i.slug = 'simatis' and o.clos is null and o.etape in ('detection', 'prospection') limit 1",
    );
    if (!rows[0]) throw new Error('no Radar affair');
    const response = await send('POST', '/api/i/simatis/devis', { opportuniteId: rows[0].id });
    expect(response.status).toBe(400);
    expect(response.body.error).toMatch(/Pipeline/);
  });

  it('sends a quote only once the pilot validates the L2 proposal', async () => {
    const [devis] = (await send('GET', '/api/i/simatis/devis')).body;
    const proposal = await send('POST', `/api/i/simatis/devis/${devis?.id as string}/transmettre`);
    expect(proposal.body).toMatchObject({
      type: 'devis.transmettre',
      niveau: 'L2',
      statut: 'proposee',
    });
    expect((await send('GET', '/api/i/simatis/devis')).body[0]).toMatchObject({ statut: 'valide' });

    const decided = await send(
      'POST',
      `/api/i/simatis/propositions/${proposal.body.id as string}/decision`,
      {
        decision: 'valider',
      },
    );
    expect(decided.body).toMatchObject({ statut: 'appliquee' });
    expect((await send('GET', '/api/i/simatis/devis')).body[0]).toMatchObject({
      statut: 'transmis',
    });
    const { rows } = await t.owner.pool.query<{ etape: string }>(
      'select etape from opportunites where id = (select opportunite_id from devis limit 1)',
    );
    expect(rows[0]?.etape).toBe('proposition');
  });

  it('creates a new version of a validated quote and rejects unknown ids', async () => {
    const [devis] = (await send('GET', '/api/i/simatis/devis')).body;
    const v2 = await send('POST', `/api/i/simatis/devis/${devis?.id as string}/version`);
    expect(v2.status).toBe(200);
    expect(v2.body).toMatchObject({ version: 2, statut: 'brouillon' });
    const inconnu = await send('GET', `/api/i/simatis/devis/${crypto.randomUUID()}`);
    expect(inconnu.status).toBe(400);
    expect(inconnu.body.error).toMatch(/introuvable/);
    expect(
      (await send('POST', `/api/i/helioval/devis/${devis?.id as string}/version`)).status,
    ).toBe(404);
  });

  it('serves the quote as a PDF, only for the own instance', async () => {
    const opp = await oppOf('simatis');
    const created = await send('POST', '/api/i/simatis/devis', { opportuniteId: opp.id });
    const id = created.body.id as string;
    const pdf = await app.inject({ method: 'GET', url: `/api/i/simatis/devis/${id}/pdf` });
    expect(pdf.statusCode).toBe(200);
    expect(pdf.headers['content-type']).toBe('application/pdf');
    expect(pdf.headers['content-disposition']).toMatch(/devis-.*\.pdf/);
    expect(pdf.headers['cache-control']).toBe('private, no-store');
    expect(pdf.headers['x-content-type-options']).toBe('nosniff');
    expect(pdf.rawPayload.subarray(0, 5).toString()).toBe('%PDF-');
    expect(
      (await app.inject({ method: 'GET', url: `/api/i/simatis/devis/${crypto.randomUUID()}/pdf` }))
        .statusCode,
    ).toBe(400);
    expect(
      (await app.inject({ method: 'GET', url: `/api/i/helioval/devis/${id}/pdf` })).statusCode,
    ).toBe(404);
  });

  it('records the client answer on a sent quote: refused closes the affair as lost', async () => {
    const { rows } = await t.owner.pool.query<{ id: string }>(
      "select id from devis where statut = 'transmis' limit 1",
    );
    const id = rows[0]!.id;
    expect(
      (await send('POST', `/api/i/simatis/devis/${id}/conclure`, { issue: 'peut-etre' })).status,
    ).toBe(400);
    expect(
      (await send('POST', `/api/i/helioval/devis/${id}/conclure`, { issue: 'refuse' })).status,
    ).toBe(404);
    const refuse = await send('POST', `/api/i/simatis/devis/${id}/conclure`, {
      issue: 'refuse',
      motif: 'Budget gelé',
    });
    expect(refuse.status).toBe(200);
    expect(refuse.body).toMatchObject({ statut: 'refuse' });
    const { rows: opp } = await t.owner.pool.query<{ clos: string }>(
      'select clos from opportunites where id = (select opportunite_id from devis where id = $1)',
      [id],
    );
    expect(opp[0]?.clos).toBe('perdu');
    expect(
      (await send('POST', `/api/i/simatis/devis/${id}/conclure`, { issue: 'accepte' })).status,
    ).toBe(400);
  });

  it('serves the quote settings and libraries, only for the own instance', async () => {
    expect((await send('GET', '/api/i/helioval/devis/parametres')).status).toBe(404);
    const vide = await send('GET', '/api/i/simatis/devis/parametres');
    expect(vide.status).toBe(200);
    expect(vide.body.reglages).toMatchObject({ tvaPct: 20, numerotation: 'DEV-{AAAA}-{NNN}' });

    const mauvais = await send('PUT', '/api/i/simatis/devis/parametres/reglages', {
      numerotation: 'SANS-COMPTEUR',
      mentions: '',
      tvaPct: 20,
      validiteJours: 30,
      acomptePct: 0,
    });
    expect(mauvais.status).toBe(400);

    const clause = await send('POST', '/api/i/simatis/devis/parametres/clauses', {
      titre: 'Paiement',
      texte: 'À 30 jours.',
      parDefaut: true,
      ordre: 1,
    });
    expect(clause.status).toBe(200);
    const modif = await send(
      'PUT',
      `/api/i/simatis/devis/parametres/clauses/${clause.body.id as string}`,
      { titre: 'Paiement', texte: 'À 45 jours.', parDefaut: true, ordre: 1 },
    );
    expect(modif.body.texte).toBe('À 45 jours.');
    const modele = await send('POST', '/api/i/simatis/devis/parametres/modeles', {
      nom: 'Modèle fictif',
      contexte: '',
      objectifs: '',
      inclus: 'Une prestation',
      exclu: '',
      livrables: '',
      duree: '',
      lignes: [{ libelle: 'Phase', unite: 'jour', quantite: 2 }],
    });
    expect(modele.status).toBe(200);
    const lu = await send('GET', '/api/i/simatis/devis/parametres');
    expect((lu.body.clauses as Row[]).length).toBe(1);
    expect((lu.body.modeles as Row[]).length).toBe(1);
    expect(
      (await send('DELETE', `/api/i/simatis/devis/parametres/modeles/${modele.body.id as string}`))
        .status,
    ).toBe(200);
    expect(
      (await send('DELETE', `/api/i/simatis/devis/parametres/clauses/${clause.body.id as string}`))
        .status,
    ).toBe(200);
  });

  it('links agenda meetings to contacts and deals, and turns a compte rendu into a task proposal', async () => {
    const { rows } = await t.owner.pool.query<{ email: string; id: string }>(
      "select c.email, c.id from contacts c join instances i on i.id = c.instance_id join opportunites o on o.contact_id = c.id and o.clos is null where i.slug = 'helioval' limit 1",
    );
    const contact = rows[0];
    if (!contact) throw new Error('no contact');
    const instance = await getInstanceBySlug(t.app.db, 'helioval');
    if (!instance) throw new Error('no instance');
    await withInstance(t.app.db, instance.id, (tx) =>
      configureConnexion(tx, { kind: 'agenda', fournisseur: 'google-agenda', reglages: {} }),
    );
    await writeGoogleAppSecret(secretsDir, 'GOCSPX-fictif');
    await writeFile(path.join(secretsDir, 'helioval.google.json'), '{"refresh_token":"r"}');
    const fetch = fauxAgendaGoogle(() => [
      {
        id: 'evt-1',
        summary: 'Point projet',
        start: { dateTime: '2026-10-12T08:00:00Z' },
        end: { dateTime: '2026-10-12T09:00:00Z' },
        attendees: [
          { email: 'moi@example.fr', self: true },
          { email: contact.email.toUpperCase() },
        ],
      },
      {
        id: 'evt-creneau',
        summary: 'Bureau réservé',
        start: { dateTime: '2026-10-12T07:00:00Z' },
        end: { dateTime: '2026-10-12T15:00:00Z' },
      },
    ]);
    const list = await listerRendezVous(
      t.app.db,
      instance,
      { secretsDir, realWrites: false, fetch },
      new Date('2026-10-09T08:00:00Z'),
    );
    expect(list.etat).toBe('ok');
    // A slot of more than two hours is a booking, not a meeting to prepare.
    expect(list.rdv.map((r) => r.id)).toEqual(['evt-1']);
    expect(list.rdv[0]).toMatchObject({
      id: 'evt-1',
      contact: { id: contact.id },
      compteRendu: false,
    });
    expect(list.rdv[0]?.opportunite?.titre).toBeTruthy();

    const prep = await send(
      'GET',
      `/api/i/helioval/opportunites/${list.rdv[0]?.opportunite?.id as string}/preparation`,
    );
    expect(prep.status).toBe(200);
    expect(prep.body).toHaveProperty('aCreuser');

    const cr = await send('POST', '/api/i/helioval/rendez-vous/evt-1/compte-rendu', {
      titre: 'Point projet',
      texte: 'Besoin confirmé, proposition en deux options attendue.',
      contactId: contact.id,
      opportuniteId: list.rdv[0]?.opportunite?.id,
    });
    expect(cr.body).toMatchObject({ type: 'crm.tache', statut: 'proposee' });
    const again = await listerRendezVous(
      t.app.db,
      instance,
      { secretsDir, realWrites: false, fetch },
      new Date('2026-10-09T08:00:00Z'),
    );
    expect(again.rdv[0]?.compteRendu).toBe(true);
    expect(
      (await send('POST', '/api/i/helioval/rendez-vous/evt-1/compte-rendu', { titre: 'x' })).status,
    ).toBe(400);

    // Linked by hand to a company: it wins over the guests' emails, until unlinked.
    const ent = await t.owner.pool.query<{ id: string; nom: string }>(
      "select e.id, e.nom from entreprises e join instances i on i.id = e.instance_id where i.slug = 'helioval' order by e.nom limit 1",
    );
    const entreprise = ent.rows[0];
    if (!entreprise) throw new Error('no company');
    const lien = (corps: unknown) => send('PUT', '/api/i/helioval/rendez-vous/evt-1/lien', corps);
    expect((await lien({ contactId: null, entrepriseId: entreprise.id })).status).toBe(200);
    const lister = () =>
      listerRendezVous(
        t.app.db,
        instance,
        { secretsDir, realWrites: false, fetch },
        new Date('2026-10-09T08:00:00Z'),
      );
    expect((await lister()).rdv[0]).toMatchObject({
      contact: null,
      entreprise: { id: entreprise.id, nom: entreprise.nom },
      lienManuel: true,
    });
    // Linked by hand to the deal's contact: the open deal is still found for the preparation.
    expect((await lien({ contactId: contact.id, entrepriseId: null })).status).toBe(200);
    expect((await lister()).rdv[0]).toMatchObject({
      contact: { id: contact.id },
      lienManuel: true,
      opportunite: { id: list.rdv[0]?.opportunite?.id },
    });
    expect((await lien({ contactId: null, entrepriseId: null })).status).toBe(200);
    expect((await lister()).rdv[0]).toMatchObject({
      contact: { id: contact.id },
      lienManuel: false,
    });
    expect((await lien({ contactId: 'pas-un-uuid', entrepriseId: null })).status).toBe(400);
    expect(
      (await lien({ contactId: '00000000-0000-4000-8000-000000000000', entrepriseId: null }))
        .status,
    ).toBe(400);

    // Marc defines the slot as a rendez-vous: it joins the list; « à trier » would not.
    expect(
      (await send('PATCH', '/api/i/helioval/rendez-vous/evt-creneau', { statut: 'a_trier' }))
        .status,
    ).toBe(200);
    expect((await lister()).rdv.map((r) => r.id)).toEqual(['evt-1']);
    expect(
      (await send('PATCH', '/api/i/helioval/rendez-vous/evt-creneau', { statut: 'rdv' })).status,
    ).toBe(200);
    expect((await lister()).rdv.map((r) => r.id)).toEqual(['evt-creneau', 'evt-1']);
  });

  it('classe seul les événements, laisse le doute à Marc, respecte ses choix et trie en masse', async () => {
    await oublierReleves(t.owner.db);
    const instance = await getInstanceBySlug(t.app.db, 'helioval');
    if (!instance) throw new Error('no instance');
    const evenement = (id: string, extra: Record<string, unknown>, fin = '13:00') => ({
      id,
      summary: `Bloc fictif ${id}`,
      start: { dateTime: '2026-10-14T12:00:00Z' },
      end: { dateTime: `2026-10-14T${fin}:00Z` },
      ...extra,
    });
    const inconnu = [{ email: 'moi@example.fr', self: true }, { email: 'qui@example.test' }];
    const fetch = fauxAgendaGoogle(() => [
      evenement('auto-serie', { attendees: inconnu, recurringEventId: 'serie' }),
      evenement('auto-visio', { attendees: inconnu, hangoutLink: 'https://visio.test/x' }, '12:30'),
      evenement('auto-doute', { attendees: inconnu }),
      evenement('auto-solo', {}),
    ]);
    const lister = async () =>
      new Map(
        (
          await listerRendezVous(
            t.app.db,
            instance,
            { secretsDir, realWrites: false, fetch },
            new Date('2026-10-09T08:00:00Z'),
          )
        ).rdv.map((r) => [r.id, r]),
      );
    const premier = await lister();
    expect(premier.get('auto-serie')).toMatchObject({ statut: 'ignore', triAuto: true });
    expect(premier.get('auto-visio')).toMatchObject({ statut: 'rdv', triAuto: true });
    expect(premier.get('auto-solo')).toMatchObject({ statut: 'ignore', triAuto: true });
    // Le doute reste à confirmer.
    expect(premier.get('auto-doute')).toMatchObject({ statut: 'a_trier' });

    // Un choix de Marc n'est jamais écrasé par une nouvelle lecture de l'agenda.
    await send('PATCH', '/api/i/helioval/rendez-vous/auto-solo', { statut: 'rdv' });
    expect((await lister()).get('auto-solo')).toMatchObject({ statut: 'rdv', triAuto: false });

    // Tri en masse : tout ou rien, un identifiant inconnu refuse l'ensemble.
    expect(
      (await send('POST', '/api/i/helioval/rendez-vous/tri', { ids: [], statut: 'rdv' })).status,
    ).toBe(400);
    expect(
      (
        await send('POST', '/api/i/helioval/rendez-vous/tri', {
          ids: ['auto-doute', 'os:inconnu'],
          statut: 'ignore',
        })
      ).status,
    ).toBe(404);
    expect((await lister()).get('auto-doute')).toMatchObject({ statut: 'a_trier' });
    const masse = await send('POST', '/api/i/helioval/rendez-vous/tri', {
      ids: ['auto-doute', 'auto-serie'],
      statut: 'rdv',
    });
    expect(masse.status).toBe(200);
    expect(masse.body).toMatchObject({ n: 2 });
    const apres = await lister();
    expect(apres.get('auto-doute')).toMatchObject({ statut: 'rdv', triAuto: false });
    expect(apres.get('auto-serie')).toMatchObject({ statut: 'rdv', triAuto: false });

    // L'Agenda lit ces statuts sans rien écrire : le choix de Marc d'abord, sinon le classement.
    const bloc = (id: string, extra: Partial<Evenement> = {}): Evenement => ({
      id,
      debut: new Date('2026-10-15T12:00:00Z'),
      fin: new Date('2026-10-15T13:00:00Z'),
      titre: 'Bloc fictif',
      lieu: null,
      participants: ['qui@example.test'],
      journee: false,
      agenda: 'primary',
      couleur: null,
      lien: null,
      ...extra,
    });
    const statuts = await statutsAgenda(t.app.db, instance, [
      bloc('auto-serie'),
      bloc('jamais-vu-serie', { recurrent: true }),
      bloc('jamais-vu-solo', { participants: [] }),
    ]);
    expect(statuts.get('auto-serie')).toBe('rdv');
    expect(statuts.get('jamais-vu-serie')).toBe('ignore');
    expect(statuts.get('jamais-vu-solo')).toBe('ignore');
    const { rows } = await t.owner.pool.query(
      "select 1 from rendez_vous where event_id like 'jamais-vu-%'",
    );
    expect(rows).toHaveLength(0);
  });

  it('propose le compte rendu Wispr Flow d’un rendez-vous passé, et le reprend d’un clic', async () => {
    const instance = await getInstanceBySlug(t.app.db, 'helioval');
    if (!instance) throw new Error('no instance');
    const fetch = fauxAgendaGoogle(() => [
      {
        id: 'evt-wispr',
        summary: 'Point fictif Wispr',
        start: { dateTime: '2026-10-14T12:00:00Z' },
        end: { dateTime: '2026-10-14T13:00:00Z' },
        attendees: [{ email: 'moi@example.fr', self: true }, { email: 'Qui.Wispr@example.test' }],
      },
    ]);
    const lister = async () =>
      (
        await listerRendezVous(
          t.app.db,
          instance,
          { secretsDir, realWrites: false, fetch },
          new Date('2026-10-20T08:00:00Z'),
        )
      ).rdv.find((r) => r.id === 'evt-wispr');
    expect((await lister())?.reunionWispr).toBeNull();

    const depot = await withInstance(t.app.db, instance.id, (tx) =>
      deposerReunion(tx, {
        wisprId: 'w-evt-wispr',
        titre: 'Point fictif Wispr',
        debutAt: new Date('2026-10-14T12:05:00Z'),
        participants: ['qui.wispr@example.test'],
        resume: 'Résumé fictif de la réunion Wispr.',
      }),
    );
    const propose = (await lister())?.reunionWispr;
    expect(propose).toMatchObject({
      sujetId: depot.sujetId,
      resume: 'Résumé fictif de la réunion Wispr.',
    });

    // Une réunion trop éloignée de l'heure du rendez-vous n'est pas proposée.
    await withInstance(t.app.db, instance.id, (tx) =>
      deposerReunion(tx, {
        wisprId: 'w-loin',
        titre: 'Autre réunion fictive',
        debutAt: new Date('2026-10-14T20:00:00Z'),
        participants: [],
        resume: 'Autre résumé.',
      }),
    );
    expect((await lister())?.reunionWispr?.sujetId).toBe(depot.sujetId);

    const reprise = await send('POST', `/api/i/helioval/sujets/${depot.sujetId}/compte-rendu`, {
      eventId: 'evt-wispr',
      texte: 'Résumé fictif de la réunion Wispr.',
    });
    expect(reprise.status).toBe(200);
    const apres = await lister();
    expect(apres).toMatchObject({ compteRendu: true, statut: 'rdv' });
    expect(apres?.reunionWispr).toBeNull();
  });

  it('sorts a meeting as a RDV or not, links it to several records and keeps its compte rendu', async () => {
    await oublierReleves(t.owner.db);
    const instance = await getInstanceBySlug(t.app.db, 'helioval');
    if (!instance) throw new Error('no instance');
    const guest = await t.owner.pool.query<{ email: string; id: string }>(
      "select c.id, c.email from contacts c join instances i on i.id = c.instance_id where i.slug = 'helioval' and c.email is not null limit 1",
    );
    const guestEmail = guest.rows[0]?.email.toUpperCase() ?? '';
    const fetch = fauxAgendaGoogle(() => [
      {
        id: 'evt-3',
        summary: 'Point fictif',
        start: { dateTime: '2026-10-13T12:00:00Z' },
        end: { dateTime: '2026-10-13T13:00:00Z' },
        attendees: [
          { email: 'moi@example.fr', self: true },
          { email: 'Inconnu.Fictif@example.test' },
          { email: guestEmail },
        ],
      },
    ]);
    const lister = () =>
      listerRendezVous(
        t.app.db,
        instance,
        { secretsDir, realWrites: false, fetch },
        new Date('2026-10-09T08:00:00Z'),
      );
    // Un invité connu du CRM, une heure, sans série : classé rendez-vous par l'OS, rien à confirmer.
    expect((await lister()).rdv[0]).toMatchObject({ id: 'evt-3', statut: 'rdv', triAuto: true });
    expect(await compterATrier(t.app.db, instance, new Date('2026-10-09T08:00:00Z'))).toBe(0);

    // « Pas un RDV » sticks, even after the agenda is read again.
    expect(
      (await send('PATCH', '/api/i/helioval/rendez-vous/evt-3', { statut: 'ignore' })).status,
    ).toBe(200);
    expect((await lister()).rdv[0]).toMatchObject({ statut: 'ignore' });
    // The menu badge counts what is still to sort, and drops when a block is set aside.
    expect(await compterATrier(t.app.db, instance, new Date('2026-10-09T08:00:00Z'))).toBe(0);
    expect(typeof (await send('GET', '/api/i/helioval/rendez-vous/compteur')).body.n).toBe(
      'number',
    );
    expect(
      (await send('PATCH', '/api/i/helioval/rendez-vous/evt-3', { statut: 'nimporte' })).status,
    ).toBe(400);
    expect(
      (await send('PATCH', '/api/i/helioval/rendez-vous/evt-3', { statut: 'rdv' })).status,
    ).toBe(200);

    const { rows: ents } = await t.owner.pool.query<{ id: string; nom: string }>(
      "select e.id, e.nom from entreprises e join instances i on i.id = e.instance_id where i.slug = 'helioval' order by e.nom limit 2",
    );
    const [ent1, ent2] = ents;
    if (!ent1 || !ent2) throw new Error('no companies');
    const opp = await oppOf('helioval');
    const lien = (method: 'POST' | 'DELETE', kind: string, id: string) =>
      send(method, '/api/i/helioval/rendez-vous/evt-3/liens', { kind, id });
    expect((await lien('POST', 'entreprise', ent1.id)).status).toBe(200);
    expect((await lien('POST', 'entreprise', ent1.id)).status).toBe(200);
    expect((await lien('POST', 'affaire', opp.id)).status).toBe(200);
    expect((await lien('POST', 'contact', opp.contact_id)).status).toBe(200);
    expect((await lien('POST', 'affaire', crypto.randomUUID())).status).toBe(400);
    expect(
      (await send('POST', '/api/i/helioval/rendez-vous/evt-3/liens', { kind: 'x' })).status,
    ).toBe(400);
    const fiche = (await send('GET', '/api/i/helioval/rendez-vous/evt-3')).body;
    expect(fiche).toMatchObject({
      id: 'evt-3',
      titre: 'Point fictif',
      statut: 'rdv',
      compteRendu: null,
    });
    expect((fiche.entreprises as Row[]).map((e) => e.id)).toEqual([ent1.id]);
    expect((fiche.affaires as Row[]).map((a) => a.id)).toEqual([opp.id]);
    expect((fiche.contacts as Row[]).map((c) => c.id)).toEqual([opp.contact_id]);

    // The guests: the pilot is left out, a known one points to its contact, an unknown one to none.
    const invites = fiche.participants as {
      email: string;
      contact: { id: string } | null;
    }[];
    expect(invites.map((p) => [p.email, p.contact?.id ?? null])).toEqual([
      ['inconnu.fictif@example.test', null],
      [guestEmail.toLowerCase(), guest.rows[0]?.id],
    ]);

    // A secondary address of a contact recognises the guest too.
    await t.owner.pool.query(
      "insert into contact_emails (instance_id, contact_id, email) values ($1, $2, 'inconnu.fictif@example.test')",
      [instance.id, guest.rows[0]?.id],
    );
    const apres = (await send('GET', '/api/i/helioval/rendez-vous/evt-3')).body
      .participants as typeof invites;
    expect(apres.map((p) => p.contact?.id ?? null)).toEqual([guest.rows[0]?.id, guest.rows[0]?.id]);

    // The records show the meeting in their own card.
    const ficheEntreprise = await getFiche(t.app.db, instance, 'entreprise', ent1.id);
    expect(ficheEntreprise?.rendezVous.map((r) => r.id)).toEqual(['evt-3']);
    expect((await lien('DELETE', 'contact', opp.contact_id)).status).toBe(200);
    expect(
      ((await send('GET', '/api/i/helioval/rendez-vous/evt-3')).body.contacts as Row[]).length,
    ).toBe(0);

    // A merge moves the meetings of the absorbed company to the kept one.
    await withInstance(t.app.db, instance.id, (tx) =>
      transfererRendezVous(tx, 'entreprise', ent1.id, ent2.id),
    );
    expect(
      (await getFiche(t.app.db, instance, 'entreprise', ent2.id))?.rendezVous.map((r) => r.id),
    ).toEqual(['evt-3']);

    // The compte rendu belongs to the meeting, reaches the history of its records and is offered to
    // the second brain; the next-step task is optional.
    const cr = await send('POST', '/api/i/helioval/rendez-vous/evt-3/compte-rendu', {
      titre: 'Point fictif',
      texte: 'Décision : lancer la phase deux.',
      proposerTache: false,
    });
    expect(cr.body).toEqual({ ok: true });
    expect((await send('GET', '/api/i/helioval/rendez-vous/evt-3')).body.compteRendu).toMatchObject(
      {
        texte: 'Décision : lancer la phase deux.',
      },
    );
    const { rows: props } = await t.owner.pool.query<{ type: string }>(
      "select type from propositions where type = 'note.second_cerveau' and contenu->>'titre' = 'Compte rendu : Point fictif'",
    );
    expect(props).toHaveLength(1);
    const historique = (await getFiche(t.app.db, instance, 'entreprise', ent2.id))?.historique;
    expect(historique?.some((h) => h.type === 'compte_rendu')).toBe(true);
    expect((await lister()).rdv[0]).toMatchObject({ compteRendu: true, statut: 'rdv' });

    // Never listed, and no agenda to look into: not found.
    expect((await send('GET', '/api/i/aquaterra/rendez-vous/evt-absent')).status).toBe(404);
  });

  it('leaves out an agenda that cannot be read, and keeps the meetings of the others', async () => {
    const instance = await getInstanceBySlug(t.app.db, 'helioval');
    if (!instance) throw new Error('no instance');
    await t.owner.pool.query(
      "update connexions set reglages = $1::jsonb where kind = 'agenda' and instance_id = $2",
      [JSON.stringify({ calendriers: ['primary', 'ancien@absent.example'] }), instance.id],
    );
    const google = fauxAgendaGoogle(() => [
      {
        id: 'evt-2',
        summary: 'Visio',
        start: { dateTime: '2026-10-12T10:00:00Z' },
        end: { dateTime: '2026-10-12T11:00:00Z' },
      },
    ]);
    const fetch = (url: string) =>
      url.includes('ancien%40absent.example')
        ? Promise.resolve(Response.json({ error: { message: 'Not Found' } }, { status: 404 }))
        : google(url);
    await oublierReleves(t.owner.db);
    const list = await listerRendezVous(
      t.app.db,
      instance,
      { secretsDir, realWrites: false, fetch },
      new Date('2026-10-09T08:00:00Z'),
    );
    expect(list.etat).toBe('ok');
    expect(list).toHaveProperty('agendasIgnores', ['ancien@absent.example']);
    expect(list.rdv.map((r) => r.id)).toContain('evt-2');
  });

  describe('ouvrir la fiche d’un rendez-vous que la liste ne lit pas', () => {
    const dans = (jours: number, heures: number) => {
      const debut = new Date(Date.now() + jours * 864e5);
      debut.setUTCHours(9, 0, 0, 0);
      return {
        start: { dateTime: debut.toISOString() },
        end: { dateTime: new Date(debut.getTime() + heures * 36e5).toISOString() },
      };
    };
    const invites = [{ email: 'moi@example.fr', self: true }, { email: 'qui@example.test' }];
    let evenements: Row[];
    const contexte = async () => {
      const instance = await getInstanceBySlug(t.app.db, 'helioval');
      if (!instance) throw new Error('no instance');
      const deps = { secretsDir, realWrites: false, fetch: fauxAgendaGoogle(() => evenements) };
      return { instance, deps };
    };
    const ouvrir = async (id: string) => {
      const { instance, deps } = await contexte();
      return getRendezVous(t.app.db, instance, id, deps);
    };

    beforeEach(async () => {
      evenements = [
        {
          id: 'loin',
          summary: 'Restitution',
          location: 'Lyon',
          attendees: invites,
          ...dans(35, 1),
        },
        { id: 'long', summary: 'Atelier', attendees: invites, ...dans(3, 4) },
        { id: 'proche', summary: 'Point', attendees: invites, ...dans(3, 1) },
      ];
      const { instance } = await contexte();
      await withInstance(t.app.db, instance.id, (tx) =>
        configureConnexion(tx, { kind: 'agenda', fournisseur: 'google-agenda', reglages: {} }),
      );
      await writeGoogleAppSecret(secretsDir, 'GOCSPX-fictif');
      await writeFile(path.join(secretsDir, 'helioval.google.json'), '{"refresh_token":"r"}');
      await oublierReleves(t.owner.db);
      await t.owner.pool.query(
        "delete from rendez_vous where event_id in ('loin', 'long', 'proche')",
      );
    });

    it('au-delà de deux semaines, ou de plus de deux heures : elle s’ouvre, complète', async () => {
      const loin = await ouvrir('loin');
      expect(loin).toMatchObject({
        id: 'loin',
        titre: 'Restitution',
        lieu: 'Lyon',
        participants: [{ email: 'qui@example.test' }],
      });
      expect(loin.debut?.toISOString()).toBe(dans(35, 1).start.dateTime);
      expect(await ouvrir('long')).toMatchObject({ id: 'long', titre: 'Atelier' });
    });

    it('déplacé dans l’agenda depuis la dernière ouverture : la fiche suit', async () => {
      await ouvrir('loin');
      evenements = [
        { id: 'loin', summary: 'Restitution finale', attendees: invites, ...dans(40, 1) },
      ];
      await oublierReleves(t.owner.db);
      const { instance, deps } = await contexte();
      await listerRendezVous(t.app.db, instance, deps);
      const deplace = await ouvrir('loin');
      expect(deplace.titre).toBe('Restitution finale');
      expect(deplace.debut?.toISOString()).toBe(dans(40, 1).start.dateTime);
    });

    it('rattaché avant d’être ouvert : la fiche a son titre et son heure', async () => {
      const { instance, deps } = await contexte();
      await listerRendezVous(t.app.db, instance, deps);
      expect(
        (await send('PATCH', '/api/i/helioval/rendez-vous/loin', { statut: 'rdv' })).status,
      ).toBe(200);
      const fiche = await ouvrir('loin');
      expect(fiche).toMatchObject({ titre: 'Restitution', statut: 'rdv' });
      expect(fiche.debut?.toISOString()).toBe(dans(35, 1).start.dateTime);
    });

    it('supprimé de l’agenda : la fiche déjà ouverte reste, sinon rien ne s’ouvre', async () => {
      await ouvrir('loin');
      evenements = [];
      await oublierReleves(t.owner.db);
      const { instance, deps } = await contexte();
      await listerRendezVous(t.app.db, instance, deps);
      expect(await ouvrir('loin')).toMatchObject({ id: 'loin', lieu: 'Lyon' });
      await expect(ouvrir('long')).rejects.toThrow(RdvIndisponible);
    });

    it('un créneau ouvert ne gonfle pas les rendez-vous à confirmer', async () => {
      const { instance } = await contexte();
      const avant = await compterATrier(t.app.db, instance);
      await ouvrir('long');
      expect(await compterATrier(t.app.db, instance)).toBe(avant);
      await ouvrir('proche');
      expect(await compterATrier(t.app.db, instance)).toBe(avant + 1);
    });

    it('inconnu de l’agenda : introuvable, et rien n’est créé', async () => {
      await expect(ouvrir('jamais-vu')).rejects.toThrow(RdvIndisponible);
      const { rows } = await t.owner.pool.query(
        "select 1 from rendez_vous where event_id = 'jamais-vu'",
      );
      expect(rows).toHaveLength(0);
    });
  });

  it('reports an agenda that is not connected', async () => {
    expect((await send('GET', '/api/i/aquaterra/rendez-vous')).body).toMatchObject({
      etat: 'non_configure',
      rdv: [],
    });
  });

  describe('copy of an OS meeting into Google Agenda', () => {
    const saisie = { titre: 'Point fictif', debut: '2026-11-03T09:00:00.000Z', dureeMinutes: 45 };
    const fakeAgenda = () => {
      const posts: string[] = [];
      const fetch = (url: string, init: RequestInit) => {
        if (url.includes('oauth2')) return Promise.resolve(new Response('{"access_token":"a"}'));
        if (init.method === 'POST') {
          posts.push(init.body as string);
          return Promise.resolve(
            new Response('{"id":"ev-1","htmlLink":"https://example.test/ev"}'),
          );
        }
        return Promise.resolve(new Response('{}', { status: 404 }));
      };
      return { fetch, posts };
    };
    const reel = async () => {
      const instance = await getInstanceBySlug(t.app.db, 'simatis');
      if (!instance) throw new Error('no instance');
      return { ...instance, config: { ...instance.config, ecrituresReelles: true } };
    };

    it('keeps the meeting in the OS alone when Google is not connected or lacks the agenda scope', async () => {
      const instance = await reel();
      const google = fakeAgenda();
      await writeGoogleAppSecret(secretsDir, 'GOCSPX-fictif');
      await rm(path.join(secretsDir, 'simatis.google.json'), { force: true });
      const sans = await creerRendezVousOs(t.app.db, instance, saisie, {
        secretsDir,
        realWrites: true,
        fetch: google.fetch,
      });
      expect(sans).toMatchObject({ google: 'indisponible' });
      expect(sans.id.startsWith('os:')).toBe(true);

      await writeGoogleToken(secretsDir, 'simatis', { refresh_token: 'r', scope: 'gmail.compose' });
      expect(
        (
          await creerRendezVousOs(t.app.db, instance, saisie, {
            secretsDir,
            realWrites: true,
            fetch: google.fetch,
          })
        ).google,
      ).toBe('indisponible');
      expect(google.posts).toHaveLength(0);
    });

    it('writes nothing to Google while real writes are off, and a copy once both locks are on', async () => {
      const instance = await reel();
      const google = fakeAgenda();
      await writeGoogleToken(secretsDir, 'simatis', {
        refresh_token: 'r',
        scope: 'https://www.googleapis.com/auth/calendar.events',
      });
      const simule = await creerRendezVousOs(t.app.db, instance, saisie, {
        secretsDir,
        realWrites: false,
        fetch: google.fetch,
      });
      expect(simule.google).toBe('simulation');
      expect(google.posts).toHaveLength(0);

      const cree = await creerRendezVousOs(t.app.db, instance, saisie, {
        secretsDir,
        realWrites: true,
        fetch: google.fetch,
      });
      expect(cree.google).toBe('ok');
      expect(JSON.parse(google.posts[0] ?? '{}')).toMatchObject({
        summary: 'Point fictif',
        end: { dateTime: '2026-11-03T09:45:00.000Z' },
        extendedProperties: { private: { simatisOs: cree.id } },
      });
    });

    it('writes nothing to Google once the agenda is at Infomaniak', async () => {
      const instance = await reel();
      const google = fakeAgenda();
      await writeGoogleToken(secretsDir, 'simatis', {
        refresh_token: 'r',
        scope: 'https://www.googleapis.com/auth/calendar.events',
      });
      const brancher = (fournisseur: string) =>
        withInstance(t.app.db, instance.id, (tx) =>
          configureConnexion(tx, { kind: 'agenda', fournisseur }),
        );
      await brancher('infomaniak-agenda');
      const cree = await creerRendezVousOs(t.app.db, instance, saisie, {
        secretsDir,
        realWrites: true,
        fetch: google.fetch,
      });
      // Pas encore de mot de passe : le rendez-vous reste dans l'OS.
      expect(cree.google).toBe('erreur');
      expect(google.posts).toHaveLength(0);
      await brancher('google-agenda');
    });

    it('keeps the meeting when Google refuses the copy', async () => {
      const instance = await reel();
      const fetch = (url: string) =>
        Promise.resolve(
          url.includes('oauth2')
            ? new Response('{"access_token":"a"}')
            : new Response('{"error":{"message":"Forbidden"}}', { status: 403 }),
        );
      const refuse = await creerRendezVousOs(t.app.db, instance, saisie, {
        secretsDir,
        realWrites: true,
        fetch,
      });
      expect(refuse.google).toBe('erreur');
      const { rows } = await t.owner.pool.query('select 1 from rendez_vous where event_id = $1', [
        refuse.id,
      ]);
      expect(rows).toHaveLength(1);
    });
  });
});
