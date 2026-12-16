import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../../test/database.js';
import { demoPortal, fakePortal, type PortalData } from '../../../test/hubspot-portal.js';
import {
  configureConnexion,
  registerConnector,
  syncConnexion,
  writeVia,
} from '../../connexions/service.js';
import { buildApp } from '../../app.js';
import { createEntreprise } from '../../crm/service.js';
import { withInstance } from '../../db/context.js';
import type { Instance } from '../../instances/schema.js';
import { createInstance } from '../../instances/service.js';
import { hubspotConnector } from './index.js';
import { mapContact, mapDeal, mapStages, mapTask, texteBrut } from './mapping.js';
import { EcritureRefusee } from './write.js';

const TOKEN = 'pat-eu1-fictif-0000';

describe('HubSpot mapping', () => {
  const etapes = mapStages(demoPortal().pipelines);

  it('maps closed stages to won and lost', () => {
    const [ouverte, gagnee, perdue] = demoPortal().deals.map((d) => mapDeal(d, etapes));
    expect(ouverte).toMatchObject({
      etape: 'qualifiedtobuy',
      clos: null,
      montant: 14000,
      echeance: '2026-11-15',
    });
    expect(gagnee).toMatchObject({ clos: 'gagne', montant: 22001 });
    expect(perdue).toMatchObject({ clos: 'perdu', motif: 'Budget reporté' });
  });

  it('reads custom pipelines through stage metadata', () => {
    const custom = mapStages([
      {
        id: 'p2',
        label: 'Export',
        stages: [
          {
            id: '9001',
            label: 'Signé',
            displayOrder: 1,
            metadata: { isClosed: 'true', probability: '1.0' },
          },
          {
            id: '9002',
            label: 'Abandonné',
            displayOrder: 2,
            metadata: { isClosed: 'true', probability: '0.0' },
          },
        ],
      },
    ]);
    expect(custom.map((e) => [e.id, e.clos, e.gagne])).toEqual([
      ['9001', true, true],
      ['9002', true, false],
    ]);
    expect(custom.map((e) => e.probabilite)).toEqual([100, 0]);
    expect(custom.map((e) => e.pipeline)).toEqual(['p2', 'p2']);
    expect(mapStages(demoPortal().pipelines)[0]?.probabilite).toBeNull();
  });

  it('maps task types to channels and completion', () => {
    const [email, appel] = demoPortal().tasks.map(mapTask);
    expect(email).toMatchObject({ canal: 'email', faitAt: null });
    expect(appel?.canal).toBe('appel');
    expect(appel?.faitAt?.toISOString()).toBe('2026-10-06T10:00:00.000Z');
  });

  it('reads the task type from its title before the HubSpot type', () => {
    const t = mapTask({
      id: '9',
      properties: { hs_task_subject: 'Appeler Romain Arpin', hs_task_type: 'TODO' },
    });
    expect(t.canal).toBe('appel');
  });

  it('maps a lunch task to its activity type and the Action channel', () => {
    const t = mapTask({
      id: '9',
      properties: { hs_task_subject: 'Déjeuner avec Romain', hs_task_type: 'TODO' },
    });
    expect(t).toMatchObject({ type: 'dejeuner', canal: 'tache' });
  });

  it('builds a contact name and keeps absent properties absent', () => {
    const c = mapContact({
      id: '1',
      properties: { firstname: 'Agathe', lastname: 'Vallière', email: 'a@b.example' },
    });
    expect(c).toEqual({
      nom: 'Agathe Vallière',
      prenom: 'Agathe',
      nomFamille: 'Vallière',
      email: 'a@b.example',
      entrepriseSourceId: null,
    });
    expect('telephone' in c).toBe(false);
  });

  it('keeps first and last name apart, and falls back to the email without a name', () => {
    expect(mapContact({ id: '2', properties: { lastname: 'Seul' } })).toMatchObject({
      nom: 'Seul',
      prenom: null,
      nomFamille: 'Seul',
    });
    expect(mapContact({ id: '3', properties: { email: 'x@y.example' } })).toMatchObject({
      nom: 'x@y.example',
      prenom: null,
      nomFamille: null,
    });
  });
});

