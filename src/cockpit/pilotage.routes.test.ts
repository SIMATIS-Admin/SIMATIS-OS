import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { taches } from '../crm/schema.js';
import { withInstance } from '../db/context.js';
import { createInstance, setModule } from '../instances/service.js';
import type { Instance } from '../instances/schema.js';
import { ajouterElement } from '../plan-action/elements.js';
import { creerIndicateur, saisirReleve } from '../plan-action/indicateurs.js';
import {
  planActeurs,
  planActions,
  plansAction,
  planResponsabilites,
} from '../plan-action/schema.js';
import { createPlan } from '../plan-action/service.js';
import { registerCockpitRoutes } from './routes.js';
import type { SemaineDuCockpit } from './semaine-service.js';
import { tenueDe } from './semaine-service.js';

// Vendredi 15 janvier 2027 : la semaine à planifier commence le lundi 18.
const VENDREDI = new Date('2027-01-15T09:00:00Z');
const LUNDI = '2027-01-18';

describe('tenueDe : qui tient une action', () => {
  const r = (camp: string) => ({ role: 'R', camp });
  const a = (camp: string) => ({ role: 'A', camp });
  it('Marc mène dès qu’un « R » est de son camp, même avec un « A » du client', () => {
    expect(tenueDe([r('simatis'), a('client')])).toBe('mene');
    expect(tenueDe([r('client'), r('simatis')])).toBe('mene');
  });
  it('Marc pilote quand tous les « R » sont du client ou de tiers et qu’un « A » est à lui', () => {
    expect(tenueDe([r('client'), a('simatis')])).toBe('pilote');
    expect(tenueDe([r('tiers'), a('simatis')])).toBe('pilote');
  });
  it('sans « A » à Marc, l’action du client ne le regarde pas', () => {
    expect(tenueDe([r('client')])).toBe('autre');
    expect(tenueDe([r('client'), a('client')])).toBe('autre');
  });
  it('sans aucun « R » : à Marc quand personne n’en a la charge ou qu’un « A » est à lui', () => {
    expect(tenueDe([])).toBe('mene');
    expect(tenueDe([a('simatis')])).toBe('mene');
    expect(tenueDe([a('client')])).toBe('autre');
  });
});

