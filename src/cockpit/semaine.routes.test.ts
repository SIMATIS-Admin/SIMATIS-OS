import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { configureConnexion } from '../connexions/service.js';
import { taches } from '../crm/schema.js';
import { withInstance } from '../db/context.js';
import { createInstance, setModule } from '../instances/service.js';
import type { Instance } from '../instances/schema.js';
import { ajouterElement } from '../plan-action/elements.js';
import { createPlan } from '../plan-action/service.js';
import {
  planActeurs,
  planActions,
  plansAction,
  planResponsabilites,
} from '../plan-action/schema.js';
import { writeGoogleAppSecret } from '../secrets.js';
import { registerCockpitRoutes } from './routes.js';
import { cockpitSemaines } from './schema.js';
import type { SemaineDuCockpit } from './semaine-service.js';
import { preparerSemaineDuVendredi } from './semaine-service.js';

// Vendredi 15 janvier 2027 : la semaine à planifier commence le lundi 18.
const VENDREDI = new Date('2027-01-15T09:00:00Z');
const LUNDI = '2027-01-18';

describe('Semaine du cockpit : proposition et validation', () => {
  let t: TestApp;
  let app: FastifyInstance;
  let secretsDir: string;
  let propre: Instance;
  let mandat: Instance;
  const horloge = VENDREDI;
  let evenementsGoogle: unknown[] = [];
  const db = () => t.app.db;
  const ids: Record<string, string> = {};

  const googleFetch = (url: string) =>
    Promise.resolve(
      new Response(
        JSON.stringify(
          url.includes('oauth2') ? { access_token: 'jeton-fictif' } : { items: evenementsGoogle },
        ),
      ),
    );

  const api = async (method: 'GET' | 'POST', slug: string, url: string, payload?: unknown) => {
    const r = await app.inject({
      method,
      url: `/api/i/${slug}/cockpit/${url}`,
      ...(payload === undefined ? {} : { payload: payload as object }),
    });
    return { status: r.statusCode, body: r.json<SemaineDuCockpit & { error?: string }>() };
  };

  // Un plan formel actif : une action à faire, une faite, un rituel, un parent et sa sous-action,
  // une action du client, et une déjà portée par une tâche ouverte.
  const peuplerPlan = async () => {
    const plan = await createPlan(db(), mandat, { titre: 'Plan fictif', nature: 'formel' });
    await withInstance(t.owner.db, mandat.id, (tx) =>
      tx.update(plansAction).set({ statut: 'actif' }).where(eq(plansAction.id, plan.id)),
    );
    const chantier = await ajouterElement(db(), mandat, plan.id, 'chantiers', {
      titre: 'Chantier fictif',
      priorite: 'Priorité 1',
    });
    const action = async (titre: string, extra: Record<string, unknown> = {}) => {
      const a = await ajouterElement(db(), mandat, plan.id, 'actions', {
        chantierId: chantier.id,
        titre,
        ...extra,
      });
      ids[titre] = a.id;
      return a;
    };
    await action('À faire', { fin: '2027-01-22' });
    await action('Déjà faite');
    await action('Rituel', { continue: true });
    const parent = await action('Parent');
    await action('Sous-action', { parentId: parent.id });
    await action('Du client');
    await action('Déjà portée');
    await withInstance(t.owner.db, mandat.id, async (tx) => {
      await tx
        .update(planActions)
        .set({ statut: 'faite' })
        .where(eq(planActions.id, ids['Déjà faite']!));
      const [acteur] = await tx
        .insert(planActeurs)
        .values({
          instanceId: mandat.id,
          planId: plan.id,
          camp: 'client',
          libelle: 'Client fictif',
        })
        .returning({ id: planActeurs.id });
      await tx.insert(planResponsabilites).values({
        instanceId: mandat.id,
        actionId: ids['Du client']!,
        acteurId: acteur!.id,
        role: 'R',
      });
      await tx.insert(taches).values({
        instanceId: mandat.id,
        titre: 'Tâche existante',
        canal: 'tache',
        type: 'tache',
        interne: true,
        planActionId: ids['Déjà portée']!,
      });
    });
  };

  beforeAll(async () => {
    t = await setupTestApp();
    propre = await createInstance(t.owner.db, {
      slug: 'sem-propre',
      nom: 'Activité fictive',
      type: 'propre',
    });
    await createInstance(t.owner.db, { slug: 'sem-mandat', nom: 'Verrerie Alpha', type: 'mandat' });
    mandat = await setModule(t.owner.db, 'sem-mandat', 'plan-action', true);
    // Un second mandat sans plan d'action : il ne doit rien proposer.
    await createInstance(t.owner.db, { slug: 'sem-autre', nom: 'Autre fictif', type: 'mandat' });
    await peuplerPlan();
    secretsDir = await mkdtemp(path.join(tmpdir(), 'simatis-semaine-'));
    app = Fastify();
    registerCockpitRoutes(app, {
      db: t.app.db,
      connexionDeps: { secretsDir, realWrites: false },
      googleFetch,
      maintenant: () => horloge,
    });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    await t.drop();
    await rm(secretsDir, { recursive: true, force: true });
  });

  it('propose les actions à mener, sans les faites, rituels, parents, actions du client ni déjà portées', async () => {
    const { status, body } = await api('GET', 'sem-propre', 'semaine');
    expect(status).toBe(200);
    expect(body.lundi).toBe(LUNDI);
    expect(body.statut).toBe('proposee');
    expect(body.agenda).toBe('non_configure');
    expect(body.taches.map((x) => x.id).sort()).toEqual(
      [ids['À faire'], ids['Sous-action']].sort(),
    );
    expect(body.jours.map((j) => j.jour)).toEqual([
      '2027-01-18',
      '2027-01-19',
      '2027-01-20',
      '2027-01-21',
      '2027-01-22',
    ]);
    // Aucun jour de présence chez le mandat : tout se range les jours de Mon activité.
    expect(body.taches.every((x) => x.jour !== null)).toBe(true);
  });

  it('relit les plans à chaque fois, et n’enregistre rien avant la validation', async () => {
    const statut = (v: 'faite' | 'a_venir') =>
      withInstance(t.owner.db, mandat.id, (tx) =>
        tx.update(planActions).set({ statut: v }).where(eq(planActions.id, ids['Sous-action']!)),
      );
    await statut('faite');
    const { body } = await api('GET', 'sem-propre', 'semaine');
    expect(body.taches.map((x) => x.id)).toEqual([ids['À faire']]);
    await statut('a_venir');
    expect(await t.owner.db.select().from(cockpitSemaines)).toEqual([]);
  });

  it('place le travail d’un mandat le jour de présence annoncé par l’agenda', async () => {
    await writeGoogleAppSecret(secretsDir, 'GOCSPX-fictif');
    await writeFile(path.join(secretsDir, 'sem-propre.google.json'), '{"refresh_token":"r"}');
    await withInstance(t.owner.db, propre.id, (tx) =>
      configureConnexion(tx, { kind: 'agenda', fournisseur: 'google-agenda', reglages: {} }),
    );
    evenementsGoogle = [
      {
        id: 'presence',
        summary: 'P - Verrerie Alpha x SIMATIS',
        start: { date: '2027-01-20' },
        end: { date: '2027-01-21' },
      },
      {
        id: 'rdv',
        summary: 'Point fictif',
        start: { dateTime: '2027-01-20T09:00:00Z' },
        end: { dateTime: '2027-01-20T10:00:00Z' },
      },
      {
        id: 'reserve',
        summary: 'B - Marc - Commerce',
        start: { dateTime: '2027-01-20T13:00:00Z' },
        end: { dateTime: '2027-01-20T15:00:00Z' },
      },
      {
        id: 'off',
        summary: 'Marc off',
        start: { date: '2027-01-21' },
        end: { date: '2027-01-22' },
      },
    ];
    const { body } = await api('GET', 'sem-propre', 'semaine');
    // Un congé n'a aucune place ; un créneau réservé n'en retire pas.
    expect(body.jours.map((j) => j.off)).toEqual([false, false, false, true, false]);
    expect(body.jours.find((j) => j.jour === '2027-01-21')?.libreMinutes).toBe(0);
    expect(body.agenda).toBe('ok');
    // Heures par défaut (8 h 30-18 h) moins un rendez-vous d'une heure.
    expect(body.jours.find((j) => j.jour === '2027-01-20')).toMatchObject({
      espace: 'sem-mandat',
      espaceNom: 'Verrerie Alpha',
      libreMinutes: 510,
      rdv: [
        {
          titre: 'Point fictif',
          debut: '2027-01-20T09:00:00.000Z',
          lien: '#/sem-propre/fiche/rdv/rdv',
        },
      ],
    });
    expect(body.taches.every((x) => x.jour === '2027-01-20')).toBe(true);
  });

  it('les mails d’un jour de congé attendent le jour ouvert suivant', async () => {
    await withInstance(t.owner.db, propre.id, (tx) =>
      tx.insert(taches).values({
        instanceId: propre.id,
        titre: 'Relancer un contact fictif',
        canal: 'email',
        type: 'email',
        echeance: new Date('2027-01-21T11:00:00Z'),
      }),
    );
    const { body } = await api('GET', 'sem-propre', 'semaine');
    expect(body.jours.map((j) => j.mails.n)).toEqual([0, 0, 0, 0, 1]);
    await withInstance(t.owner.db, propre.id, (tx) =>
      tx.delete(taches).where(eq(taches.instanceId, propre.id)),
    );
  });

  it('refuse une date qui n’est pas un lundi, et un espace qui n’est pas Mon activité', async () => {
    expect((await api('GET', 'sem-propre', 'semaine?lundi=2027-01-19')).status).toBe(400);
    expect(
      (await api('POST', 'sem-propre', 'semaine/valider', { lundi: '2027-01-19', taches: [] }))
        .status,
    ).toBe(400);
    expect((await api('GET', 'sem-mandat', 'semaine')).status).toBe(404);
  });

  it('refuse un jour hors de la semaine ou un congé, sans rien créer', async () => {
    for (const jour of ['2027-01-25', '2027-01-21']) {
      const refus = await api('POST', 'sem-propre', 'semaine/valider', {
        lundi: LUNDI,
        taches: [{ id: ids['À faire']!, jour }],
      });
      expect(refus.status).toBe(400);
    }
    const creees = await withInstance(t.owner.db, mandat.id, (tx) =>
      tx.select().from(taches).where(eq(taches.instanceId, mandat.id)),
    );
    expect(creees.filter((x) => x.planActionId === ids['À faire'])).toEqual([]);
  });

  it('valide : crée des tâches internes liées aux actions, au jour choisi ; laisse de côté ce qui n’a pas de jour', async () => {
    const { status, body } = await api('POST', 'sem-propre', 'semaine/valider', {
      lundi: LUNDI,
      taches: [
        { id: ids['À faire']!, jour: '2027-01-19' },
        { id: ids['Sous-action']!, jour: null },
      ],
    });
    expect(status).toBe(200);
    expect(body.statut).toBe('validee');
    const faite = body.taches.find((x) => x.titre.includes('À faire'))!;
    expect(faite.jour).toBe('2027-01-19');
    expect(faite.plan).toBeUndefined();
    expect(body.taches.find((x) => x.id === ids['Sous-action'])).toMatchObject({
      jour: null,
      plan: { actionId: ids['Sous-action'] },
    });

    const [ligne] = await withInstance(t.owner.db, mandat.id, (tx) =>
      tx.select().from(taches).where(eq(taches.id, faite.id)),
    );
    expect(ligne).toMatchObject({
      interne: true,
      planActionId: ids['À faire'],
      dureeMinutes: 30,
      faitAt: null,
    });
    expect(ligne?.titre).toContain('À faire');
    // Échue le mardi 19 janvier à midi, heure de Paris.
    expect(ligne?.echeance?.toISOString()).toBe('2027-01-19T11:00:00.000Z');
    const toutes = await withInstance(t.owner.db, mandat.id, (tx) =>
      tx.select().from(taches).where(eq(taches.planActionId, ids['Sous-action']!)),
    );
    expect(toutes).toEqual([]);
  });

  it('une semaine validée ne se valide pas deux fois ; une action laissée de côté peut y revenir', async () => {
    expect((await api('GET', 'sem-propre', 'semaine')).body.statut).toBe('validee');
    expect(
      (await api('POST', 'sem-propre', 'semaine/valider', { lundi: LUNDI, taches: [] })).status,
    ).toBe(400);
    const remise = await app.inject({
      method: 'POST',
      url: '/api/i/sem-propre/cockpit/semaine/changer',
      payload: { lundi: LUNDI, id: ids['Sous-action'], jour: '2027-01-22' },
    });
    const { semaine } = remise.json<{ semaine: SemaineDuCockpit }>();
    expect(semaine.taches.filter((x) => x.titre.includes('Sous-action'))).toMatchObject([
      { jour: '2027-01-22' },
    ]);
  });

  it('une action qui a déjà sa tâche ouverte n’en reçoit pas une seconde à la validation', async () => {
    // Semaine suivante : l'action « Du client » n'est jamais proposée ; on rouvre « Déjà faite ».
    const suivante = '2027-01-25';
    await withInstance(t.owner.db, mandat.id, (tx) =>
      tx
        .update(planActions)
        .set({ statut: 'a_venir' })
        .where(eq(planActions.id, ids['Déjà faite']!)),
    );
    const { body } = await api('GET', 'sem-propre', `semaine?lundi=${suivante}`);
    expect(body.taches.map((x) => x.id)).toContain(ids['Déjà faite']);
    // La tâche apparaît entre la proposition et la validation (par exemple créée à la main).
    await withInstance(t.owner.db, mandat.id, (tx) =>
      tx.insert(taches).values({
        instanceId: mandat.id,
        titre: 'Créée entre-temps',
        canal: 'tache',
        type: 'tache',
        planActionId: ids['Déjà faite']!,
      }),
    );
    const valide = await api('POST', 'sem-propre', 'semaine/valider', {
      lundi: suivante,
      taches: [{ id: ids['Déjà faite']!, jour: '2027-01-26' }],
    });
    expect(valide.status).toBe(200);
    const portees = await withInstance(t.owner.db, mandat.id, (tx) =>
      tx.select().from(taches).where(eq(taches.planActionId, ids['Déjà faite']!)),
    );
    expect(portees).toHaveLength(1);
  });

  it('la durée choisie à la validation devient celle de la tâche créée, et une durée absurde est refusée', async () => {
    const lundi = '2027-02-01';
    // L'action est libérée : la tâche que la validation de la semaine précédente lui avait donnée
    // est supprimée.
    await withInstance(t.owner.db, mandat.id, (tx) =>
      tx.delete(taches).where(eq(taches.planActionId, ids['Sous-action']!)),
    );
    const { body } = await api('GET', 'sem-propre', `semaine?lundi=${lundi}`);
    const proposee = body.taches.find((x) => x.id === ids['Sous-action']);
    expect(proposee?.minutes).toBe(30);
    for (const minutes of [0, 3, 481, 1.5]) {
      const refus = await api('POST', 'sem-propre', 'semaine/valider', {
        lundi,
        taches: [{ id: ids['Sous-action']!, jour: '2027-02-02', minutes }],
      });
      expect(refus.status).toBe(400);
    }
    const { status, body: valide } = await api('POST', 'sem-propre', 'semaine/valider', {
      lundi,
      taches: [{ id: ids['Sous-action']!, jour: '2027-02-02', minutes: 90 }],
    });
    expect(status).toBe(200);
    const placee = valide.taches.find((x) => x.titre.includes('Sous-action'));
    expect(placee).toMatchObject({ jour: '2027-02-02', minutes: 90 });
    const [ligne] = await withInstance(t.owner.db, mandat.id, (tx) =>
      tx.select().from(taches).where(eq(taches.id, placee!.id)),
    );
    expect(ligne?.dureeMinutes).toBe(90);
  });

  it('le vendredi, la minuterie prépare la semaine suivante une seule fois ; pas les autres jours', async () => {
    const deps = { secretsDir, realWrites: false, fetch: googleFetch };
    await t.owner.db.delete(cockpitSemaines);
    const jeudi = new Date('2027-01-14T09:00:00Z');
    expect(await preparerSemaineDuVendredi(db(), deps, jeudi)).toBe(0);
    expect(await preparerSemaineDuVendredi(db(), deps, new Date('2027-01-15T06:00:00Z'))).toBe(0);
    expect(await preparerSemaineDuVendredi(db(), deps, VENDREDI)).toBe(1);
    const [ligne] = await t.owner.db.select().from(cockpitSemaines);
    expect(ligne?.lundi).toBe(LUNDI);
    expect(ligne?.valideeLe).toBeNull();
    expect(await preparerSemaineDuVendredi(db(), deps, VENDREDI)).toBe(0);
  });
});