describe('HubSpot mirror', () => {
  let t: TestApp;
  let a: Instance;
  let secretsDir: string;
  let data: PortalData;
  let portal: ReturnType<typeof fakePortal>;

  const deps = () => ({ secretsDir, realWrites: false });
  const inA = <T>(fn: Parameters<typeof withInstance<T>>[2]) => withInstance(t.app.db, a.id, fn);
  const count = async (table: string) =>
    (
      await t.owner.pool.query<{ n: number }>(
        `select count(*)::int as n from ${table} where instance_id = $1`,
        [a.id],
      )
    ).rows[0]?.n;
  const connexion = async () =>
    (
      await t.owner.pool.query<{
        etat: string;
        derniere_erreur: string | null;
        reglages: { etapes?: unknown[] };
      }>(
        "select etat, derniere_erreur, reglages from connexions where instance_id = $1 and kind = 'crm'",
        [a.id],
      )
    ).rows[0];

  beforeAll(async () => {
    t = await setupTestApp();
    a = await createInstance(t.owner.db, {
      slug: 'mandat-hubspot',
      nom: 'Mandat HubSpot',
      type: 'mandat',
    });
    secretsDir = await mkdtemp(path.join(tmpdir(), 'simatis-hubspot-'));
    await writeFile(path.join(secretsDir, 'mandat-hubspot.env'), `HUBSPOT_TOKEN=${TOKEN}\n`);
    data = demoPortal();
    portal = fakePortal(data);
    registerConnector(hubspotConnector({ fetch: portal.fetch, sleep: () => Promise.resolve() }));
    await inA((tx) =>
      configureConnexion(tx, {
        kind: 'crm',
        fournisseur: 'hubspot',
        reglages: { frequence: '15min', sens: 'deux_sens', champsExclus: ['phone'] },
      }),
    );
  });

  afterAll(async () => {
    await t.drop();
    await rm(secretsDir, { recursive: true, force: true });
  });

  beforeEach(() => {
    portal.calls.length = 0;
    portal.failWith(null);
  });

  it('mirrors companies, contacts, deals and tasks on the first full pass, with their links', async () => {
    const report = await syncConnexion(t.app.db, a, 'crm', deps());
    expect(report).toMatchObject({ lus: 14, crees: 14, maj: 0 });
    expect(await count('entreprises')).toBe(3);
    expect(await count('opportunites')).toBe(3);

    const { rows } = await t.owner.pool.query<{ contact: string; entreprise: string }>(
      `select c.nom as contact, e.nom as entreprise from contacts c join entreprises e on e.id = c.entreprise_id
       where c.instance_id = $1 order by c.nom`,
      [a.id],
    );
    expect(rows).toEqual([
      { contact: 'Agathe Vallière', entreprise: 'Fonderie Vallière' },
      { contact: 'Romain Arpin', entreprise: 'Menuiserie Arpin' },
    ]);
    const tache = await t.owner.pool.query<{ titre: string; opp: string }>(
      `select t.titre, o.titre as opp from taches t join opportunites o on o.id = t.opportunite_id where t.instance_id = $1`,
      [a.id],
    );
    expect(tache.rows).toEqual([
      { titre: 'Relancer Agathe Vallière', opp: 'Structuration commerciale' },
    ]);
    expect((await connexion())?.reglages.etapes).toHaveLength(5);
    expect(portal.calls.every((c) => !c.path.includes('/search'))).toBe(true);
  });

  it('copies the history (note, call, email, meeting) with its links, as plain text', async () => {
    const { rows } = await t.owner.pool.query<{
      source_id: string;
      type: string;
      titre: string | null;
      resume: string | null;
      contact: string | null;
      entreprise: string | null;
      opp: string | null;
    }>(
      `select a.source_id, a.type, a.titre, a.resume, c.nom as contact, e.nom as entreprise, o.titre as opp
       from activites a left join contacts c on c.id = a.contact_id
       left join entreprises e on e.id = a.entreprise_id left join opportunites o on o.id = a.opportunite_id
       where a.instance_id = $1 order by a.source_id`,
      [a.id],
    );
    expect(rows).toEqual([
      {
        source_id: '501',
        type: 'note',
        titre: null,
        resume: 'Point & suivi : budget validé !',
        contact: 'Agathe Vallière',
        entreprise: 'Fonderie Vallière',
        opp: 'Structuration commerciale',
      },
      {
        source_id: '601',
        type: 'appel',
        titre: 'Appel découverte',
        resume: 'Besoin de structurer la prospection.',
        contact: 'Romain Arpin',
        entreprise: null,
        opp: null,
      },
      {
        source_id: '701',
        type: 'email',
        titre: 'Proposition commerciale',
        resume: null,
        contact: 'Agathe Vallière',
        entreprise: null,
        opp: null,
      },
      {
        source_id: '801',
        type: 'reunion',
        titre: 'RDV Fonderie',
        resume: null,
        contact: null,
        entreprise: 'Fonderie Vallière',
        opp: null,
      },
    ]);
    const dates = await t.owner.pool.query<{ etapes_dates: Record<string, string> }>(
      "select etapes_dates from opportunites where instance_id = $1 and source_id = '301'",
      [a.id],
    );
    expect(dates.rows[0]?.etapes_dates).toEqual({
      appointmentscheduled: '2026-09-20T08:00:00Z',
      qualifiedtobuy: '2026-10-01T08:00:00Z',
    });
  });

  it('only reads what changed on the next passes, and updates instead of duplicating', async () => {
    const company = data.companies[0];
    if (company) {
      company.properties.city = 'Annecy';
      company.properties.hs_lastmodifieddate = new Date(Date.now() + 60_000).toISOString();
    }
    const report = await syncConnexion(t.app.db, a, 'crm', deps());
    expect(report.crees).toBe(0);
    expect(report.lus).toBe(1);
    expect(portal.calls.some((c) => c.path === '/crm/v3/objects/companies/search')).toBe(true);
    const { rows } = await t.owner.pool.query<{ ville: string }>(
      "select ville from entreprises where instance_id = $1 and source_id = '101'",
      [a.id],
    );
    expect(rows[0]?.ville).toBe('Annecy');
    expect(await count('entreprises')).toBe(3);
  });

  it('reads a contact modified since the last pass (its date is lastmodifieddate)', async () => {
    const contact = data.contacts[0];
    if (contact) {
      contact.properties.jobtitle = 'Directeur';
      contact.properties.lastmodifieddate = new Date(Date.now() + 70_000).toISOString();
    }
    const report = await syncConnexion(t.app.db, a, 'crm', deps());
    const read = portal.calls.find((c) => c.path === '/crm/v3/objects/contacts/search');
    expect(read).toBeDefined();
    expect(report.lus).toBeGreaterThanOrEqual(1);
    const { rows } = await t.owner.pool.query<{ fonction: string }>(
      "select fonction from contacts where instance_id = $1 and source_id = '201'",
      [a.id],
    );
    expect(rows[0]?.fonction).toBe('Directeur');
  });

  it('vigilance 2: a persistent rate limit deletes nothing, shows the error, and the next pass recovers', async () => {
    const before = await count('contacts');
    portal.failWith(429);
    await expect(syncConnexion(t.app.db, a, 'crm', deps())).rejects.toThrow(/limite de débit/);
    expect(portal.calls).toHaveLength(3);
    expect(await count('contacts')).toBe(before);
    expect(await connexion()).toMatchObject({ etat: 'erreur' });
    expect((await connexion())?.derniere_erreur).toMatch(/429/);

    portal.failWith(null);
    await syncConnexion(t.app.db, a, 'crm', deps());
    expect(await connexion()).toMatchObject({ etat: 'ok', derniere_erreur: null });
  });

  it('skips a history type the key may not read, and syncs everything else', async () => {
    portal.refuser('emails');
    try {
      const contact = data.contacts[0];
      if (contact)
        contact.properties.lastmodifieddate = new Date(Date.now() + 90_000).toISOString();
      const report = await syncConnexion(t.app.db, a, 'crm', deps());
      expect(report.erreurs).toEqual([
        'Emails non lus : la clé HubSpot n’a pas le droit nécessaire (sales-email-read).',
      ]);
      expect(await connexion()).toMatchObject({ etat: 'ok' });
    } finally {
      portal.refuser('emails', false);
    }
  });

  it('vigilance 3: an excluded field is neither read nor overwritten nor written', async () => {
    await t.owner.pool.query(
      "update contacts set telephone = '06 00 00 00 00' where instance_id = $1 and source_id = '201'",
      [a.id],
    );
    const contact = data.contacts[0];
    if (contact) contact.properties.lastmodifieddate = new Date(Date.now() + 120_000).toISOString();
    await syncConnexion(t.app.db, a, 'crm', deps());

    const read = portal.calls.find((c) => c.path === '/crm/v3/objects/contacts/search');
    expect((read?.body as { properties: string[] }).properties).not.toContain('phone');
    const { rows } = await t.owner.pool.query<{ id: string; telephone: string }>(
      "select id, telephone from contacts where instance_id = $1 and source_id = '201'",
      [a.id],
    );
    expect(rows[0]?.telephone).toBe('06 00 00 00 00');

    portal.calls.length = 0;
    const armed = { ...a, config: { ecrituresReelles: true } };
    await inA((tx) =>
      writeVia(
        tx,
        armed,
        'crm',
        {
          op: 'contact.update',
          data: { contactId: rows[0]?.id, telephone: '07 11', fonction: 'PDG' },
        },
        { secretsDir, realWrites: true },
      ),
    );
    const patch = portal.calls.find((c) => c.method === 'PATCH');
    expect(patch?.body).toEqual({ properties: { jobtitle: 'PDG' } });
  });

  it('simulates without any HTTP call unless both locks are on, and journals the simulation', async () => {
    const { rows } = await t.owner.pool.query<{ id: string }>(
      "select id from opportunites where instance_id = $1 and source_id = '301'",
      [a.id],
    );
    const op = {
      op: 'deal.stage',
      data: { opportuniteId: rows[0]?.id, etape: 'presentationscheduled' },
    };
    const result = await inA((tx) => writeVia(tx, a, 'crm', op, deps()));
    expect(result).toMatchObject({ simulation: true });
    expect(portal.calls).toHaveLength(0);
    const journal = await t.owner.pool.query<{ action: string }>(
      'select action from journal where instance_id = $1 order by id desc limit 1',
      [a.id],
    );
    expect(journal.rows[0]?.action).toMatch(/Simulation/);

    const armed = { ...a, config: { ecrituresReelles: true } };
    const real = await inA((tx) =>
      writeVia(tx, armed, 'crm', op, { secretsDir, realWrites: true }),
    );
    expect(real).toMatchObject({ simulation: false });
    expect(portal.calls).toEqual([
      {
        method: 'PATCH',
        path: '/crm/v3/objects/deals/301',
        body: { properties: { dealstage: 'presentationscheduled' } },
      },
    ]);
  });

  it('reads task notes and updates a task in HubSpot with only the given fields', async () => {
    const tache = data.tasks[0];
    if (tache) {
      tache.properties.hs_task_body = 'Rappeler avant midi';
      tache.properties.hs_lastmodifieddate = new Date(Date.now() + 240_000).toISOString();
    }
    await syncConnexion(t.app.db, a, 'crm', deps());
    const { rows } = await t.owner.pool.query<{ id: string; notes: string | null }>(
      "select id, notes from taches where instance_id = $1 and source_id = '401'",
      [a.id],
    );
    expect(rows[0]?.notes).toBe('Rappeler avant midi');
    const tacheId = rows[0]?.id;

    portal.calls.length = 0;
    const simulee = await inA((tx) =>
      writeVia(tx, a, 'crm', { op: 'task.update', data: { tacheId, fait: true } }, deps()),
    );
    expect(simulee).toMatchObject({ simulation: true });
    expect(portal.calls).toHaveLength(0);

    const armed = { ...a, config: { ecrituresReelles: true } };
    const reel = { secretsDir, realWrites: true };
    const update = (d: Record<string, unknown>) =>
      inA((tx) => writeVia(tx, armed, 'crm', { op: 'task.update', data: { tacheId, ...d } }, reel));
    await update({ titre: 'Appeler Agathe', fait: true });
    await update({ fait: false, echeance: '2026-10-12T08:30:00.000Z', notes: '' });
    expect(portal.calls).toEqual([
      {
        method: 'PATCH',
        path: '/crm/v3/objects/tasks/401',
        body: { properties: { hs_task_subject: 'Appeler Agathe', hs_task_status: 'COMPLETED' } },
      },
      {
        method: 'PATCH',
        path: '/crm/v3/objects/tasks/401',
        body: {
          properties: {
            hs_task_status: 'NOT_STARTED',
            hs_timestamp: '2026-10-12T08:30:00.000Z',
            hs_task_body: '',
          },
        },
      },
    ]);

    const natif = await t.owner.pool.query<{ id: string }>(
      "insert into taches (instance_id, titre, canal) values ($1, 'Tâche OS', 'tache') returning id",
      [a.id],
    );
    await expect(update({ tacheId: natif.rows[0]?.id, fait: true })).rejects.toThrow(
      /n'existe pas dans HubSpot/,
    );
  });

  it("garde une date décalée dans l'OS : la synchro ne la réécrit pas", async () => {
    await t.owner.pool.query(
      "update taches set echeance = '2027-05-04T07:00:00Z', echeance_choisie = true where instance_id = $1 and source_id = '401'",
      [a.id],
    );
    const tache = data.tasks[0];
    if (tache) tache.properties.hs_lastmodifieddate = new Date(Date.now() + 600_000).toISOString();
    await syncConnexion(t.app.db, a, 'crm', deps());
    const { rows } = await t.owner.pool.query<{ echeance: Date }>(
      "select echeance from taches where instance_id = $1 and source_id = '401'",
      [a.id],
    );
    expect(rows[0]?.echeance.toISOString()).toBe('2027-05-04T07:00:00.000Z');
  });

  it('keeps a type chosen and a time set in the OS, and reads the deals last activity date', async () => {
    await t.owner.pool.query(
      "update taches set type = 'reunion', canal = 'tache', type_choisi = true, avec_heure = true where instance_id = $1 and source_id = '401'",
      [a.id],
    );
    const tache = data.tasks[0];
    if (tache) tache.properties.hs_lastmodifieddate = new Date(Date.now() + 300_000).toISOString();
    const deal = data.deals[0];
    if (deal) {
      deal.properties.notes_last_updated = '2026-10-01T09:00:00Z';
      deal.properties.hs_lastmodifieddate = new Date(Date.now() + 300_000).toISOString();
    }
    await syncConnexion(t.app.db, a, 'crm', deps());
    const { rows } = await t.owner.pool.query<{ type: string; avec_heure: boolean }>(
      "select type, avec_heure from taches where instance_id = $1 and source_id = '401'",
      [a.id],
    );
    expect(rows[0]).toEqual({ type: 'reunion', avec_heure: true });
    const opp = await t.owner.pool.query<{ derniere_activite: Date }>(
      "select derniere_activite from opportunites where instance_id = $1 and source_id = '301'",
      [a.id],
    );
    expect(opp.rows[0]?.derniere_activite.toISOString()).toBe('2026-10-01T09:00:00.000Z');

    portal.calls.length = 0;
    const tacheId = (
      await t.owner.pool.query<{ id: string }>(
        "select id from taches where instance_id = $1 and source_id = '401'",
        [a.id],
      )
    ).rows[0]?.id;
    const armed = { ...a, config: { ecrituresReelles: true } };
    const ecrire = (d: Record<string, unknown>) =>
      inA((tx) =>
        writeVia(
          tx,
          armed,
          'crm',
          { op: 'task.update', data: { tacheId, ...d } },
          { secretsDir, realWrites: true },
        ),
      );
    await ecrire({ type: 'appel', dureeMinutes: 45, occupe: true });
    await ecrire({ type: 'dejeuner' });
    expect(portal.calls.map((c) => c.body)).toEqual([
      { properties: { hs_task_type: 'CALL' } },
      { properties: { hs_task_type: 'TODO' } },
    ]);
  });

  it('writes deal fields, links, company and contact changes, and notes with their links', async () => {
    const id = async (table: string, sourceId: string) =>
      (
        await t.owner.pool.query<{ id: string }>(
          `select id from ${table} where instance_id = $1 and source_id = $2`,
          [a.id, sourceId],
        )
      ).rows[0]?.id;
    const opp = await id('opportunites', '301');
    const agathe = await id('contacts', '201');
    const fonderie = await id('entreprises', '101');
    const dalmas = await id('entreprises', '103');
    const armed = { ...a, config: { ecrituresReelles: true } };
    const ecrire = (op: string, data: Record<string, unknown>) =>
      inA((tx) => writeVia(tx, armed, 'crm', { op, data }, { secretsDir, realWrites: true }));
    portal.calls.length = 0;

    await ecrire('deal.update', {
      opportuniteId: opp,
      titre: 'Structuration 2027',
      montant: 15000,
      echeance: '2026-12-01',
    });
    await ecrire('deal.associer', { opportuniteId: opp, contactId: agathe, entrepriseId: dalmas });
    await ecrire('company.update', { entrepriseId: fonderie, ville: 'Annecy', taille: 50 });
    await ecrire('contact.update', {
      contactId: agathe,
      nom: 'Agathe Vallière-Roux',
      entrepriseId: dalmas,
    });
    await ecrire('note.create', {
      corps: 'Budget validé',
      contactId: agathe,
      entrepriseId: fonderie,
      opportuniteId: opp,
    });
    const assoc = (type: number) => ({
      types: [{ associationCategory: 'HUBSPOT_DEFINED', associationTypeId: type }],
    });
    expect(portal.calls.map(({ method, path }) => `${method} ${path}`)).toEqual([
      'PATCH /crm/v3/objects/deals/301',
      'PUT /crm/v4/objects/deals/301/associations/default/contacts/201',
      'PUT /crm/v4/objects/deals/301/associations/default/companies/103',
      'PATCH /crm/v3/objects/companies/101',
      'PATCH /crm/v3/objects/contacts/201',
      'PUT /crm/v4/objects/contacts/201/associations/default/companies/103',
      'POST /crm/v3/objects/notes',
    ]);
    expect(portal.calls[0]?.body).toEqual({
      properties: { dealname: 'Structuration 2027', amount: '15000', closedate: '2026-12-01' },
    });
    expect(portal.calls[3]?.body).toEqual({
      properties: { city: 'Annecy', numberofemployees: '50' },
    });
    expect(portal.calls[4]?.body).toEqual({
      properties: { firstname: 'Agathe', lastname: 'Vallière-Roux' },
    });
    const note = portal.calls[6]?.body as {
      properties: Record<string, string>;
      associations: { to: { id: string } }[];
    };
    expect(note.properties.hs_note_body).toBe('Budget validé');
    expect(note.associations).toEqual([
      { to: { id: '201' }, ...assoc(202) },
      { to: { id: '101' }, ...assoc(190) },
      { to: { id: '301' }, ...assoc(214) },
    ]);
  });

  it('writes the first and last name of a contact as they are, without guessing where the name splits', async () => {
    const agathe = (
      await t.owner.pool.query<{ id: string }>(
        'select id from contacts where instance_id = $1 and source_id = $2',
        [a.id, '201'],
      )
    ).rows[0]?.id;
    const armed = { ...a, config: { ecrituresReelles: true } };
    const ecrire = (op: string, data: Record<string, unknown>) =>
      inA((tx) => writeVia(tx, armed, 'crm', { op, data }, { secretsDir, realWrites: true }));
    portal.calls.length = 0;
    await ecrire('contact.update', {
      contactId: agathe,
      prenom: 'Agathe Marie',
      nomFamille: 'Vallière Roux',
    });
    await ecrire('contact.update', { contactId: agathe, nomFamille: 'Roux' });
    await ecrire('contact.create', { prenom: 'Alice', nomFamille: 'Fictive' });
    await ecrire('contact.create', { nom: 'Bruno Jean Fictif' });
    expect(
      portal.calls.map((c) => (c.body as { properties: Record<string, string> }).properties),
    ).toEqual([
      { firstname: 'Agathe Marie', lastname: 'Vallière Roux' },
      { lastname: 'Roux' },
      { firstname: 'Alice', lastname: 'Fictive' },
      { firstname: 'Bruno Jean', lastname: 'Fictif' },
    ]);
  });

  it('adds and removes associations between deals, contacts and companies', async () => {
    const id = async (table: string, sourceId: string) =>
      (
        await t.owner.pool.query<{ id: string }>(
          `select id from ${table} where instance_id = $1 and source_id = $2`,
          [a.id, sourceId],
        )
      ).rows[0]?.id;
    const armed = { ...a, config: { ecrituresReelles: true } };
    const ecrire = (op: string, data: Record<string, unknown>) =>
      inA((tx) => writeVia(tx, armed, 'crm', { op, data }, { secretsDir, realWrites: true }));
    const opp = await id('opportunites', '301');
    const agathe = await id('contacts', '201');
    const dalmas = await id('entreprises', '103');
    portal.calls.length = 0;

    await ecrire('association.add', { de: 'affaire', deId: opp, vers: 'contact', versId: agathe });
    await ecrire('association.remove', {
      de: 'affaire',
      deId: opp,
      vers: 'entreprise',
      versId: dalmas,
    });
    await ecrire('association.add', {
      de: 'contact',
      deId: agathe,
      vers: 'entreprise',
      versId: dalmas,
    });
    expect(portal.calls.map(({ method, path }) => `${method} ${path}`)).toEqual([
      'PUT /crm/v4/objects/deals/301/associations/default/contacts/201',
      'DELETE /crm/v4/objects/deals/301/associations/companies/103',
      'PUT /crm/v4/objects/contacts/201/associations/default/companies/103',
    ]);
  });

  it('refuses an association on a record that is not in HubSpot', async () => {
    const armed = { ...a, config: { ecrituresReelles: true } };
    const ecrire = (op: string, data: Record<string, unknown>) =>
      inA((tx) => writeVia(tx, armed, 'crm', { op, data }, { secretsDir, realWrites: true }));
    const natif = (
      await t.owner.pool.query<{ id: string }>(
        `insert into contacts (instance_id, nom) values ($1, 'Contact local fictif') returning id`,
        [a.id],
      )
    ).rows[0]?.id;
    const dalmas = (
      await t.owner.pool.query<{ id: string }>(
        "select id from entreprises where instance_id = $1 and source_id = '103'",
        [a.id],
      )
    ).rows[0]?.id;
    portal.calls.length = 0;
    await expect(
      ecrire('association.add', { de: 'contact', deId: natif, vers: 'entreprise', versId: dalmas }),
    ).rejects.toThrow(/n'existe pas dans HubSpot/);
    expect(portal.calls).toHaveLength(0);
  });

  it('creates a deal in its stage and pipeline, linked to its contact and company', async () => {
    const id = async (table: string, sourceId: string) =>
      (
        await t.owner.pool.query<{ id: string }>(
          `select id from ${table} where instance_id = $1 and source_id = $2`,
          [a.id, sourceId],
        )
      ).rows[0]?.id;
    const armed = { ...a, config: { ecrituresReelles: true } };
    const contactId = await id('contacts', '201');
    const entrepriseId = await id('entreprises', '101');
    portal.calls.length = 0;
    const r = await inA((tx) =>
      writeVia(
        tx,
        armed,
        'crm',
        {
          op: 'deal.create',
          data: {
            titre: 'Audit commercial',
            montant: 9000,
            echeance: '2026-12-15',
            etape: 'qualifiedtobuy',
            contactId,
            entrepriseId,
          },
        },
        { secretsDir, realWrites: true },
      ),
    );
    expect(r).toMatchObject({ simulation: false });
    expect(portal.calls).toEqual([
      {
        method: 'POST',
        path: '/crm/v3/objects/deals',
        body: {
          properties: {
            dealname: 'Audit commercial',
            amount: '9000',
            closedate: '2026-12-15',
            dealstage: 'qualifiedtobuy',
            pipeline: 'default',
          },
          associations: [
            {
              to: { id: '201' },
              types: [{ associationCategory: 'HUBSPOT_DEFINED', associationTypeId: 3 }],
            },
            {
              to: { id: '101' },
              types: [{ associationCategory: 'HUBSPOT_DEFINED', associationTypeId: 5 }],
            },
          ],
        },
      },
    ]);
  });

  it('refuses a deal update made only of fields excluded from the sync', async () => {
    const opp = (
      await t.owner.pool.query<{ id: string }>(
        "select id from opportunites where instance_id = $1 and source_id = '301'",
        [a.id],
      )
    ).rows[0]?.id;
    await inA((tx) =>
      configureConnexion(tx, {
        kind: 'crm',
        fournisseur: 'hubspot',
        reglages: { sens: 'deux_sens', champsExclus: ['phone', 'amount'] },
      }),
    );
    const armed = { ...a, config: { ecrituresReelles: true } };
    try {
      await expect(
        inA((tx) =>
          writeVia(
            tx,
            armed,
            'crm',
            { op: 'deal.update', data: { opportuniteId: opp, montant: 1 } },
            { secretsDir, realWrites: true },
          ),
        ),
      ).rejects.toThrow(/exclu/);
    } finally {
      await inA((tx) =>
        configureConnexion(tx, {
          kind: 'crm',
          fournisseur: 'hubspot',
          reglages: { sens: 'deux_sens', champsExclus: ['phone'] },
        }),
      );
    }
  });

  it('creates a company in HubSpot first, then its copy; in simulation, creates nothing', async () => {
    const before = (await count('entreprises')) ?? 0;
    const simulated = await createEntreprise(t.app.db, a, { nom: 'Scierie Bonnet' }, deps());
    expect(simulated).toMatchObject({ simulation: true });
    expect(await count('entreprises')).toBe(before);
    expect(portal.calls).toHaveLength(0);

    const armed = { ...a, config: { ecrituresReelles: true } };
    const created = await createEntreprise(
      t.app.db,
      armed,
      { nom: 'Scierie Bonnet', ville: 'Thônes' },
      {
        secretsDir,
        realWrites: true,
      },
    );
    expect(created).toMatchObject({ nom: 'Scierie Bonnet', source: 'hubspot' });
    expect(portal.calls).toEqual([
      {
        method: 'POST',
        path: '/crm/v3/objects/companies',
        body: { properties: { name: 'Scierie Bonnet', city: 'Thônes' } },
      },
    ]);
    expect(await count('entreprises')).toBe(before + 1);
  });

  it('archives and merges records in HubSpot, and refuses OS-only records', async () => {
    const id = async (table: string, sourceId: string) =>
      (
        await t.owner.pool.query<{ id: string }>(
          `select id from ${table} where instance_id = $1 and source_id = $2`,
          [a.id, sourceId],
        )
      ).rows[0]?.id;
    const fonderie = await id('entreprises', '101');
    const dalmas = await id('entreprises', '103');
    const armed = { ...a, config: { ecrituresReelles: true } };
    const ecrire = (op: string, data: Record<string, unknown>, realWrites = true) =>
      inA((tx) => writeVia(tx, armed, 'crm', { op, data }, { secretsDir, realWrites }));
    portal.calls.length = 0;

    await ecrire('record.archive', { kind: 'entreprise', id: fonderie });
    await ecrire('record.merge', { kind: 'entreprise', gardeId: fonderie, absorbeId: dalmas });
    expect(portal.calls).toEqual([
      { method: 'DELETE', path: '/crm/v3/objects/companies/101', body: undefined },
      {
        method: 'POST',
        path: '/crm/v3/objects/companies/merge',
        body: { primaryObjectId: '101', objectIdToMerge: '103' },
      },
    ]);

    portal.calls.length = 0;
    const simulation = await ecrire('record.archive', { kind: 'entreprise', id: fonderie }, false);
    expect(simulation).toMatchObject({ simulation: true });
    expect(portal.calls).toEqual([]);

    const locale = (
      await t.owner.pool.query<{ id: string }>(
        "insert into entreprises (instance_id, nom) values ($1, 'Locale fictive') returning id",
        [a.id],
      )
    ).rows[0]?.id;
    await expect(
      ecrire('record.archive', { kind: 'entreprise', id: locale }),
    ).rejects.toBeInstanceOf(EcritureRefusee);
  });

  it('refuses any write when the CRM is mirrored read-only', async () => {
    await inA((tx) =>
      configureConnexion(tx, {
        kind: 'crm',
        fournisseur: 'hubspot',
        reglages: { sens: 'lecture' },
      }),
    );
    await expect(
      inA((tx) => writeVia(tx, a, 'crm', { op: 'deal.stage', data: {} }, deps())),
    ).rejects.toBeInstanceOf(EcritureRefusee);
  });

  it('serves the settings screen without ever sending the token, and saves the settings', async () => {
    const app = buildApp({ pool: t.app.pool, db: t.app.db, version: 'test', secretsDir });
    try {
      const res = await app.inject({ method: 'GET', url: '/api/i/mandat-hubspot/connexions' });
      expect(res.statusCode).toBe(200);
      expect(res.body).not.toContain(TOKEN);
      expect(res.json()).toMatchObject({
        connexions: [
          { kind: 'crm', fournisseur: 'hubspot', secret: { nom: 'HUBSPOT_TOKEN', present: true } },
        ],
        ecrituresReelles: false,
      });

      const bad = await app.inject({
        method: 'PATCH',
        url: '/api/i/mandat-hubspot/connexions/crm',
        payload: { sens: 'partout' },
      });
      expect(bad.statusCode).toBe(400);
      const saved = await app.inject({
        method: 'PATCH',
        url: '/api/i/mandat-hubspot/connexions/crm',
        payload: { frequence: '1h', champsExclus: ['phone', 'annualrevenue'] },
      });
      expect(saved.json()).toMatchObject({
        reglages: { frequence: '1h', champsExclus: ['phone', 'annualrevenue'] },
      });

      const sync = await app.inject({
        method: 'POST',
        url: '/api/i/mandat-hubspot/connexions/crm/sync',
      });
      expect(sync.statusCode).toBe(200);
      expect(sync.json()).toHaveProperty('lus');
    } finally {
      await app.close();
    }
  });

  it('leaves out excluded email domains: removes their copies, skips them, brings them back', async () => {
    const app = buildApp({ pool: t.app.pool, db: t.app.db, version: 'test', secretsDir });
    const mirrored = async (table: string, sourceId: string) =>
      (
        await t.owner.pool.query(
          `select 1 from ${table} where instance_id = $1 and source = 'hubspot' and source_id = $2`,
          [a.id, sourceId],
        )
      ).rowCount;
    const patch = (domainesExclus: string[]) =>
      app.inject({
        method: 'PATCH',
        url: '/api/i/mandat-hubspot/connexions/crm',
        payload: { domainesExclus },
      });
    try {
      expect(await mirrored('contacts', '202')).toBe(1);
      const refused = await patch(['pas un domaine']);
      expect(refused.statusCode).toBe(400);
      expect(refused.json()).toEqual({
        error: 'Un domaine de la liste est invalide (exemple attendu : ma-banque.fr).',
      });

      const saved = await patch(['https://www.Menuiserie-Arpin.example/contact']);
      expect(saved.json()).toMatchObject({
        reglages: { domainesExclus: ['menuiserie-arpin.example'] },
      });
      expect(await mirrored('contacts', '202')).toBe(0);
      expect(await mirrored('entreprises', '102')).toBe(0);
      const deal = await t.owner.pool.query<{ entreprise_id: string | null }>(
        "select entreprise_id, contact_id from opportunites where instance_id = $1 and source_id = '302'",
        [a.id],
      );
      expect(deal.rows[0]).toEqual({ entreprise_id: null, contact_id: null });
      const journal = await t.owner.pool.query<{ action: string }>(
        'select action from journal where instance_id = $1 order by id desc limit 1',
        [a.id],
      );
      expect(journal.rows[0]?.action).toMatch(/2 fiches retirées de la copie/);

      await t.owner.pool.query(
        "update connexions set derniere_synchro = null where instance_id = $1 and kind = 'crm'",
        [a.id],
      );
      await syncConnexion(t.app.db, a, 'crm', deps());
      expect(await mirrored('contacts', '202')).toBe(0);
      expect(await mirrored('entreprises', '102')).toBe(0);
      expect(await mirrored('contacts', '201')).toBe(1);

      // A mirrored contact whose email moves to an excluded domain leaves the copy too.
      const agathe = data.contacts[0];
      if (agathe) {
        agathe.properties.email = 'agathe@menuiserie-arpin.example';
        agathe.properties.lastmodifieddate = new Date(Date.now() + 180_000).toISOString();
      }
      await syncConnexion(t.app.db, a, 'crm', deps());
      expect(await mirrored('contacts', '201')).toBe(0);

      await patch([]);
      await syncConnexion(t.app.db, a, 'crm', deps());
      expect(await mirrored('contacts', '202')).toBe(1);
      expect(await mirrored('entreprises', '102')).toBe(1);
    } finally {
      await app.close();
    }
  });

  it('changes one setting without resetting the others', async () => {
    const app = buildApp({ pool: t.app.pool, db: t.app.db, version: 'test', secretsDir });
    const patch = async (payload: object) =>
      (
        await app.inject({ method: 'PATCH', url: '/api/i/mandat-hubspot/connexions/crm', payload })
      ).json<{ reglages: Record<string, unknown> }>().reglages;
    const { rows } = await t.owner.pool.query<{ reglages: object }>(
      "select reglages from connexions where instance_id = $1 and kind = 'crm'",
      [a.id],
    );
    try {
      const choisis = {
        frequence: '1h',
        sens: 'deux_sens',
        objets: ['entreprises', 'contacts'],
        champsExclus: ['phone'],
      };
      await patch(choisis);
      expect(await patch({ frequence: '15min' })).toMatchObject({ ...choisis, frequence: '15min' });
      expect(await patch({ domainesExclus: [] })).toMatchObject({
        ...choisis,
        frequence: '15min',
      });
    } finally {
      await t.owner.pool.query(
        "update connexions set reglages = $2, derniere_synchro = null where instance_id = $1 and kind = 'crm'",
        [a.id, rows[0]?.reglages],
      );
      await syncConnexion(t.app.db, a, 'crm', deps());
      await app.close();
    }
  });

  it('stops following tasks: removes their copies only, and brings them back when followed again', async () => {
    const app = buildApp({ pool: t.app.pool, db: t.app.db, version: 'test', secretsDir });
    const tachesDe = async (source: string) =>
      (
        await t.owner.pool.query<{ id: string }>(
          'select id from taches where instance_id = $1 and source = $2',
          [a.id, source],
        )
      ).rows.map((r) => r.id);
    const patch = (payload: object) =>
      app.inject({ method: 'PATCH', url: '/api/i/mandat-hubspot/connexions/crm', payload });
    const tous = ['entreprises', 'contacts', 'transactions', 'taches'];
    const ecritures = () =>
      portal.calls.filter((c) => c.method === 'PATCH' || c.method === 'DELETE').length;
    try {
      const copies = await tachesDe('hubspot');
      expect(copies.length).toBeGreaterThan(0);
      await t.owner.pool.query(
        "insert into taches (instance_id, titre, canal) values ($1, 'Tâche créée dans l’OS', 'autre')",
        [a.id],
      );
      const natives = await tachesDe('natif');
      const sujet = await t.owner.pool.query<{ id: string }>(
        "insert into sujets (instance_id, type, titre, origine, tache_id) values ($1, 'autre', 'Sujet fictif', 'os', $2) returning id",
        [a.id, copies[0]],
      );
      const avant = ecritures();

      // Another setting, or the same list, removes nothing.
      await patch({ objets: tous });
      expect(await tachesDe('hubspot')).toEqual(copies);

      expect((await patch({ objets: tous.slice(0, 3) })).statusCode).toBe(200);
      expect(await tachesDe('hubspot')).toEqual([]);
      expect(await tachesDe('natif')).toEqual(natives);
      const { rows } = await t.owner.pool.query('select tache_id from sujets where id = $1', [
        sujet.rows[0]?.id,
      ]);
      expect(rows).toEqual([{ tache_id: null }]);
      const journal = await t.owner.pool.query<{ action: string }>(
        'select action from journal where instance_id = $1 order by id desc limit 1',
        [a.id],
      );
      expect(journal.rows[0]?.action).toContain(`${copies.length} tâches retirées de la copie`);
      await syncConnexion(t.app.db, a, 'crm', deps());
      expect(await tachesDe('hubspot')).toEqual([]);
      expect(ecritures()).toBe(avant);

      await patch({ objets: tous });
      await syncConnexion(t.app.db, a, 'crm', deps());
      expect((await tachesDe('hubspot')).length).toBe(copies.length);
    } finally {
      await app.close();
    }
  });

  it('removes the copies of records merged away or deleted in HubSpot, and keeps the others', async () => {
    const mirrored = async (table: string, sourceId: string) =>
      (
        await t.owner.pool.query(
          `select 1 from ${table} where instance_id = $1 and source = 'hubspot' and source_id = $2`,
          [a.id, sourceId],
        )
      ).rowCount;
    // A task made in the OS and linked to the deal that goes away must survive without the link.
    const natif = await t.owner.pool.query<{ id: string }>(
      `update taches set opportunite_id = (select id from opportunites where instance_id = $1 and source_id = '303'),
         source = 'natif', source_id = null
       where instance_id = $1 and source_id = '401' returning id`,
      [a.id],
    );
    data.companies = data.companies.filter((c) => c.id !== '103');
    data.deals = data.deals.filter((d) => d.id !== '303');
    data.contacts = data.contacts.filter((c) => c.id !== '202');

    const report = await syncConnexion(t.app.db, a, 'crm', deps());
    expect(report.erreurs).toEqual([]);
    expect(await mirrored('entreprises', '103')).toBe(0);
    expect(await mirrored('opportunites', '303')).toBe(0);
    expect(await mirrored('contacts', '202')).toBe(0);
    expect(await mirrored('entreprises', '101')).toBe(1);
    expect(await mirrored('opportunites', '301')).toBe(1);
    expect(await mirrored('contacts', '201')).toBe(1);
    const tache = await t.owner.pool.query<{ opportunite_id: string | null }>(
      'select opportunite_id from taches where instance_id = $1 and id = $2',
      [a.id, natif.rows[0]?.id],
    );
    expect(tache.rows).toHaveLength(1);
    expect(tache.rows[0]?.opportunite_id).toBeNull();
    const journal = await t.owner.pool.query<{ action: string }>(
      "select action from journal where instance_id = $1 and action like '%absentes de HubSpot%'",
      [a.id],
    );
    expect(journal.rows[0]?.action).toMatch(/3 fiches absentes de HubSpot retirées de la copie/);
  });

  it('refuses to remove a large share of the copy at once (a token problem is not a cleanup)', async () => {
    const before = await count('entreprises');
    data.companies = [];
    const report = await syncConnexion(t.app.db, a, 'crm', deps());
    expect(report.erreurs.join(' ')).toMatch(/nettoyage ignoré/i);
    expect(await count('entreprises')).toBe(before);
  });

  it('explains a missing token without leaking any secret', async () => {
    const other = await createInstance(t.owner.db, {
      slug: 'sans-jeton',
      nom: 'Sans jeton',
      type: 'mandat',
    });
    await withInstance(t.app.db, other.id, (tx) =>
      configureConnexion(tx, { kind: 'crm', fournisseur: 'hubspot', reglages: {} }),
    );
    await expect(syncConnexion(t.app.db, other, 'crm', deps())).rejects.toThrow(
      /HUBSPOT_TOKEN dans secrets\/instances\/sans-jeton\.env/,
    );
    await expect(syncConnexion(t.app.db, other, 'crm', deps())).rejects.not.toThrow(TOKEN);
  });
});

describe('texteBrut', () => {
  it('removes tags, decodes entities and truncates', () => {
    expect(texteBrut('<p>A &lt;b&gt; &quot;c&quot;</p><br/>d', 2000)).toBe('A <b> "c" d');
    expect(texteBrut('x'.repeat(10), 5)).toBe('xxxx…');
    expect(texteBrut(null)).toBeNull();
  });
});
