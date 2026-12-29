import { agendas } from '../agenda/schema.js';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { fauxAgendaGoogle, oublierReleves } from '../../test/google-agenda.js';
import { buildApp } from '../app.js';
import { configureConnexion } from '../connexions/service.js';
import { taches } from '../crm/schema.js';
import { withInstance } from '../db/context.js';
import { sujets } from '../inbox/schema.js';
import { salesnavActions } from '../salesnav/schema.js';
import { instances, type Instance } from '../instances/schema.js';
import { createInstance } from '../instances/service.js';
import { writeGoogleAppSecret } from '../secrets.js';
import type { ObjectifActivite } from './objectif.js';
import type { Element, Programme } from './programme.js';
import { registerCockpitRoutes } from './routes.js';
import { ecrireJour, lireJour } from './jours.js';
import { cockpitJours } from './schema.js';
import { preparerJourneesDuMatin } from './service.js';

// Mardi 12 janvier 2027, 9 h à Paris (heure d'hiver, UTC+1).
const JOUR = '2027-01-12';
const NEUF_HEURES = new Date('2027-01-12T08:00:00Z');

type Jour = {
  programme: Programme;
  presence: { slug: string | null; inconnus: string[] };
  agenda: 'ok' | 'non_configure' | 'erreur';
  ouJenSuis: {
    rythme: unknown;
    raison?: string;
    objectifMensuel: number;
    taux: { de: string; source?: string }[];
  };
  seancesFaites: string[];
  mandats: { slug: string; nom: string }[];
  mandatChoisi: string | null;
};

const tous = (p: Programme): Element[] => [...p.elements, ...p.debordement, ...p.aPlacer];

