import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { buildApp } from '../app.js';
import { contacts } from '../crm/schema.js';
import { currentInstance } from '../db/columns.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { createInstance } from '../instances/service.js';
import { createToken } from '../mcp/tokens.js';
import { planifier } from '../routines/planification.js';
import { executions } from '../routines/schema.js';
import { modifierRoutine } from '../routines/service.js';
import { deposerSujet, type DepotSujet } from './depot.js';
import { appliquerLot } from './lot.js';
import { sujetsTraites } from './report.js';
import { modifierSujet } from './service.js';
import {
  acquitterTri,
  annulerTri,
  ecarterTri,
  entreesATrier,
  lancerTri,
  proposerTri,
  triEnAttente,
  type PropositionTri,
} from './tri.js';

const INCONNU = '00000000-0000-4000-8000-000000000000';

describe('Inbox : tri par la routine, paquets et acquittement', () => {
  let t: TestApp;
  let secretsDir: string;
  let app: ReturnType<typeof buildApp>;
  let propre: Instance;
  let mandat: Instance;
  let planifie: Instance;
  let client: Client;
  let n = 0;
  const deps = () => ({ secretsDir, realWrites: false });

  const deposer = async (i: Instance, extra: Partial<DepotSujet> = {}) =>
    (
      await withInstance(t.app.db, i.id, (tx) =>
        deposerSujet(tx, {
          type: 'mail_a_repondre',
          titre: `Sujet fictif ${++n}`,
          origine: 'messagerie',
          source: 'routine',
          sourceId: `cle-${n}`,
          ...extra,
        }),
      )
    ).id;
  const proposer = (i: Instance, propositions: PropositionTri[]) =>
    withInstance(t.app.db, i.id, (tx) => proposerTri(tx, propositions, 'agent'));
  const aTrier = (i: Instance) => withInstance(t.app.db, i.id, (tx) => entreesATrier(tx));
  const ligne = async (id: string) => {
    const { rows } = await t.owner.pool.query<{
      statut: string;
      priorite: number;
      tache_id: string | null;
      tri: { etat: string; decision?: string } | null;
    }>('select statut, priorite, tache_id, tri from sujets where id = $1', [id]);
    return rows[0]!;
  };
  // Le tri déjà proposé ne doit pas peser sur le test suivant.
  const vider = (i: Instance) =>
    t.owner.pool.query(
      "update sujets set statut = 'traite' where instance_id = $1 and statut = 'a_traiter'",
      [i.id],
    );

  beforeAll(async () => {
    t = await setupTestApp();
    secretsDir = await mkdtemp(path.join(tmpdir(), 'simatis-tri-'));
    app = buildApp({
      pool: t.app.pool,
      db: t.app.db,
      version: 'test',
      secretsDir,
      realWrites: false,
    });
    propre = await createInstance(t.owner.db, {
      slug: 'tri-propre',
      nom: 'Propre',
      type: 'propre',
    });
    mandat = await createInstance(t.owner.db, {
      slug: 'tri-mandat',
      nom: 'Mandat',
      type: 'mandat',
    });
    planifie = await createInstance(t.owner.db, {
      slug: 'tri-planifie',
      nom: 'Planifié',
      type: 'mandat',
    });
    const base = await app.listen({ host: '127.0.0.1', port: 0 });
    const { token } = await createToken(t.owner.db, {
      nom: 'tri',
      portee: 'instance',
      instanceId: mandat.id,
    });
    client = new Client({ name: 'test', version: '0' });
    await client.connect(
      new StreamableHTTPClientTransport(new URL('/mcp', base), {
        requestInit: { headers: { Authorization: `Bearer ${token}` } },
      }),
    );
  });

  afterAll(async () => {
    await client.close();
    await app.close();
    await rm(secretsDir, { recursive: true, force: true });
    await t.drop();
  });

  it('liste les entrées ouvertes et repère un doublon probable du même contact', async () => {
    const contactId = await withInstance(t.app.db, mandat.id, async (tx) => {
      const [c] = await tx
        .insert(contacts)
        .values({ instanceId: currentInstance, nom: 'Contact Fictif' })
        .returning({ id: contacts.id });
      return c!.id;
    });
    const premier = await deposer(mandat, { titre: 'Demande de devis fictive', contactId });
    const second = await deposer(mandat, { titre: 'RE: demande de  devis fictive', contactId });
    const autre = await deposer(mandat, { titre: 'Demande de devis fictive' });
    const liste = await aTrier(mandat);
    expect(liste.find((e) => e.id === second)).toMatchObject({
      doublonProbableDe: premier,
      contact: 'Contact Fictif',
      reponsePrete: false,
    });
    expect(liste.find((e) => e.id === premier)?.doublonProbableDe).toBeNull();
    // Sans contact, un même titre ne suffit pas.
    expect(liste.find((e) => e.id === autre)?.doublonProbableDe).toBeNull();
    await vider(mandat);
  });

  it("enregistre les propositions sans rien appliquer d'autre que la priorité de ce qui reste", async () => {
    const a = await deposer(mandat);
    const b = await deposer(mandat);
    const c = await deposer(mandat);
    const r = await proposer(mandat, [
      { id: a, decision: 'classer', raison: 'Publicité fictive', priorite: 1 },
      { id: b, decision: 'repondre', raison: 'Question fictive', priorite: 5 },
      { id: c, decision: 'tache', raison: 'À faire', echeance: '2027-01-15T09:00:00+01:00' },
    ]);
    expect(r).toEqual({ enregistrees: 3, ignorees: [] });
    expect(await ligne(a)).toMatchObject({
      statut: 'a_traiter',
      priorite: 3,
      tri: { etat: 'propose', decision: 'classer', raison: 'Publicité fictive' },
    });
    expect(await ligne(b)).toMatchObject({ statut: 'a_traiter', priorite: 5 });
    expect((await ligne(c)).tri).toMatchObject({ echeance: '2027-01-15T09:00:00+01:00' });
    // Déjà triées : la routine ne les relit pas.
    expect(await aTrier(mandat)).toEqual([]);
    await vider(mandat);
  });

  it('relit une entrée qui a changé depuis sa proposition', async () => {
    const a = await deposer(mandat);
    await proposer(mandat, [{ id: a, decision: 'a_voir', raison: 'Incertain' }]);
    expect(await aTrier(mandat)).toEqual([]);
    await t.owner.pool.query(
      "update sujets set updated_at = now() + interval '1 minute' where id = $1",
      [a],
    );
    expect((await aTrier(mandat)).map((e) => e.id)).toEqual([a]);
    await vider(mandat);
  });

  it('ignore ce qui ne se trie pas, avec la raison', async () => {
    const ouverte = await deposer(mandat);
    const close = await deposer(mandat);
    const ecartee = await deposer(mandat);
    const ailleurs = await deposer(propre);
    await appliquerLot(t.app.db, mandat, [close], { action: 'traite' });
    await ecarterTri(t.app.db, mandat, [ecartee]);
    const r = await proposer(mandat, [
      { id: close, decision: 'classer', raison: 'x' },
      { id: ecartee, decision: 'classer', raison: 'x' },
      { id: ailleurs, decision: 'classer', raison: 'x' },
      { id: INCONNU, decision: 'classer', raison: 'x' },
      { id: ouverte, decision: 'doublon', raison: 'x' },
      { id: ouverte, decision: 'classer', raison: 'seconde proposition, ignorée' },
    ]);
    expect(r.enregistrees).toBe(0);
    expect(r.ignorees).toEqual([
      { id: close, raison: 'Entrée déjà traitée.' },
      { id: ecartee, raison: 'Le pilote a déjà décidé pour cette entrée.' },
      { id: ailleurs, raison: 'Entrée introuvable dans cet espace.' },
      { id: INCONNU, raison: 'Entrée introuvable dans cet espace.' },
      {
        id: ouverte,
        raison: "Doublon : l'entrée doublée doit être une autre entrée ouverte de cet espace.",
      },
    ]);
    expect((await ligne(ouverte)).tri).toBeNull();
    // Une entrée écartée par le pilote ne revient plus dans la liste à trier.
    expect((await aTrier(mandat)).map((e) => e.id)).toEqual([ouverte]);
    await vider(mandat);
    await vider(propre);
  });

  it('range les propositions en paquets, tous espaces confondus dans Mon activité', async () => {
    const a = await deposer(mandat);
    const b = await deposer(mandat);
    const c = await deposer(propre);
    const nonTriee = await deposer(propre);
    await proposer(mandat, [
      { id: a, decision: 'doublon', raison: 'Même demande', doublonDe: b },
      { id: b, decision: 'a_voir', raison: 'À vous de voir' },
    ]);
    await proposer(propre, [{ id: c, decision: 'classer', raison: 'Publicité fictive' }]);
    const tri = await triEnAttente(t.app.db, propre);
    expect(tri.total).toBe(3);
    expect(tri.aTrier).toBe(1);
    expect(tri.enCours).toBe(false);
    expect(tri.proposeLe).not.toBeNull();
    expect(tri.paquets.map((p) => [p.decision, p.lignes.map((l) => l.id)])).toEqual([
      ['classer', [c]],
      ['doublon', [a]],
      ['a_voir', [b]],
    ]);
    expect(tri.paquets[1]?.lignes[0]).toMatchObject({
      raison: 'Même demande',
      instance: { slug: 'tri-mandat' },
    });
    expect(tri.paquets[1]?.lignes[0]?.doublonDe?.id).toBe(b);
    // Depuis le mandat, seules ses entrées.
    expect((await triEnAttente(t.app.db, mandat)).total).toBe(2);
    expect(nonTriee).toBeTruthy();
    await vider(mandat);
    await vider(propre);
  });

  it('acquitte : classe sans suite, crée la tâche, laisse au pilote ce qui lui revient', async () => {
    const classer = await deposer(mandat);
    const original = await deposer(mandat);
    const doublon = await deposer(mandat);
    const tache = await deposer(mandat, { titre: 'Préparer une offre fictive' });
    const repondre = await deposer(mandat);
    const ailleurs = await deposer(propre);
    await proposer(mandat, [
      { id: classer, decision: 'classer', raison: 'x' },
      { id: doublon, decision: 'doublon', raison: 'x', doublonDe: original },
      { id: tache, decision: 'tache', raison: 'x', echeance: '2027-01-15T09:00:00+01:00' },
      { id: repondre, decision: 'repondre', raison: 'x' },
    ]);
    await proposer(propre, [{ id: ailleurs, decision: 'classer', raison: 'x' }]);
    const r = await acquitterTri(
      t.app.db,
      propre,
      [classer, doublon, tache, repondre, ailleurs, original, INCONNU],
      deps(),
    );
    expect(r.faits.sort()).toEqual([classer, doublon, tache, ailleurs].sort());
    expect(r.refuses).toEqual(
      expect.arrayContaining([
        { id: repondre, raison: 'Rien à acquitter : cette entrée vous revient.' },
        { id: original, raison: 'Aucune proposition de tri à acquitter.' },
        { id: INCONNU, raison: 'Entrée introuvable.' },
      ]),
    );
    expect(await ligne(classer)).toMatchObject({ statut: 'sans_suite', tri: { etat: 'acquitte' } });
    expect(await ligne(ailleurs)).toMatchObject({ statut: 'sans_suite' });
    const devenue = await ligne(tache);
    expect(devenue).toMatchObject({ statut: 'tache', tri: { etat: 'acquitte' } });
    const { rows } = await t.owner.pool.query<{ titre: string; echeance: Date }>(
      'select titre, echeance from taches where id = $1',
      [devenue.tache_id],
    );
    expect(rows[0]?.titre).toBe('Préparer une offre fictive');
    expect(rows[0]?.echeance.toISOString()).toBe('2027-01-15T08:00:00.000Z');
    // Classée sans suite : jamais reportée dans le second cerveau.
    const reportes = await withInstance(t.app.db, mandat.id, (tx) => sujetsTraites(tx));
    expect(reportes.map((s) => s.id)).not.toContain(classer);
    // Une seconde fois : tout est refusé, rien ne change.
    const encore = await acquitterTri(t.app.db, mandat, [classer, tache], deps());
    expect(encore.faits).toEqual([]);

    const annule = await annulerTri(t.app.db, propre, [classer, tache, ailleurs, repondre]);
    expect(annule.faits.sort()).toEqual([classer, tache, ailleurs].sort());
    expect(annule.refuses).toEqual([{ id: repondre, raison: 'Rien à annuler pour cette entrée.' }]);
    expect(annule.tachesGardees).toBe(0);
    expect(await ligne(classer)).toMatchObject({ statut: 'a_traiter', tri: { etat: 'propose' } });
    expect(await ligne(tache)).toMatchObject({ statut: 'a_traiter', tache_id: null });
    const reste = await t.owner.pool.query('select 1 from taches where id = $1', [
      devenue.tache_id,
    ]);
    expect(reste.rowCount).toBe(0);
    // De retour dans les paquets, sans repasser par la routine.
    expect((await triEnAttente(t.app.db, mandat)).total).toBe(3);
    expect(await aTrier(mandat)).toEqual([expect.objectContaining({ id: original })]);
    await vider(mandat);
    await vider(propre);
  });

  it("garde à l'annulation une tâche déjà modifiée", async () => {
    const a = await deposer(mandat);
    await proposer(mandat, [{ id: a, decision: 'tache', raison: 'x' }]);
    await acquitterTri(t.app.db, mandat, [a], deps());
    const { tache_id: tacheId } = await ligne(a);
    await t.owner.pool.query(
      "update taches set updated_at = created_at + interval '1 hour' where id = $1",
      [tacheId],
    );
    const r = await annulerTri(t.app.db, mandat, [a]);
    expect(r).toMatchObject({ faits: [a], tachesGardees: 1 });
    expect(await ligne(a)).toMatchObject({ statut: 'a_traiter', tache_id: null });
    const reste = await t.owner.pool.query('select 1 from taches where id = $1', [tacheId]);
    expect(reste.rowCount).toBe(1);
    await vider(mandat);
  });

  it('un choix du pilote sort l’entrée du tri pour de bon', async () => {
    const modifiee = await deposer(mandat);
    const enLot = await deposer(mandat);
    const sortie = await deposer(mandat);
    await proposer(mandat, [
      { id: modifiee, decision: 'classer', raison: 'x' },
      { id: enLot, decision: 'classer', raison: 'x' },
      { id: sortie, decision: 'classer', raison: 'x' },
    ]);
    await modifierSujet(t.app.db, mandat, modifiee, { priorite: 4 });
    await appliquerLot(t.app.db, mandat, [enLot], { action: 'modifier', priorite: 2 });
    expect(await ecarterTri(t.app.db, mandat, [sortie])).toEqual({ faits: [sortie], refuses: [] });
    for (const id of [modifiee, enLot, sortie])
      expect(await ligne(id)).toMatchObject({ statut: 'a_traiter', tri: { etat: 'ecarte' } });
    expect((await triEnAttente(t.app.db, mandat)).total).toBe(0);
    expect(await aTrier(mandat)).toEqual([]);
    const r = await acquitterTri(t.app.db, mandat, [modifiee], deps());
    expect(r.refuses).toEqual([{ id: modifiee, raison: 'Aucune proposition de tri à acquitter.' }]);
    await vider(mandat);
  });

  it('les outils de la routine lisent et proposent, dans leur seul espace', async () => {
    const a = await deposer(mandat, { resume: 'x'.repeat(3000) });
    const ailleurs = await deposer(propre);
    const appeler = async (name: string, args: object = {}) => {
      const r = (await client.callTool({ name, arguments: { ...args } })) as {
        isError?: boolean;
        content: { text: string }[];
      };
      return { erreur: r.isError === true, texte: r.content[0]?.text ?? '' };
    };
    const lu = await appeler('entrees_a_trier');
    const entrees = (JSON.parse(lu.texte) as { entrees: { id: string; resume: string }[] }).entrees;
    expect(entrees.map((e) => e.id)).toEqual([a]);
    expect(entrees[0]?.resume).toHaveLength(1500);
    const invalide = await appeler('proposer_tri', {
      propositions: [{ id: a, decision: 'supprimer', raison: 'x' }],
    });
    expect(invalide.erreur).toBe(true);
    const r = await appeler('proposer_tri', {
      propositions: [
        { id: a, decision: 'classer', raison: 'Publicité fictive' },
        { id: ailleurs, decision: 'classer', raison: 'x' },
      ],
    });
    expect(r.erreur).toBe(false);
    expect(JSON.parse(r.texte)).toEqual({
      enregistrees: 1,
      ignorees: [{ id: ailleurs, raison: 'Entrée introuvable dans cet espace.' }],
    });
    expect((await ligne(ailleurs)).tri).toBeNull();
    await vider(mandat);
    await vider(propre);
  });

  it('se lance une fois après la routine Inbox du jour, et seulement s’il y a à trier', async () => {
    const maintenant = new Date();
    const tris = () =>
      t.owner.db
        .select()
        .from(executions)
        .where(and(eq(executions.instanceId, planifie.id), eq(executions.routine, 'tri')));
    const inboxTerminee = () =>
      t.owner.db.insert(executions).values({
        instanceId: planifie.id,
        routine: 'inbox',
        statut: 'terminee',
        demandePar: 'planification',
        debut: new Date(maintenant.getTime() - 60_000),
        fin: new Date(maintenant.getTime() - 1000),
      });
    await deposer(planifie);
    // Pas de routine Inbox terminée aujourd'hui : rien.
    await planifier(t.app.db, maintenant);
    expect(await tris()).toEqual([]);
    await inboxTerminee();
    await planifier(t.app.db, maintenant);
    expect(await tris()).toMatchObject([{ statut: 'demandee', demandePar: 'planification' }]);
    // Une fois terminé, le tri ne repart pas pour le même passage de la routine Inbox.
    await t.owner.db
      .update(executions)
      .set({ statut: 'terminee', fin: new Date() })
      .where(and(eq(executions.instanceId, planifie.id), eq(executions.routine, 'tri')));
    await planifier(t.app.db, maintenant);
    expect(await tris()).toHaveLength(1);
  });

  it('ne se lance pas seule sans entrée à trier, ni quand elle est réglée « à la demande »', async () => {
    const maintenant = new Date();
    const lancer = async (i: Instance) => {
      await t.owner.db.insert(executions).values({
        instanceId: i.id,
        routine: 'inbox',
        statut: 'terminee',
        demandePar: 'planification',
        fin: new Date(maintenant.getTime() - 1000),
      });
      await planifier(t.app.db, maintenant);
      return t.owner.db
        .select()
        .from(executions)
        .where(and(eq(executions.instanceId, i.id), eq(executions.routine, 'tri')));
    };
    const vide = await createInstance(t.owner.db, {
      slug: 'tri-vide',
      nom: 'Vide',
      type: 'mandat',
    });
    expect(await lancer(vide)).toEqual([]);
    const demande = await createInstance(t.owner.db, {
      slug: 'tri-demande',
      nom: 'À la demande',
      type: 'mandat',
    });
    await deposer(demande);
    await withInstance(t.app.db, demande.id, (tx) =>
      modifierRoutine(tx, 'tri', { params: { declenchement: 'À la demande seulement' } }),
    );
    expect(await lancer(demande)).toEqual([]);
    // À la demande : « Trier maintenant » la lance, une seule fois.
    expect(await lancerTri(t.app.db, demande)).toEqual({ lances: 1, refus: null });
    expect(await lancerTri(t.app.db, demande)).toEqual({
      lances: 0,
      refus: 'Une exécution de cette routine est déjà en cours.',
    });
    expect((await triEnAttente(t.app.db, demande)).enCours).toBe(true);
  });

  it('API : lit les paquets, acquitte, annule, et refuse un corps invalide', async () => {
    const a = await deposer(mandat);
    const b = await deposer(mandat);
    await proposer(mandat, [
      { id: a, decision: 'classer', raison: 'Publicité fictive' },
      { id: b, decision: 'a_voir', raison: 'À vous de voir' },
    ]);
    const url = (suite = '') => `/api/i/tri-mandat/inbox/tri${suite}`;
    const post = (suite: string, payload: object) =>
      app.inject({ method: 'POST', url: url(suite), payload });
    const lu = await app.inject({ method: 'GET', url: url() });
    expect(lu.statusCode).toBe(200);
    expect(lu.json<{ total: number }>().total).toBe(2);
    expect((await post('/acquitter', { ids: [] })).statusCode).toBe(400);
    expect((await post('/acquitter', { ids: ['pas-un-uuid'] })).statusCode).toBe(400);
    expect((await post('/acquitter', { ids: [a], autre: 1 })).statusCode).toBe(400);
    const fait = await post('/acquitter', { ids: [a] });
    expect(fait.json()).toEqual({ faits: [a], refuses: [] });
    expect(await ligne(a)).toMatchObject({ statut: 'sans_suite' });
    const annule = await post('/annuler', { ids: [a] });
    expect(annule.json()).toEqual({ faits: [a], refuses: [], tachesGardees: 0 });
    const ecarte = await post('/ecarter', { ids: [b] });
    expect(ecarte.json()).toEqual({ faits: [b], refuses: [] });
    expect((await app.inject({ method: 'GET', url: url() })).json<{ total: number }>().total).toBe(
      1,
    );
    const lance = await post('/lancer', {});
    expect(lance.statusCode).toBe(200);
    expect(lance.json()).toEqual({ lances: 0, refus: null });
    await vider(mandat);
  });
});
