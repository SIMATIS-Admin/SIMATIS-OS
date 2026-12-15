import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { taches } from '../crm/schema.js';
import { withInstance } from '../db/context.js';
import { createInstance } from '../instances/service.js';
import type { Instance } from '../instances/schema.js';
import { registerCockpitRoutes } from './routes.js';

// Mercredi 20 janvier 2027 : la semaine du lundi 18 au dimanche 24, le mois de janvier.
const MERCREDI = new Date('2027-01-20T09:00:00Z');

type Espace = { slug: string; nom: string; prevu: number; realise: number };
type Jour = {
  ouJenSuis: {
    temps: {
      semaine: { debut: string; fin: string; espaces: Espace[] };
      mois: { debut: string; fin: string; espaces: Espace[] };
    };
  };
  error?: string;
};

describe('Cockpit : répartition du temps par espace', () => {
  let t: TestApp;
  let app: FastifyInstance;
  let secretsDir: string;
  let propre: Instance;
  let mandatA: Instance;
  let mandatB: Instance;

  const ajouter = (
    instance: Instance,
    ref: string,
    v: { echeance: string; dureeMinutes: number | null; faitAt?: string; type?: 'tache' | 'appel' },
  ) =>
    withInstance(t.owner.db, instance.id, (tx) =>
      tx.insert(taches).values({
        instanceId: instance.id,
        source: 'hubspot',
        sourceId: ref,
        titre: `Tâche ${ref}`,
        canal: 'tache',
        type: v.type ?? 'tache',
        echeance: new Date(v.echeance),
        dureeMinutes: v.dureeMinutes,
        ...(v.faitAt ? { faitAt: new Date(v.faitAt) } : {}),
      }),
    );

  const lire = async (jour = '2027-01-20') => {
    const r = await app.inject({
      method: 'GET',
      url: `/api/i/tp-propre/cockpit/jour?jour=${jour}`,
    });
    return { status: r.statusCode, body: r.json<Jour>() };
  };

  beforeAll(async () => {
    t = await setupTestApp();
    propre = await createInstance(t.owner.db, {
      slug: 'tp-propre',
      nom: 'Activité',
      type: 'propre',
    });
    mandatA = await createInstance(t.owner.db, { slug: 'tp-a', nom: 'Mandat A', type: 'mandat' });
    mandatB = await createInstance(t.owner.db, { slug: 'tp-b', nom: 'Mandat B', type: 'mandat' });
    // Semaine du 18 : A 2 h + 1 h 30 (dont 2 h faites), B 45 min, Mon activité une relance
    // sans durée (10 min).
    await ajouter(mandatA, 'a1', {
      echeance: '2027-01-19T11:00:00Z',
      dureeMinutes: 120,
      faitAt: '2027-01-19T15:00:00Z',
    });
    await ajouter(mandatA, 'a2', { echeance: '2027-01-21T11:00:00Z', dureeMinutes: 90 });
    await ajouter(mandatB, 'b1', { echeance: '2027-01-22T11:00:00Z', dureeMinutes: 45 });
    await ajouter(propre, 'p1', {
      echeance: '2027-01-20T11:00:00Z',
      dureeMinutes: null,
      type: 'appel',
    });
    // Plus tard dans le mois : le mois seulement, pas la semaine.
    await ajouter(mandatB, 'b2', { echeance: '2027-01-28T11:00:00Z', dureeMinutes: 60 });
    // Le mois d'après : nulle part.
    await ajouter(mandatA, 'a3', { echeance: '2027-02-02T11:00:00Z', dureeMinutes: 480 });
    secretsDir = await mkdtemp(path.join(tmpdir(), 'simatis-temps-'));
    app = Fastify();
    registerCockpitRoutes(app, {
      db: t.app.db,
      connexionDeps: { secretsDir, realWrites: false },
      maintenant: () => MERCREDI,
    });
    await app.ready();
  });
  afterAll(async () => {
    await app.close();
    await t.drop();
    await rm(secretsDir, { recursive: true, force: true });
  });

  it('donne le prévu et le réalisé de la semaine par espace, le plus chargé en tête', async () => {
    const { status, body } = await lire();
    expect(status).toBe(200);
    const { semaine } = body.ouJenSuis.temps;
    expect(semaine.debut).toBe('2027-01-18');
    expect(semaine.fin).toBe('2027-01-24');
    expect(semaine.espaces).toEqual([
      { slug: 'tp-a', nom: 'Mandat A', prevu: 210, realise: 120 },
      { slug: 'tp-b', nom: 'Mandat B', prevu: 45, realise: 0 },
      { slug: 'tp-propre', nom: 'Activité', prevu: 10, realise: 0 },
    ]);
  });

  it('donne le mois entier : les tâches de la fin du mois y comptent, pas celles du mois suivant', async () => {
    const { mois } = (await lire()).body.ouJenSuis.temps;
    expect(mois.debut).toBe('2027-01-01');
    expect(mois.fin).toBe('2027-01-31');
    expect(mois.espaces).toEqual([
      { slug: 'tp-a', nom: 'Mandat A', prevu: 210, realise: 120 },
      { slug: 'tp-b', nom: 'Mandat B', prevu: 105, realise: 0 },
      { slug: 'tp-propre', nom: 'Activité', prevu: 10, realise: 0 },
    ]);
  });

  it('suit le jour demandé : la semaine suivante ne contient que ce qui y tombe', async () => {
    const { semaine } = (await lire('2027-01-27')).body.ouJenSuis.temps;
    expect(semaine.debut).toBe('2027-01-25');
    expect(semaine.espaces).toEqual([{ slug: 'tp-b', nom: 'Mandat B', prevu: 60, realise: 0 }]);
  });
});