describe('Routes du cockpit', () => {
  let t: TestApp;
  let app: FastifyInstance;
  let secretsDir: string;
  let propre: Instance;
  let mandat: Instance;
  let demo: Instance;
  let horloge = NEUF_HEURES;
  // Tout ce que l'OS demande à Google : la méthode et l'adresse.
  const appelsGoogle: { method: string; url: string }[] = [];
  let evenementsGoogle: unknown[] = [];
  // Agenda en panne : Google répond 500 à la lecture des événements.
  let googleEnErreur = false;

  const googleFetch = (url: string, init: RequestInit) => {
    appelsGoogle.push({ method: init.method ?? 'GET', url });
    if (googleEnErreur && !url.includes('oauth2')) {
      return Promise.resolve(
        new Response(JSON.stringify({ error: { message: 'Panne fictive' } }), { status: 500 }),
      );
    }
    return fauxAgendaGoogle(() => evenementsGoogle)(url);
  };

  const get = async (slug: string, url: string) => {
    const r = await app.inject({ method: 'GET', url: `/api/i/${slug}/cockpit/${url}` });
    return { status: r.statusCode, body: r.json<Jour>() };
  };
  const envoyer = async (method: 'POST' | 'PUT', slug: string, url: string, payload: unknown) => {
    const r = await app.inject({
      method,
      url: `/api/i/${slug}/cockpit/${url}`,
      payload: payload as object,
    });
    return { status: r.statusCode, body: r.json<Jour>() };
  };
  const ligneDuJour = async (jour: string) => {
    const [l] = await t.owner.db.select().from(cockpitJours).where(eq(cockpitJours.jour, jour));
    return l;
  };
  const tache = (instance: Instance, titre: string, echeance: Date) =>
    withInstance(t.owner.db, instance.id, (tx) =>
      tx.insert(taches).values({
        instanceId: instance.id,
        source: 'os',
        sourceId: titre,
        titre,
        canal: 'tache',
        type: 'tache',
        echeance,
        dureeMinutes: 60,
      }),
    );

  beforeAll(async () => {
    t = await setupTestApp();
    propre = await createInstance(t.owner.db, {
      slug: 'cockpit-propre',
      nom: 'Activité fictive',
      type: 'propre',
    });
    mandat = await createInstance(t.owner.db, {
      slug: 'cockpit-mandat',
      nom: 'Verrerie Alpha',
      type: 'mandat',
    });
    demo = await createInstance(t.owner.db, {
      slug: 'cockpit-demo',
      nom: 'Démo fictive',
      type: 'prospect',
    });
    await tache(mandat, 'Cartographie fictive', new Date('2027-01-12T10:00:00Z'));
    await tache(demo, 'Tâche de démo fictive', new Date('2027-01-12T10:00:00Z'));
    secretsDir = await mkdtemp(path.join(tmpdir(), 'simatis-cockpit-'));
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

  it('sans agenda connecté : programme construit sans rendez-vous, avertissement « non_configure »', async () => {
    const { status, body } = await get('cockpit-propre', `jour?jour=${JOUR}`);
    expect(status).toBe(200);
    expect(body.agenda).toBe('non_configure');
    expect(body.presence.slug).toBeNull();
    expect(body.programme.jour).toBe(JOUR);
    expect(body.programme.espaceDuJour).toBe('cockpit-propre');
    expect(body.programme.elements.filter((e) => e.genre === 'rdv')).toEqual([]);
    expect(body.mandats).toEqual([
      { slug: 'cockpit-mandat', nom: 'Verrerie Alpha', nomAgenda: null },
    ]);
    expect(body.ouJenSuis.rythme).toBeNull();
    expect(body.ouJenSuis.raison).toEqual(expect.any(String));
    expect(body.seancesFaites).toEqual([]);
  });

  it("une tâche d'un mandat du périmètre apparaît avec son slug, pas celle d'une démo", async () => {
    const { body } = await get('cockpit-propre', `jour?jour=${JOUR}`);
    const titres = tous(body.programme).map((e) => e.titre);
    const cartographie = tous(body.programme).find((e) => e.titre === 'Cartographie fictive');
    expect(cartographie).toMatchObject({ espace: 'cockpit-mandat', genre: 'tache' });
    expect(cartographie?.source.slug).toBe('cockpit-mandat');
    expect(titres).not.toContain('Tâche de démo fictive');
  });

  it('enregistre le programme : genereAt de la ligne = celui du programme', async () => {
    const { body } = await get('cockpit-propre', `jour?jour=${JOUR}`);
    const ligne = await ligneDuJour(JOUR);
    expect(ligne?.programme).toEqual(body.programme);
    expect(ligne?.genereAt?.toISOString()).toBe(body.programme.genereAt);
  });

  it('second GET : même programme, un sujet arrivé entre-temps est dans « À placer »', async () => {
    const premier = (await get('cockpit-propre', `jour?jour=${JOUR}`)).body.programme;
    await withInstance(t.owner.db, propre.id, (tx) =>
      tx.insert(sujets).values({
        instanceId: propre.id,
        source: 'os',
        sourceId: 'sujet-fictif',
        type: 'mail_a_repondre',
        titre: 'Répondre à un contact fictif',
        origine: 'messagerie',
      }),
    );
    horloge = new Date('2027-01-12T08:30:00Z');
    const second = (await get('cockpit-propre', `jour?jour=${JOUR}`)).body.programme;
    expect(second.genereAt).toBe(premier.genereAt);
    expect(second.elements).toEqual(premier.elements);
    expect(second.aPlacer.map((e) => e.titre)).toEqual(['Répondre à un contact fictif']);
    expect(second.aPlacer[0]).toMatchObject({
      genre: 'action',
      debut: null,
      espace: 'cockpit-propre',
    });
  });

  it('séance cochée : seancesFaites suit, le programme et genereAt restent inchangés', async () => {
    const avant = await ligneDuJour(JOUR);
    const fait = await envoyer('POST', 'cockpit-propre', 'jour/seances/mails/fait', {
      jour: JOUR,
      fait: true,
    });
    expect(fait.status).toBe(200);
    expect(fait.body.seancesFaites).toEqual(['mails']);
    const apres = await ligneDuJour(JOUR);
    expect(apres?.seancesFaites).toEqual(['mails']);
    expect(apres?.programme).toEqual(avant?.programme);
    expect(apres?.genereAt?.toISOString()).toBe(avant?.genereAt?.toISOString());
    expect((await get('cockpit-propre', `jour?jour=${JOUR}`)).body.seancesFaites).toEqual([
      'mails',
    ]);

    const defait = await envoyer('POST', 'cockpit-propre', 'jour/seances/mails/fait', {
      jour: JOUR,
      fait: false,
    });
    expect(defait.body.seancesFaites).toEqual([]);
    expect(
      (
        await envoyer('POST', 'cockpit-propre', 'jour/seances/inconnue/fait', {
          jour: JOUR,
          fait: true,
        })
      ).status,
    ).toBe(400);
  });

  it("forcer l'espace du jour : le programme est recalculé et le choix relu", async () => {
    const choix = await envoyer('POST', 'cockpit-propre', 'jour/mandat', {
      jour: JOUR,
      slug: 'cockpit-mandat',
    });
    expect(choix.status).toBe(200);
    expect(choix.body.programme.espaceDuJour).toBe('cockpit-mandat');
    expect((await get('cockpit-propre', `jour?jour=${JOUR}`)).body.programme.espaceDuJour).toBe(
      'cockpit-mandat',
    );
    const retour = await envoyer('POST', 'cockpit-propre', 'jour/mandat', {
      jour: JOUR,
      slug: 'mon-activite',
    });
    expect(retour.body.programme.espaceDuJour).toBe('cockpit-propre');
    expect(
      (await envoyer('POST', 'cockpit-propre', 'jour/mandat', { jour: JOUR, slug: 'cockpit-demo' }))
        .status,
    ).toBe(400);
  });

  it('réorganiser : rien ne commence avant maintenant, sauf les rendez-vous fixes', async () => {
    horloge = new Date('2027-01-12T13:07:00Z');
    const { status, body } = await envoyer('POST', 'cockpit-propre', 'jour/reorganiser', {
      jour: JOUR,
    });
    expect(status).toBe(200);
    expect(body.programme.genereAt).toBe(horloge.toISOString());
    const places = body.programme.elements.filter((e) => e.genre !== 'rdv' && e.debut !== null);
    expect(places.length).toBeGreaterThan(0);
    for (const e of places)
      expect(Date.parse(e.debut ?? '')).toBeGreaterThanOrEqual(horloge.getTime());
    expect((await ligneDuJour(JOUR))?.genereAt?.toISOString()).toBe(horloge.toISOString());
    horloge = NEUF_HEURES;
  });

  const objectif: ObjectifActivite = {
    mensuel: 6000,
    dateCible: '2027-07-01',
    dureeMoyenneMois: 12,
    panierDefaut: 2000,
    taux: [
      { de: 'contact', valeur: 0.1, origine: 'saisi' },
      { de: 'reponse', valeur: 0.5, origine: 'saisi' },
      { de: 'rdv', valeur: 0.5, origine: 'estime', source: 'Ordre de grandeur fictif' },
      { de: 'proposition', valeur: 0.5, origine: 'saisi' },
    ],
    etapes: { rdv: 'qualification', proposition: 'proposition' },
    tempsUnitaire: { mail: 6, demande: 3, publication: 10 },
    heures: { debut: '08:30', fin: '18:00' },
    exceptionnels: [{ mois: '2027-01', montant: 1500, libelle: 'Formation fictive' }],
  };

  it("objectif : un taux de 1,5 est refusé, un objectif valide est relu à l'identique", async () => {
    const mauvais = {
      ...objectif,
      taux: [{ de: 'contact', valeur: 1.5, origine: 'saisi' }],
    };
    expect((await envoyer('PUT', 'cockpit-propre', 'objectif', mauvais)).status).toBe(400);
    expect(
      (await envoyer('PUT', 'cockpit-propre', 'objectif', { ...objectif, mensuel: 10.5 })).status,
    ).toBe(400);
    expect(
      (
        await envoyer('PUT', 'cockpit-propre', 'objectif', {
          ...objectif,
          heures: { debut: '8h30', fin: '18:00' },
        })
      ).status,
    ).toBe(400);
    expect(
      (await envoyer('PUT', 'cockpit-propre', 'objectif', { ...objectif, dateCible: '01/07/2027' }))
        .status,
    ).toBe(400);
    const ok = await envoyer('PUT', 'cockpit-propre', 'objectif', objectif);
    expect(ok.status).toBe(200);
    expect(ok.body).toEqual(objectif);
    expect((await get('cockpit-propre', 'objectif')).body).toEqual(objectif);
  });

  it('rythme en retard (aucun contact cette semaine) : séances en durée pleine même chez un mandat', async () => {
    await envoyer('POST', 'cockpit-propre', 'jour/mandat', { jour: JOUR, slug: 'cockpit-mandat' });
    const { body } = await get('cockpit-propre', `jour?jour=${JOUR}`);
    expect(body.ouJenSuis.rythme).not.toBeNull();
    expect(body.ouJenSuis.objectifMensuel).toBe(6000);
    const mails = tous(body.programme).find((e) => e.id === 'seance:cockpit-propre:mails');
    expect(mails).toMatchObject({ ecran: '#/cockpit-propre/prospection' });
    // Pleine : objectif × 6 min, sans la réduction de moitié d'un jour chez un mandat.
    expect(mails?.minutes).toBe((mails?.objectif ?? 0) * 6);
    await envoyer('POST', 'cockpit-propre', 'jour/mandat', { jour: JOUR, slug: null });
  });

  it('fenêtre glissante : des contacts de la semaine calendaire précédente comptent sur 7 jours', async () => {
    // Vendredi 8 janvier : semaine calendaire précédente, mais dans les 7 jours avant mardi 9 h.
    // 6 demandes ≥ 50 % des ~11 contacts nécessaires par semaine : le jour n'est pas en retard.
    await withInstance(t.owner.db, propre.id, (tx) =>
      tx.insert(salesnavActions).values(
        Array.from({ length: 6 }, () => ({
          instanceId: propre.id,
          type: 'demande_envoyee' as const,
          createdAt: new Date('2027-01-08T10:00:00Z'),
        })),
      ),
    );
    // Hors fenêtre (plus de 7 jours avant) : ne compte pas.
    await withInstance(t.owner.db, propre.id, (tx) =>
      tx.insert(salesnavActions).values({
        instanceId: propre.id,
        type: 'demande_envoyee',
        createdAt: new Date('2027-01-04T10:00:00Z'),
      }),
    );
    // Temps unitaire large : la réduction de moitié se lit au-dessus du plancher de 15 min.
    await envoyer('PUT', 'cockpit-propre', 'objectif', {
      ...objectif,
      tempsUnitaire: { ...objectif.tempsUnitaire, demande: 20 },
    });
    await envoyer('POST', 'cockpit-propre', 'jour/mandat', { jour: JOUR, slug: 'cockpit-mandat' });
    const { body } = await get('cockpit-propre', `jour?jour=${JOUR}`);
    const reel = (body.ouJenSuis as unknown as { reel: { demandes: number } }).reel;
    expect(reel.demandes).toBe(6);
    const salesnav = tous(body.programme).find((e) => e.id === 'seance:cockpit-propre:salesnav');
    expect(salesnav?.objectif).toBeGreaterThan(0);
    // Pas en retard : jour chez un mandat → durée réduite de moitié.
    expect(salesnav?.minutes).toBe(Math.ceil(((salesnav?.objectif ?? 0) * 20) / 2));
    await envoyer('POST', 'cockpit-propre', 'jour/mandat', { jour: JOUR, slug: null });
    await envoyer('PUT', 'cockpit-propre', 'objectif', objectif);
  });

  it("noms d'agenda : écrits dans la config des mandats du périmètre, refusés hors périmètre", async () => {
    const ok = await envoyer('PUT', 'cockpit-propre', 'noms-agenda', {
      noms: [{ slug: 'cockpit-mandat', nom: '  Verrerie A  ' }],
    });
    expect(ok.status).toBe(200);
    const [m] = await t.owner.db.select().from(instances).where(eq(instances.id, mandat.id));
    expect(m?.config.agenda).toEqual({ nom: 'Verrerie A' });
    const refus = await envoyer('PUT', 'cockpit-propre', 'noms-agenda', {
      noms: [{ slug: 'cockpit-demo', nom: 'Démo' }],
    });
    expect(refus.status).toBe(400);
    const [d] = await t.owner.db.select().from(instances).where(eq(instances.id, demo.id));
    expect(d?.config.agenda).toBeUndefined();
  });

  it("une instance qui n'est pas « propre » reçoit 404 sur toutes les routes", async () => {
    for (const slug of ['cockpit-mandat', 'cockpit-demo', 'inconnue']) {
      expect((await get(slug, `jour?jour=${JOUR}`)).status).toBe(404);
      expect((await get(slug, 'objectif')).status).toBe(404);
      expect((await envoyer('POST', slug, 'jour/mandat', { jour: JOUR, slug: null })).status).toBe(
        404,
      );
      expect((await envoyer('POST', slug, 'jour/reorganiser', { jour: JOUR })).status).toBe(404);
      expect(
        (await envoyer('POST', slug, 'jour/seances/mails/fait', { jour: JOUR, fait: true })).status,
      ).toBe(404);
      expect((await envoyer('PUT', slug, 'objectif', objectif)).status).toBe(404);
      expect((await envoyer('PUT', slug, 'noms-agenda', { noms: [] })).status).toBe(404);
    }
  });

  it('agenda Google : présence et rendez-vous lus, aucune requête d’écriture vers Google', async () => {
    await writeGoogleAppSecret(secretsDir, 'GOCSPX-fictif');
    await writeFile(path.join(secretsDir, 'cockpit-propre.google.json'), '{"refresh_token":"r"}');
    await withInstance(t.owner.db, propre.id, (tx) =>
      configureConnexion(tx, { kind: 'agenda', fournisseur: 'google-agenda', reglages: {} }),
    );
    evenementsGoogle = [
      {
        id: 'presence',
        summary: 'P - Verrerie A x SIMATIS',
        start: { date: '2027-01-13' },
        end: { date: '2027-01-14' },
      },
      {
        id: 'rdv-fictif',
        summary: 'Point fictif',
        start: { dateTime: '2027-01-13T10:00:00Z' },
        end: { dateTime: '2027-01-13T11:00:00Z' },
      },
    ];
    const { body } = await get('cockpit-propre', 'jour?jour=2027-01-13');
    expect(body.agenda).toBe('ok');
    expect(body.presence.slug).toBe('cockpit-mandat');
    expect(body.programme.espaceDuJour).toBe('cockpit-mandat');
    expect(body.programme.elements.filter((e) => e.genre === 'rdv').map((e) => e.titre)).toEqual([
      'Point fictif',
    ]);
    // Seul l'échange du jeton d'accès est un POST ; toute requête vers l'agenda est une lecture.
    const agenda = appelsGoogle.filter((a) => !a.url.startsWith('https://oauth2.googleapis.com/'));
    expect(agenda.length).toBeGreaterThan(0);
    expect(agenda.every((a) => a.method === 'GET')).toBe(true);
  });

  it('invitation « P - » au nom inconnu : signalée, le jour reste Mon activité', async () => {
    await oublierReleves(t.owner.db);
    evenementsGoogle = [
      {
        id: 'presence-inconnue',
        summary: 'P - Société Inconnue Fictive x SIMATIS',
        start: { date: '2027-01-15' },
        end: { date: '2027-01-16' },
      },
    ];
    const { body } = await get('cockpit-propre', 'jour?jour=2027-01-15');
    expect(body.agenda).toBe('ok');
    expect(body.presence.slug).toBeNull();
    expect(body.presence.inconnus).toEqual(['Société Inconnue Fictive']);
    expect(body.programme.espaceDuJour).toBe('cockpit-propre');
  });

  it('agenda en erreur : programme montré avec l’avertissement, jamais enregistré ; retenté ensuite', async () => {
    const jour = '2027-01-14';
    // Le jour même : un jour à venir ne s'enregistre jamais à la lecture.
    horloge = new Date('2027-01-14T07:00:00Z');
    evenementsGoogle = [
      {
        id: 'rdv-retrouve',
        summary: 'Rendez-vous fictif retrouvé',
        start: { dateTime: '2027-01-14T13:00:00Z' },
        end: { dateTime: '2027-01-14T14:00:00Z' },
      },
    ];
    // Jamais relevé : rien à montrer en attendant.
    await t.owner.db.delete(agendas);
    await oublierReleves(t.owner.db);
    googleEnErreur = true;
    const panne = await get('cockpit-propre', `jour?jour=${jour}`);
    expect(panne.status).toBe(200);
    expect(panne.body.agenda).toBe('erreur');
    expect(panne.body.programme.elements.filter((e) => e.genre === 'rdv')).toEqual([]);
    expect((await lireJour(t.app.db, propre, jour))?.programme ?? null).toBeNull();
    // Réorganiser pendant la panne : montré, rien d'enregistré non plus.
    const reorg = await envoyer('POST', 'cockpit-propre', 'jour/reorganiser', { jour });
    expect(reorg.body.agenda).toBe('erreur');
    expect((await lireJour(t.app.db, propre, jour))?.programme ?? null).toBeNull();

    googleEnErreur = false;
    horloge = new Date('2027-01-14T07:02:00Z');
    const retour = await get('cockpit-propre', `jour?jour=${jour}`);
    expect(retour.body.agenda).toBe('ok');
    expect(
      retour.body.programme.elements.filter((e) => e.genre === 'rdv').map((e) => e.titre),
    ).toEqual(['Rendez-vous fictif retrouvé']);
    expect((await lireJour(t.app.db, propre, jour))?.programme).toEqual(retour.body.programme);

    // En panne plus tard dans la journée : la copie de l'OS garde les rendez-vous.
    googleEnErreur = true;
    horloge = new Date('2027-01-14T10:00:00Z');
    const copie = await envoyer('POST', 'cockpit-propre', 'jour/reorganiser', { jour });
    expect(copie.body.agenda).toBe('ok');
    expect(
      copie.body.programme.elements.filter((e) => e.genre === 'rdv').map((e) => e.titre),
    ).toEqual(['Rendez-vous fictif retrouvé']);
    googleEnErreur = false;
  });

  it('préparation du matin, agenda en erreur : rien d’enregistré, le passage suivant réessaie', async () => {
    const deps = { secretsDir, realWrites: false, fetch: googleFetch };
    const mardi = new Date('2027-01-19T06:50:00Z'); // 7 h 50 à Paris
    googleEnErreur = true;
    expect(await preparerJourneesDuMatin(t.app.db, deps, mardi)).toBe(0);
    expect((await lireJour(t.app.db, propre, '2027-01-19'))?.programme ?? null).toBeNull();
    googleEnErreur = false;
    const ensuite = new Date('2027-01-19T06:51:00Z');
    expect(await preparerJourneesDuMatin(t.app.db, deps, ensuite)).toBe(1);
    expect((await lireJour(t.app.db, propre, '2027-01-19'))?.genereAt?.toISOString()).toBe(
      ensuite.toISOString(),
    );
  });

  it('préparation du matin : rien le samedi, une fois le lundi après 7 h 45', async () => {
    const deps = { secretsDir, realWrites: false, fetch: googleFetch };
    const samedi = new Date('2027-01-16T08:00:00Z');
    expect(await preparerJourneesDuMatin(t.app.db, deps, samedi)).toBe(0);
    const lundiTot = new Date('2027-01-18T06:30:00Z'); // 7 h 30 à Paris
    expect(await preparerJourneesDuMatin(t.app.db, deps, lundiTot)).toBe(0);
    const lundi = new Date('2027-01-18T06:50:00Z'); // 7 h 50 à Paris
    expect(await preparerJourneesDuMatin(t.app.db, deps, lundi)).toBe(1);
    const ligne = await ligneDuJour('2027-01-18');
    expect(ligne?.programme?.genereAt).toBe(lundi.toISOString());
    expect(ligne?.genereAt?.toISOString()).toBe(lundi.toISOString());
    expect(await preparerJourneesDuMatin(t.app.db, deps, new Date('2027-01-18T07:00:00Z'))).toBe(0);
    expect(appelsGoogle.every((a) => a.method === 'GET' || a.url.includes('oauth2'))).toBe(true);
  });

  it('préparation du matin : une instance en échec est signalée sans arrêter les autres', async () => {
    // Heures illisibles : le placement de cette instance lève une erreur.
    await createInstance(t.owner.db, {
      slug: 'cockpit-casse',
      nom: 'Activité cassée fictive',
      type: 'propre',
      config: { objectif: { heures: { debut: 'xx', fin: 'yy' } } },
    });
    const signales: string[] = [];
    const deps = { secretsDir, realWrites: false, fetch: googleFetch };
    const mercredi = new Date('2027-01-20T07:00:00Z');
    expect(
      await preparerJourneesDuMatin(t.app.db, deps, mercredi, (_e, slug) => signales.push(slug)),
    ).toBe(1);
    expect(signales).toEqual(['cockpit-casse']);
    expect((await lireJour(t.app.db, propre, '2027-01-20'))?.programme).not.toBeNull();
  });

  it("les routes sont enregistrées dans l'application", async () => {
    const complete = buildApp({ pool: t.app.pool, db: t.app.db, version: 'test', secretsDir });
    try {
      const objectifLu = await complete.inject({
        method: 'GET',
        url: '/api/i/cockpit-propre/cockpit/objectif',
      });
      expect(objectifLu.statusCode).toBe(200);
      const refus = await complete.inject({
        method: 'GET',
        url: '/api/i/cockpit-mandat/cockpit/objectif',
      });
      expect(refus.statusCode).toBe(404);
    } finally {
      await complete.close();
    }
  });

  it('tâche faite et sujet traité : retirés du programme enregistré à la lecture, le reste demeure', async () => {
    const jeudi = '2027-01-14';
    horloge = new Date('2027-01-14T07:00:00Z');
    const [faite, ouverte] = await withInstance(t.owner.db, propre.id, (tx) =>
      tx
        .insert(taches)
        .values(
          ['Tâche faite fictive', 'Tâche ouverte fictive'].map((titre) => ({
            instanceId: propre.id,
            source: 'os' as const,
            sourceId: titre,
            titre,
            canal: 'tache' as const,
            type: 'tache' as const,
            echeance: new Date('2027-01-14T10:00:00Z'),
            dureeMinutes: 60,
          })),
        )
        .returning({ id: taches.id }),
    );
    const [sujet] = await withInstance(t.owner.db, propre.id, (tx) =>
      tx
        .insert(sujets)
        .values({
          instanceId: propre.id,
          source: 'os',
          sourceId: 'sujet-traite-fictif',
          type: 'mail_a_repondre',
          titre: 'Sujet traité fictif',
          origine: 'messagerie',
        })
        .returning({ id: sujets.id }),
    );
    const base = {
      espace: 'cockpit-propre',
      minutes: 30,
      retard: false,
    };
    const debut = '2027-01-14T08:00:00.000Z';
    const elementTache = (id: string, titre: string): Element => ({
      ...base,
      id: `tache:${id}`,
      genre: 'tache',
      titre,
      debut: '2027-01-14T10:00:00.000Z',
      source: { type: 'tache', id, slug: 'cockpit-propre' },
    });
    const programme: Programme = {
      jour: jeudi,
      espaceDuJour: 'cockpit-propre',
      elements: [
        {
          ...base,
          id: 'evenement:rdv-fictif',
          genre: 'rdv',
          titre: 'Rendez-vous fictif',
          debut: '2027-01-14T09:00:00.000Z',
          source: { type: 'evenement', id: 'rdv-fictif', slug: 'cockpit-propre' },
        },
        {
          ...base,
          id: 'bloc:1',
          genre: 'bloc',
          titre: "Bloc d'actions",
          minutes: 20,
          debut,
          source: { type: 'seance', id: 'bloc-1', slug: 'cockpit-propre' },
        },
        {
          ...base,
          id: `sujet:${sujet!.id}`,
          genre: 'action',
          titre: 'Sujet traité fictif',
          minutes: 5,
          debut,
          source: { type: 'sujet', id: sujet!.id, slug: 'cockpit-propre' },
        },
        elementTache(faite!.id, 'Tâche faite fictive'),
        elementTache(ouverte!.id, 'Tâche ouverte fictive'),
        {
          ...base,
          id: 'seance:cockpit-propre:mails',
          genre: 'seance',
          titre: 'Mails de prospection',
          debut: '2027-01-14T13:00:00.000Z',
          source: { type: 'seance', id: 'mails', slug: 'cockpit-propre' },
          objectif: 4,
          ecran: '#/cockpit-propre/prospection',
        },
      ],
      aPlacer: [{ ...elementTache(faite!.id, 'Tâche faite fictive'), debut: null }],
      debordement: [{ ...elementTache(faite!.id, 'Tâche faite fictive'), debut: null }],
      genereAt: '2027-01-14T06:45:00.000Z',
    };
    await ecrireJour(t.app.db, propre, jeudi, { programme });
    await withInstance(t.owner.db, propre.id, async (tx) => {
      await tx.update(taches).set({ faitAt: horloge }).where(eq(taches.id, faite!.id));
      await tx.update(sujets).set({ statut: 'traite' }).where(eq(sujets.id, sujet!.id));
    });

    const { body } = await get('cockpit-propre', `jour?jour=${jeudi}`);
    expect(body.programme.elements.map((e) => e.id)).toEqual([
      'evenement:rdv-fictif',
      'bloc:1',
      `tache:${ouverte!.id}`,
      'seance:cockpit-propre:mails',
    ]);
    const ids = tous(body.programme).map((e) => e.id);
    expect(ids).not.toContain(`tache:${faite!.id}`);
    expect(ids).not.toContain(`sujet:${sujet!.id}`);
    // Filtré à la lecture seulement : l'enregistrement n'est pas réécrit.
    expect((await lireJour(t.app.db, propre, jeudi))?.programme).toEqual(programme);
  });

  it('choix du mandat du jour : renvoyé dans la réponse, annulable pour revenir à l’agenda', async () => {
    const vendredi = '2027-01-15';
    expect((await get('cockpit-propre', `jour?jour=${vendredi}`)).body.mandatChoisi).toBeNull();
    const force = await envoyer('POST', 'cockpit-propre', 'jour/mandat', {
      jour: vendredi,
      slug: 'cockpit-mandat',
    });
    expect(force.body.mandatChoisi).toBe('cockpit-mandat');
    expect((await get('cockpit-propre', `jour?jour=${vendredi}`)).body.mandatChoisi).toBe(
      'cockpit-mandat',
    );
    const annule = await envoyer('POST', 'cockpit-propre', 'jour/mandat', {
      jour: vendredi,
      slug: null,
    });
    expect(annule.status).toBe(200);
    expect(annule.body.mandatChoisi).toBeNull();
  });

  it('un taux estimé enregistré avec sa source est renvoyé avec elle', async () => {
    const { body } = await get('cockpit-propre', 'jour?jour=2027-01-18');
    const taux = body.ouJenSuis.taux;
    expect(taux.find((x) => x.de === 'rdv')?.source).toBe('Ordre de grandeur fictif');
    expect(taux.find((x) => x.de === 'contact')?.source).toBeUndefined();
  });

  it('objectif : une source de 1000 caractères est acceptée et relue', async () => {
    const longue = 'x'.repeat(1000);
    const avec = {
      ...objectif,
      taux: objectif.taux.map((x) => (x.de === 'rdv' ? { ...x, source: longue } : x)),
    };
    const ok = await envoyer('PUT', 'cockpit-propre', 'objectif', avec);
    expect(ok.status).toBe(200);
    const lu = (await get('cockpit-propre', 'objectif')).body as unknown as ObjectifActivite;
    expect(lu.taux.find((x) => x.de === 'rdv')?.source).toBe(longue);
    const trop = {
      ...objectif,
      taux: objectif.taux.map((x) => (x.de === 'rdv' ? { ...x, source: `${longue}x` } : x)),
    };
    expect((await envoyer('PUT', 'cockpit-propre', 'objectif', trop)).status).toBe(400);
  });

  it('date impossible (mois 13, jour 32) : 400, pas 500', async () => {
    expect((await get('cockpit-propre', 'jour?jour=2026-13-01')).status).toBe(400);
    expect((await get('cockpit-propre', 'jour?jour=2026-01-32')).status).toBe(400);
    expect((await get('cockpit-propre', 'jour?jour=2026-00-10')).status).toBe(400);
    for (const jour of ['2026-13-01', '2026-01-32']) {
      expect((await envoyer('POST', 'cockpit-propre', 'jour/reorganiser', { jour })).status).toBe(
        400,
      );
    }
  });

  it('un jour à venir est montré mais jamais enregistré à la lecture', async () => {
    horloge = new Date('2027-01-19T08:00:00Z');
    const demain = '2027-01-20';
    const avant = await lireJour(t.app.db, propre, demain);
    const r = await get('cockpit-propre', `jour?jour=${demain}`);
    expect(r.status).toBe(200);
    expect(r.body.programme.jour).toBe(demain);
    expect((await lireJour(t.app.db, propre, demain))?.programme ?? null).toEqual(
      avant?.programme ?? null,
    );
    const lundi = '2027-01-25';
    await get('cockpit-propre', `jour?jour=${lundi}`);
    expect((await lireJour(t.app.db, propre, lundi))?.programme ?? null).toBeNull();
  });
});
