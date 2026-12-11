import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { taches } from '../crm/schema.js';
import { withInstance } from '../db/context.js';
import { createInstance } from '../instances/service.js';
import type { Instance } from '../instances/schema.js';
import { registerCockpitRoutes } from './routes.js';
import { cockpitSemaines } from './schema.js';
import { jourOuvreSuivant } from './service.js';

// Vendredi 15 janvier 2027, 10 h à Paris : la semaine du lundi 18 attend sa validation.
const VENDREDI = new Date('2027-01-15T09:00:00Z');

type Jour = {
  programme: {
    elements: { titre: string }[];
    debordement: { titre: string }[];
    aPlacer: { titre: string }[];
  };
  semaineAValider: string | null;
  error?: string;
};

describe('Cockpit : report d’une tâche et rappel de la semaine à valider', () => {
  let t: TestApp;
  let app: FastifyInstance;
  let secretsDir: string;
  let propre: Instance;
  let mandat: Instance;
  const horloge = VENDREDI;
  let idTache = '';

  const post = async (slug: string, url: string, payload: unknown) => {
    const r = await app.inject({
      method: 'POST',
      url: `/api/i/${slug}/cockpit/${url}`,
      payload: payload as object,
    });
    return { status: r.statusCode, body: r.json<Jour>() };
  };
  const get = async (jour: string) => {
    const r = await app.inject({
      method: 'GET',
      url: `/api/i/rp-propre/cockpit/jour?jour=${jour}`,
    });
    return r.json<Jour>();
  };
  const titres = (j: Jour) =>
    [...j.programme.elements, ...j.programme.debordement, ...j.programme.aPlacer].map(
      (e) => e.titre,
    );

  beforeAll(async () => {
    t = await setupTestApp();
    propre = await createInstance(t.owner.db, {
      slug: 'rp-propre',
      nom: 'Activité',
      type: 'propre',
    });
    mandat = await createInstance(t.owner.db, {
      slug: 'rp-mandat',
      nom: 'Mandat fictif',
      type: 'mandat',
    });
    const [ligne] = await withInstance(t.owner.db, mandat.id, (tx) =>
      tx
        .insert(taches)
        .values({
          instanceId: mandat.id,
          source: 'hubspot',
          sourceId: 'crm-1',
          titre: 'Relancer le client fictif',
          canal: 'tache',
          type: 'tache',
          echeance: new Date('2027-01-15T09:00:00Z'),
          dureeMinutes: 60,
        })
        .returning({ id: taches.id }),
    );
    idTache = ligne!.id;
    secretsDir = await mkdtemp(path.join(tmpdir(), 'simatis-report-'));
    app = Fastify();
    registerCockpitRoutes(app, {
      db: t.app.db,
      connexionDeps: { secretsDir, realWrites: false },
      maintenant: () => horloge,
    });
    await app.ready();
  });
  afterAll(async () => {
    await app.close();
    await t.drop();
    await rm(secretsDir, { recursive: true, force: true });
  });

  it('le prochain jour ouvré saute le week-end', () => {
    expect(jourOuvreSuivant('2027-01-14')).toBe('2027-01-15');
    expect(jourOuvreSuivant('2027-01-15')).toBe('2027-01-18');
    expect(jourOuvreSuivant('2027-01-16')).toBe('2027-01-18');
  });

  it('reporte la tâche au lundi, dans l’OS seul : elle sort du jour, la date du CRM reste', async () => {
    expect(titres(await get('2027-01-15'))).toContain('Relancer le client fictif');
    const { status, body } = await post('rp-propre', 'jour/reporter', {
      jour: '2027-01-15',
      slug: 'rp-mandat',
      id: idTache,
    });
    expect(status).toBe(200);
    expect(titres(body)).not.toContain('Relancer le client fictif');
    const [ligne] = await withInstance(t.owner.db, mandat.id, (tx) =>
      tx.select().from(taches).where(eq(taches.id, idTache)),
    );
    // Lundi 18 janvier, midi à Paris (11 h UTC) ; la date est marquée choisie dans l'OS.
    expect(ligne?.echeance?.toISOString()).toBe('2027-01-18T11:00:00.000Z');
    expect(ligne?.echeanceChoisie).toBe(true);
    expect(titres(await get('2027-01-18'))).toContain('Relancer le client fictif');
  });

  it('refuse un espace hors périmètre, une tâche inconnue, une demande invalide', async () => {
    const hors = await post('rp-propre', 'jour/reporter', {
      jour: '2027-01-15',
      slug: 'inconnu',
      id: idTache,
    });
    expect(hors.status).toBe(400);
    const inconnue = await post('rp-propre', 'jour/reporter', {
      jour: '2027-01-15',
      slug: 'rp-mandat',
      id: '00000000-0000-4000-8000-000000000000',
    });
    expect(inconnue.status).toBe(400);
    expect(
      (await post('rp-propre', 'jour/reporter', { jour: '2027-01-15', slug: 'rp-mandat', id: 'x' }))
        .status,
    ).toBe(400);
    expect(
      (
        await post('rp-mandat', 'jour/reporter', {
          jour: '2027-01-15',
          slug: 'rp-mandat',
          id: idTache,
        })
      ).status,
    ).toBe(404);
  });

  it('rappelle la semaine à valider jusqu’à sa validation', async () => {
    expect((await get('2027-01-15')).semaineAValider).toBeNull();
    await withInstance(t.owner.db, propre.id, (tx) =>
      tx.insert(cockpitSemaines).values({
        instanceId: propre.id,
        lundi: '2027-01-18',
        proposition: {
          lundi: '2027-01-18',
          jours: [],
          taches: [],
          genereAt: VENDREDI.toISOString(),
        },
      }),
    );
    // Vendredi et week-end : la semaine suivante ; le lundi même : la semaine en cours.
    expect((await get('2027-01-15')).semaineAValider).toBe('2027-01-18');
    expect((await get('2027-01-17')).semaineAValider).toBe('2027-01-18');
    expect((await get('2027-01-18')).semaineAValider).toBe('2027-01-18');
    expect((await get('2027-01-19')).semaineAValider).toBe('2027-01-18');
    // Les autres réponses du jour portent aussi le rappel.
    const reorg = await post('rp-propre', 'jour/reorganiser', { jour: '2027-01-15' });
    expect(reorg.body.semaineAValider).toBe('2027-01-18');
    // Semaine validée : plus de rappel.
    await t.owner.db.update(cockpitSemaines).set({ valideeLe: VENDREDI });
    expect((await get('2027-01-15')).semaineAValider).toBeNull();
    expect((await get('2027-01-18')).semaineAValider).toBeNull();
  });
});