describe('Semaine du cockpit : pilotage de l’équipe client', () => {
  let t: TestApp;
  let app: FastifyInstance;
  let secretsDir: string;
  let mandat: Instance;
  const db = () => t.app.db;
  const ids: Record<string, string> = {};

  const api = async (method: 'GET' | 'POST', url: string, payload?: unknown) => {
    const r = await app.inject({
      method,
      url: `/api/i/pil-propre/cockpit/${url}`,
      ...(payload === undefined ? {} : { payload: payload as object }),
    });
    return { status: r.statusCode, body: r.json<SemaineDuCockpit>() };
  };

  beforeAll(async () => {
    t = await setupTestApp();
    await createInstance(t.owner.db, {
      slug: 'pil-propre',
      nom: 'Activité fictive',
      type: 'propre',
    });
    await createInstance(t.owner.db, { slug: 'pil-mandat', nom: 'Verrerie Alpha', type: 'mandat' });
    mandat = await setModule(t.owner.db, 'pil-mandat', 'plan-action', true);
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
    };
    await action('Mienne', { fin: '2027-01-29' });
    await action('Tenue par le client', { fin: '2027-01-29' });
    await action('Tenue en retard', { fin: '2027-01-08' });
    await action('Rituel du client', { continue: true });
    await action('Faite par le client');
    await action('Du client seul');
    await withInstance(t.owner.db, mandat.id, async (tx) => {
      await tx
        .update(planActions)
        .set({ statut: 'faite' })
        .where(eq(planActions.id, ids['Faite par le client']!));
      const acteur = async (camp: 'simatis' | 'client', libelle: string) =>
        (
          await tx
            .insert(planActeurs)
            .values({ instanceId: mandat.id, planId: plan.id, camp, libelle })
            .returning({ id: planActeurs.id })
        )[0]!.id;
      const marc = await acteur('simatis', 'Marc');
      const equipe = await acteur('client', 'Équipe fictive');
      const role = (titre: string, acteurId: string, r: 'R' | 'A') =>
        tx
          .insert(planResponsabilites)
          .values({ instanceId: mandat.id, actionId: ids[titre]!, acteurId, role: r });
      await role('Mienne', marc, 'R');
      for (const titre of [
        'Tenue par le client',
        'Tenue en retard',
        'Rituel du client',
        'Faite par le client',
      ]) {
        await role(titre, equipe, 'R');
        await role(titre, marc, 'A');
      }
      await role('Du client seul', equipe, 'R');
    });
    // Deux indicateurs : « Rendez-vous » recule (10 puis 6 en mois pleins), « Appels » progresse.
    const releves = async (libelle: string, valeurs: [number, number]) => {
      const ind = await creerIndicateur(db(), mandat, plan.id, {
        libelle,
        mesure: 'manuelle',
        sens: 'hausse',
        debut: '2026-10-01',
      });
      await saisirReleve(db(), mandat, plan.id, ind.id, {
        periode: '2026-11-01',
        valeur: valeurs[0],
      });
      await saisirReleve(db(), mandat, plan.id, ind.id, {
        periode: '2026-12-01',
        valeur: valeurs[1],
      });
      ids[libelle] = ind.id;
    };
    await releves('Rendez-vous', [10, 6]);
    await releves('Appels', [5, 9]);
    secretsDir = await mkdtemp(path.join(tmpdir(), 'simatis-pilotage-'));
    app = Fastify();
    registerCockpitRoutes(app, {
      db: t.app.db,
      connexionDeps: { secretsDir, realWrites: false },
      googleFetch: () => Promise.resolve(new Response('{}')),
      maintenant: () => VENDREDI,
    });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    await t.drop();
    await rm(secretsDir, { recursive: true, force: true });
  });

  it('propose un point de pilotage et une mission par indicateur qui recule, pas de tâche longue pour le client', async () => {
    const { status, body } = await api('GET', 'semaine');
    expect(status).toBe(200);
    const taches = body.proposition.taches;
    expect(taches.map((x) => x.id).sort()).toEqual(
      [ids['Mienne']!, 'pilotage:pil-mandat', `mission:pil-mandat:${ids['Rendez-vous']!}`].sort(),
    );
    const point = taches.find((x) => x.genre === 'pilotage');
    // Trois actions tenues par l'équipe : le rituel compte ; la faite et celle du client seul n'y sont pas.
    expect(point?.titre).toBe(
      "Point de pilotage : 3 actions tenues par l'équipe (dont 1 en retard)",
    );
    expect(point?.actionId).toBeNull();
    expect(point?.minutes).toBe(20);
    const mission = taches.find((x) => x.genre === 'mission');
    expect(mission?.titre).toBe('Confier une mission : « Rendez-vous » recule');
    expect(mission?.minutes).toBe(15);
    expect(taches.every((x) => x.jour !== null)).toBe(true);
  });

  it('valide : crée des tâches internes sans action liée ; l’action du client ne bouge pas', async () => {
    const choix = (await api('GET', 'semaine')).body.proposition.taches.map((x) => ({
      id: x.id,
      jour: x.jour,
    }));
    const { status, body } = await api('POST', 'semaine/valider', { lundi: LUNDI, taches: choix });
    expect(status).toBe(200);
    expect(body.statut).toBe('validee');
    const creees = await withInstance(t.owner.db, mandat.id, (tx) =>
      tx.select().from(taches).where(eq(taches.instanceId, mandat.id)),
    );
    const pilotage = creees.filter((x) => x.titre.startsWith('Point de pilotage'));
    const mission = creees.filter((x) => x.titre.startsWith('Confier une mission'));
    expect(pilotage).toHaveLength(1);
    expect(mission).toHaveLength(1);
    for (const x of [...pilotage, ...mission]) {
      expect(x.interne).toBe(true);
      expect(x.planActionId).toBeNull();
      expect(x.faitAt).toBeNull();
      expect(x.echeance?.toISOString().slice(0, 10)).toMatch(/^2027-01-(18|19|20|21|22)$/);
    }
    expect(pilotage[0]?.dureeMinutes).toBe(20);
    // L'action du client reste telle qu'elle est.
    const [client] = await withInstance(t.owner.db, mandat.id, (tx) =>
      tx.select().from(planActions).where(eq(planActions.id, ids['Tenue par le client']!)),
    );
    expect(client?.statut).toBe('a_venir');
  });
});
