import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { contacts, taches } from '../crm/schema.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { createInstance } from '../instances/service.js';
import { registerCockpitRoutes } from './routes.js';
import { cockpitSemaines } from './schema.js';
import type { SemaineDuCockpit } from './semaine-service.js';

// Lundi 18 janvier 2027, 9 h à Paris : la journée de travail finit à 18 h, il en reste neuf heures.
const LUNDI_MATIN = new Date('2027-01-18T08:00:00Z');
const LUNDI = '2027-01-18';
const [MARDI, MERCREDI, JEUDI, VENDREDI] = ['2027-01-19', '2027-01-20', '2027-01-21', '2027-01-22'];

type Reponse = SemaineDuCockpit & {
  error?: string;
  semaine: SemaineDuCockpit;
  avant: { slug: string; id: string; echeance: string | null; choisie: boolean }[];
};

describe('Semaine du cockpit : les tâches ordinaires, lues en direct', () => {
  let t: TestApp;
  let app: FastifyInstance;
  let secretsDir: string;
  let propre: Instance;
  let mandat: Instance;
  let horloge = LUNDI_MATIN;

  const api = async (method: 'GET' | 'POST', url: string, payload?: unknown) => {
    const r = await app.inject({
      method,
      url: `/api/i/st-propre/cockpit/${url}`,
      ...(payload === undefined ? {} : { payload: payload as object }),
    });
    return { status: r.statusCode, body: r.json<Reponse>() };
  };
  const lire = async (lundi = LUNDI) => (await api('GET', `semaine?lundi=${lundi}`)).body;
  const creer = async (
    instance: Instance,
    titre: string,
    jour: string,
    extra: Partial<typeof taches.$inferInsert> = {},
  ) => {
    const [ligne] = await withInstance(t.owner.db, instance.id, (tx) =>
      tx
        .insert(taches)
        .values({
          instanceId: instance.id,
          titre,
          canal: extra.type === 'email' ? 'email' : 'tache',
          type: 'tache',
          echeance: new Date(`${jour}T09:00:00Z`),
          ...extra,
        })
        .returning({ id: taches.id }),
    );
    return ligne!.id;
  };
  const enBase = async (instance: Instance, id: string) => {
    const [ligne] = await withInstance(t.owner.db, instance.id, (tx) =>
      tx.select().from(taches).where(eq(taches.id, id)),
    );
    return ligne!;
  };
  const jourDe = (s: SemaineDuCockpit, titre: string) =>
    s.taches.find((x) => x.titre === titre)?.jour;
  const jour = (s: SemaineDuCockpit, j: string) => s.jours.find((x) => x.jour === j)!;

  beforeAll(async () => {
    t = await setupTestApp();
    propre = await createInstance(t.owner.db, {
      slug: 'st-propre',
      nom: 'Activité fictive',
      type: 'propre',
    });
    mandat = await createInstance(t.owner.db, {
      slug: 'st-mandat',
      nom: 'Verrerie Alpha',
      type: 'mandat',
    });
    secretsDir = await mkdtemp(path.join(tmpdir(), 'simatis-semaine-'));
    app = Fastify();
    registerCockpitRoutes(app, {
      db: t.app.db,
      connexionDeps: { secretsDir, realWrites: false },
      maintenant: () => horloge,
    });
    await app.ready();
  });
  beforeEach(async () => {
    horloge = LUNDI_MATIN;
    await t.owner.db.delete(taches);
    await t.owner.db.delete(cockpitSemaines);
  });
  afterAll(async () => {
    await app.close();
    await t.drop();
    await rm(secretsDir, { recursive: true, force: true });
  });

  it('montre les tâches de tous les espaces à leur date ; une tâche cochée disparaît', async () => {
    const note = await creer(propre, 'Écrire la note', MARDI);
    await creer(mandat, 'Préparer l’atelier', MERCREDI, { dureeMinutes: 60 });
    await creer(propre, 'Tâche du dimanche', '2027-01-24');
    await creer(propre, 'Semaine d’après', '2027-01-25');
    await creer(propre, 'Réunion déjà dans l’agenda', MARDI, { type: 'reunion' });
    const lue = await lire();
    expect(lue.taches.map((x) => [x.titre, x.jour])).toEqual([
      ['Écrire la note', MARDI],
      ['Préparer l’atelier', MERCREDI],
      ['Tâche du dimanche', VENDREDI],
    ]);
    expect(lue.taches[1]).toMatchObject({
      espace: 'st-mandat',
      nom: 'Verrerie Alpha',
      minutes: 60,
      retard: false,
    });
    await withInstance(t.owner.db, propre.id, (tx) =>
      tx.update(taches).set({ faitAt: LUNDI_MATIN }).where(eq(taches.id, note)),
    );
    expect(jourDe(await lire(), 'Écrire la note')).toBeUndefined();
  });

  it('une tâche en retard va au premier jour possible, et seulement dans cette semaine-là', async () => {
    await creer(propre, 'Rappeler le notaire', '2027-01-08');
    expect((await lire()).taches).toMatchObject([
      { titre: 'Rappeler le notaire', jour: LUNDI, prevue: '2027-01-08', retard: true },
    ]);
    expect((await lire('2027-01-25')).taches).toEqual([]);
    // Le mercredi, lundi et mardi sont passés : ils ne reçoivent plus rien.
    horloge = new Date('2027-01-20T08:00:00Z');
    const mercredi = await lire();
    expect(jourDe(mercredi, 'Rappeler le notaire')).toBe(MERCREDI);
    expect(mercredi.jours.map((j) => j.passe)).toEqual([true, true, false, false, false]);
    expect(jour(mercredi, LUNDI).libreMinutes).toBe(0);
  });

  it('un jour trop plein fait glisser ses tâches, et l’écran sait d’où elles viennent', async () => {
    await creer(propre, 'Grosse tâche', MARDI, { dureeMinutes: 480 });
    await creer(propre, 'Deuxième tâche', MARDI, {
      dureeMinutes: 120,
      echeance: new Date(`${MARDI}T10:00:00Z`),
    });
    const lue = await lire();
    expect(jourDe(lue, 'Grosse tâche')).toBe(MARDI);
    expect(lue.taches.find((x) => x.titre === 'Deuxième tâche')).toMatchObject({
      jour: MERCREDI,
      prevue: MARDI,
    });
    // Aujourd'hui, le temps libre part de maintenant.
    expect(jour(lue, LUNDI).libreMinutes).toBe(540);
    expect(jour(lue, MARDI).libreMinutes).toBe(570);
  });

  it('les mails d’un jour tiennent sur une ligne, une fois par personne ; une heure fixée garde la sienne', async () => {
    const [lea] = await withInstance(t.owner.db, propre.id, (tx) =>
      tx
        .insert(contacts)
        .values({ instanceId: propre.id, nom: 'Léa Fontaine', email: 'lea@exemple.test' })
        .returning({ id: contacts.id }),
    );
    await creer(propre, 'Relancer Léa', MARDI, { type: 'email', contactId: lea!.id });
    await creer(propre, 'Écrire à Léa', MARDI, { type: 'email', contactId: lea!.id });
    await creer(propre, 'Répondre au syndic', MARDI, { type: 'email' });
    await creer(propre, 'Mail à heure fixe', JEUDI, { type: 'email', avecHeure: true });
    const lue = await lire();
    expect(jour(lue, MARDI).mails.n).toBe(2);
    expect(jour(lue, MARDI).mails.minutes).toBeGreaterThan(0);
    expect(lue.taches).toMatchObject([
      { titre: 'Mail à heure fixe', jour: JEUDI, heure: '2027-01-21T09:00:00.000Z' },
    ]);
  });

  it('valider écrit les dates changées, met de côté, et laisse le reste intact', async () => {
    const bouge = await creer(mandat, 'À déplacer', MARDI);
    const reste = await creer(propre, 'À sa place', MERCREDI);
    const cote = await creer(propre, 'Pas cette semaine', JEUDI);
    const longue = await creer(propre, 'À allonger', JEUDI);
    // Vue par personne : cochée ailleurs entre-temps, elle n'empêche pas de valider.
    const disparue = '00000000-0000-4000-8000-000000000000';
    const { status, body } = await api('POST', 'semaine/valider', {
      lundi: LUNDI,
      taches: [
        { id: bouge, jour: VENDREDI },
        { id: reste, jour: MERCREDI },
        { id: cote, jour: null },
        { id: longue, jour: JEUDI, minutes: 90 },
        { id: disparue, jour: MARDI },
      ],
    });
    expect(status).toBe(200);
    expect(body.statut).toBe('validee');
    expect(body.taches.map((x) => [x.titre, x.jour, x.minutes])).toEqual([
      ['À sa place', MERCREDI, 30],
      ['À allonger', JEUDI, 90],
      ['À déplacer', VENDREDI, 30],
      ['Pas cette semaine', null, 30],
    ]);
    expect(await enBase(mandat, bouge)).toMatchObject({
      echeance: new Date('2027-01-22T11:00:00Z'),
      echeanceChoisie: true,
      faitAt: null,
    });
    expect(await enBase(propre, reste)).toMatchObject({
      echeance: new Date(`${MERCREDI}T09:00:00Z`),
      echeanceChoisie: false,
    });
    expect(await enBase(propre, cote)).toMatchObject({ echeance: null, faitAt: null });
    expect((await api('POST', 'semaine/valider', { lundi: LUNDI, taches: [] })).status).toBe(400);
  });

  it('refuse un jour passé ou hors de la semaine, sans rien écrire', async () => {
    horloge = new Date('2027-01-20T08:00:00Z');
    const a = await creer(propre, 'Première', JEUDI);
    const b = await creer(propre, 'Seconde', JEUDI);
    for (const mauvais of [MARDI, '2027-01-25']) {
      const r = await api('POST', 'semaine/valider', {
        lundi: LUNDI,
        taches: [
          { id: a, jour: VENDREDI },
          { id: b, jour: mauvais },
        ],
      });
      expect(r.status).toBe(400);
      expect(r.body.error).toContain('« Seconde »');
    }
    expect((await enBase(propre, a)).echeance).toEqual(new Date(`${JEUDI}T09:00:00Z`));
    expect(await t.owner.db.select().from(cockpitSemaines)).toEqual([]);
  });

  it('une fois validée, déplacer s’écrit tout de suite, garde l’heure et s’annule', async () => {
    const a = await creer(propre, 'À déplacer', MARDI);
    const fixe = await creer(propre, 'À quatorze heures', MARDI, {
      echeance: new Date(`${MARDI}T13:00:00Z`),
      avecHeure: true,
    });
    const deplacer = (id: string, vers: string | null) =>
      api('POST', 'semaine/changer', { lundi: LUNDI, id, jour: vers });
    expect((await deplacer(a, JEUDI)).status).toBe(400);
    await api('POST', 'semaine/valider', { lundi: LUNDI, taches: [] });

    const { status, body } = await deplacer(a, JEUDI);
    expect(status).toBe(200);
    expect(jourDe(body.semaine, 'À déplacer')).toBe(JEUDI);
    expect(body.avant).toEqual([
      { slug: 'st-propre', id: a, echeance: `${MARDI}T09:00:00.000Z`, choisie: false },
    ]);
    const annulee = await api('POST', 'semaine/annuler', { lundi: LUNDI, taches: body.avant });
    expect(jourDe(annulee.body, 'À déplacer')).toBe(MARDI);
    expect(await enBase(propre, a)).toMatchObject({
      echeance: new Date(`${MARDI}T09:00:00Z`),
      echeanceChoisie: false,
    });

    await deplacer(fixe, VENDREDI);
    expect((await enBase(propre, fixe)).echeance).toEqual(new Date(`${VENDREDI}T13:00:00Z`));
    expect((await deplacer(a, '2027-01-25')).status).toBe(400);
    expect((await deplacer('00000000-0000-4000-8000-000000000000', JEUDI)).status).toBe(400);
  });

  it('une tâche mise de côté reste sous la main : elle se remet, et l’annulation la remet de côté', async () => {
    const a = await creer(propre, 'À reprendre', MARDI);
    await api('POST', 'semaine/valider', { lundi: LUNDI, taches: [] });
    const cote = await api('POST', 'semaine/changer', { lundi: LUNDI, id: a, jour: null });
    expect(jourDe(cote.body.semaine, 'À reprendre')).toBeNull();
    const remise = await api('POST', 'semaine/changer', { lundi: LUNDI, id: a, jour: VENDREDI });
    expect(jourDe(remise.body.semaine, 'À reprendre')).toBe(VENDREDI);
    const retour = await api('POST', 'semaine/annuler', {
      lundi: LUNDI,
      taches: remise.body.avant,
    });
    expect(jourDe(retour.body, 'À reprendre')).toBeNull();
    expect((await enBase(propre, a)).echeance).toBeNull();
  });

  it('une heure fixée un samedi reste au samedi tant que le pilote ne la déplace pas', async () => {
    const a = await creer(propre, 'Appel du samedi', '2027-01-23', { avecHeure: true });
    expect(jourDe(await lire(), 'Appel du samedi')).toBe(VENDREDI);
    await api('POST', 'semaine/valider', { lundi: LUNDI, taches: [{ id: a, jour: VENDREDI }] });
    expect(await enBase(propre, a)).toMatchObject({
      echeance: new Date('2027-01-23T09:00:00Z'),
      echeanceChoisie: false,
    });
    await api('POST', 'semaine/changer', { lundi: LUNDI, id: a, jour: JEUDI });
    expect((await enBase(propre, a)).echeance).toEqual(new Date(`${JEUDI}T09:00:00Z`));
  });

  it('mise de côté, une heure fixée se perd ; l’annulation la rend', async () => {
    const a = await creer(propre, 'À quatorze heures', MARDI, {
      echeance: new Date(`${MARDI}T13:00:00Z`),
      avecHeure: true,
    });
    await api('POST', 'semaine/valider', { lundi: LUNDI, taches: [] });
    const versCote = { lundi: LUNDI, id: a, jour: null };
    const { body } = await api('POST', 'semaine/changer', versCote);
    await api('POST', 'semaine/annuler', { lundi: LUNDI, taches: body.avant });
    expect(await enBase(propre, a)).toMatchObject({
      echeance: new Date(`${MARDI}T13:00:00Z`),
      avecHeure: true,
    });
    await api('POST', 'semaine/changer', versCote);
    const remise = await api('POST', 'semaine/changer', { ...versCote, jour: VENDREDI });
    // Midi n'est pas une heure que le pilote a choisie.
    expect(remise.body.semaine.taches[0]).toMatchObject({ jour: VENDREDI });
    expect(remise.body.semaine.taches[0]?.heure).toBeUndefined();
    expect((await enBase(propre, a)).avecHeure).toBe(false);
  });

  it('change la durée d’une tâche de la semaine validée', async () => {
    const a = await creer(propre, 'Plus longue que prévu', MARDI);
    await api('POST', 'semaine/valider', { lundi: LUNDI, taches: [] });
    const { body } = await api('POST', 'semaine/changer', { lundi: LUNDI, id: a, minutes: 120 });
    expect(body.semaine.taches).toMatchObject([{ jour: MARDI, minutes: 120 }]);
    expect(body.avant).toEqual([]);
    expect((await enBase(propre, a)).echeance).toEqual(new Date(`${MARDI}T09:00:00Z`));
  });

  it('sans lundi : la semaine du prochain jour travaillé', async () => {
    expect((await api('GET', 'semaine')).body.lundi).toBe(LUNDI);
    horloge = new Date('2027-01-22T08:00:00Z');
    expect((await api('GET', 'semaine')).body.lundi).toBe('2027-01-25');
  });
});
