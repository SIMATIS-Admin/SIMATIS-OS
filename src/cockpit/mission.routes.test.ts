import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { and, eq } from 'drizzle-orm';
import Fastify, { type FastifyInstance } from 'fastify';
import { creerClient, etat, relaisSimule, type Client, type Mission } from 'os-agents-relay';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { buildApp } from '../app.js';
import { taches } from '../crm/schema.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { createInstance, setModule } from '../instances/service.js';
import { ajouterElement } from '../plan-action/elements.js';
import { creerIndicateur, saisirReleve } from '../plan-action/indicateurs.js';
import { planActeurs, planResponsabilites, plansAction } from '../plan-action/schema.js';
import { createPlan } from '../plan-action/service.js';
import { missions, partenaires } from '../partenaires/schema.js';
import { tourPartenaires } from '../partenaires/releve.js';
import { propositions } from '../propositions/schema.js';
import { registerCockpitRoutes } from './routes.js';
import type { BrouillonMission, MissionConfiee, MissionDuCockpit } from './mission.js';
import type { SemaineDuCockpit } from './semaine-service.js';

// Tous les noms et valeurs ci-dessous sont fictifs.
// Vendredi 15 janvier 2027 : la semaine à planifier commence le lundi 18.
const VENDREDI = new Date('2027-01-15T09:00:00Z');
const LUNDI = '2027-01-18';
const LUNDI_SUIVANT = '2027-01-25';

type ElementJour = { titre: string; mission?: boolean; source: { type: string } };
type Jour = {
  programme: { elements: ElementJour[]; debordement: ElementJour[] };
  missions: MissionDuCockpit[];
};

describe('Cockpit, lot 3b : confier la mission et la voir revenir', () => {
  let t: TestApp;
  let ouvert: FastifyInstance;
  let ferme: FastifyInstance;
  let osComplet: FastifyInstance;
  let secretsDir: string;
  let relais: ReturnType<typeof relaisSimule>;
  let client: Instance;
  let alpes: Client;
  let indicateurId: string;
  // L'horloge du cockpit : la proposition de semaine part de vendredi, et le retour d'une mission
  // se lit le même jour (voir plus bas).
  let maintenant = VENDREDI;
  const appelsRelais: string[] = [];

  const api = async <T>(
    serveur: FastifyInstance,
    method: 'GET' | 'POST',
    url: string,
    payload?: unknown,
  ) => {
    const r = await serveur.inject({
      method,
      url: `/api/i/mis-propre/cockpit/${url}`,
      ...(payload === undefined ? {} : { payload: payload as object }),
    });
    return { status: r.statusCode, body: r.json<T>() };
  };
  const valider = async (lundi: string) => {
    const { body } = await api<SemaineDuCockpit>(ouvert, 'POST', 'semaine/recalculer', { lundi });
    const choix = body.proposition.taches.map((x) => ({ id: x.id, jour: x.jour }));
    return api<SemaineDuCockpit>(ouvert, 'POST', 'semaine/valider', { lundi, taches: choix });
  };
  const tachesMission = () =>
    withInstance(t.owner.db, client.id, (tx) =>
      tx.select().from(taches).where(eq(taches.instanceId, client.id)),
    ).then((l) => l.filter((x) => x.titre.startsWith('Confier une mission')));
  const missionsEnBase = () =>
    withInstance(t.owner.db, client.id, (tx) =>
      tx.select().from(missions).where(eq(missions.instanceId, client.id)),
    );
  const partenaire = () =>
    withInstance(t.owner.db, client.id, async (tx) => {
      const [p] = await tx.select().from(partenaires).where(eq(partenaires.instanceId, client.id));
      if (!p) throw new Error('partenaire absent');
      return p;
    });
  // Un passage du relais : l'OS envoie ce qui attend dans sa file et relève ce qui est arrivé.
  const passerRelais = () =>
    tourPartenaires(t.app.db, client, {
      url: relais.url,
      secretsDir,
      realWrites: true,
      fetch: relais.fetch,
    });
  // Ce que fait l'OS d'Alpes : relever sa boîte et l'acquitter.
  const releverAlpes = async () => {
    const { enveloppes } = await alpes.boite();
    if (enveloppes.length) await alpes.acquitter(enveloppes.map((e) => e.id));
    return enveloppes.filter((e) => e.type !== 'donnee' && e.type !== 'connexion');
  };

  beforeAll(async () => {
    t = await setupTestApp();
    secretsDir = await mkdtemp(path.join(tmpdir(), 'simatis-cockpit-mission-'));
    await createInstance(t.owner.db, {
      slug: 'mis-propre',
      nom: 'Activité fictive',
      type: 'propre',
    });
    client = await createInstance(t.owner.db, {
      slug: 'mis-mandat',
      nom: 'Verrerie Alpha',
      type: 'mandat',
      config: { ecrituresReelles: true },
    });
    client = await setModule(t.owner.db, 'mis-mandat', 'plan-action', true);
    const plan = await createPlan(t.app.db, client, { titre: 'Plan fictif', nature: 'formel' });
    await withInstance(t.owner.db, client.id, async (tx) => {
      await tx.update(plansAction).set({ statut: 'actif' }).where(eq(plansAction.id, plan.id));
    });
    const chantier = await ajouterElement(t.app.db, client, plan.id, 'chantiers', {
      titre: 'Chantier fictif',
      priorite: 'Priorité 1',
    });
    const action = await ajouterElement(t.app.db, client, plan.id, 'actions', {
      chantierId: chantier.id,
      titre: 'Mienne',
      fin: '2027-01-29',
    });
    await withInstance(t.owner.db, client.id, async (tx) => {
      const [marc] = await tx
        .insert(planActeurs)
        .values({ instanceId: client.id, planId: plan.id, camp: 'simatis', libelle: 'Marc' })
        .returning({ id: planActeurs.id });
      await tx
        .insert(planResponsabilites)
        .values({ instanceId: client.id, actionId: action.id, acteurId: marc!.id, role: 'R' });
    });
    // « Rendez-vous » recule : 10 puis 6 en mois pleins.
    const ind = await creerIndicateur(t.app.db, client, plan.id, {
      libelle: 'Rendez-vous',
      mesure: 'manuelle',
      sens: 'hausse',
      cible: 12,
      debut: '2026-10-01',
    });
    await saisirReleve(t.app.db, client, plan.id, ind.id, { periode: '2026-11-01', valeur: 10 });
    await saisirReleve(t.app.db, client, plan.id, ind.id, { periode: '2026-12-01', valeur: 6 });
    indicateurId = ind.id;

    // Le relais simulé et l'OS d'Alpes, partenaire du mandat.
    relais = relaisSimule();
    const fetchRelais: typeof fetch = (entree, init) => {
      appelsRelais.push(
        `${init?.method ?? 'GET'} ${new URL(entree instanceof Request ? entree.url : entree).pathname}`,
      );
      return relais.fetch(entree, init);
    };
    osComplet = buildApp({
      pool: t.app.pool,
      db: t.app.db,
      version: 'test',
      secretsDir,
      realWrites: true,
      relais: { url: relais.url, fetch: fetchRelais },
    });
    alpes = creerClient({ url: relais.url, fetch: relais.fetch });
    await alpes.inscrire({ nom: 'Alpes OS · Essai', cle_inscription: 'cle-de-test' });
    const { lien } = await alpes.inviter();
    const join = await osComplet.inject({
      method: 'POST',
      url: '/api/i/mis-mandat/partenaires/rejoindre',
      payload: { lien },
    });
    expect(join.statusCode).toBe(200);

    const horloge = () => maintenant;
    const googleFetch = () => Promise.resolve(new Response('{}'));
    ouvert = Fastify();
    registerCockpitRoutes(ouvert, {
      db: t.app.db,
      connexionDeps: { secretsDir, realWrites: true },
      googleFetch,
      maintenant: horloge,
    });
    await ouvert.ready();
    // Écritures réelles fermées côté serveur : la mission est enregistrée, rien ne part.
    ferme = Fastify();
    registerCockpitRoutes(ferme, {
      db: t.app.db,
      connexionDeps: { secretsDir, realWrites: false },
      googleFetch,
      maintenant: horloge,
    });
    await ferme.ready();
  });

  afterAll(async () => {
    await ouvert.close();
    await ferme.close();
    await osComplet.close();
    await t.drop();
    await rm(secretsDir, { recursive: true, force: true });
  });

  it('la tâche validée porte l’indicateur et le programme y met le marqueur « mission »', async () => {
    expect((await valider(LUNDI)).status).toBe(200);
    const [tache] = await tachesMission();
    expect(tache?.missionIndicateurId).toBe(indicateurId);
    expect(tache?.interne).toBe(true);
    const jour = await api<Jour>(ouvert, 'GET', 'jour?jour=2027-01-22');
    expect(jour.status).toBe(200);
    const element = jour.body.programme.elements.find((e) =>
      e.titre.startsWith('Confier une mission'),
    );
    expect(element?.mission).toBe(true);
    // Un point de pilotage ou un autre élément n'a pas le marqueur.
    expect(jour.body.programme.elements.filter((e) => e.mission).map((e) => e.titre)).toEqual([
      element?.titre,
    ]);
  });

  it('prépare le texte de départ d’après l’indicateur et propose le partenaire du mandat', async () => {
    const [tache] = await tachesMission();
    const { status, body } = await api<BrouillonMission>(
      ouvert,
      'GET',
      `mission?espace=mis-mandat&tache=${tache!.id}`,
    );
    expect(status).toBe(200);
    expect(body.titre).toBe('Comprendre le recul : « Rendez-vous »');
    expect(body.consigne).toContain('« Rendez-vous » recule : 6');
    expect(body.consigne).toContain('contre 10 la période précédente');
    expect(body.consigne).toContain('La cible est de 12.');
    expect(body.partenaires.map((p) => p.nom)).toEqual(['Alpes OS · Essai']);
  });

  it('refuse une tâche qui n’est pas une mission, un partenaire inconnu, un espace hors périmètre', async () => {
    const [mission] = await tachesMission();
    const tous = await withInstance(t.owner.db, client.id, (tx) =>
      tx.select().from(taches).where(eq(taches.instanceId, client.id)),
    );
    const pilotage = tous.find((x) => !x.titre.startsWith('Confier une mission'));
    const corps = (tacheId: string, partenaireId: string, espace = 'mis-mandat') => ({
      espace,
      tacheId,
      partenaireId,
      titre: 'Titre',
      consigne: 'Consigne',
    });
    const refus = async (payload: object) => {
      const r = await api<{ error: string }>(ouvert, 'POST', 'mission', payload);
      expect(r.status).toBe(400);
      return r.body.error;
    };
    const p = await partenaire();
    // Une tâche du plan, qui n'est pas une mission à confier.
    expect(pilotage).toBeDefined();
    expect(await refus(corps(pilotage!.id, p.id))).toMatch(/n'est pas une mission/);
    // Un identifiant qui n'est pas un partenaire du mandat.
    expect(await refus(corps(mission!.id, mission!.id))).toMatch(/pas connecté/);
    // Un espace hors du périmètre.
    expect(await refus(corps(mission!.id, p.id, 'inconnu'))).toMatch(/périmètre/);
    expect(await missionsEnBase()).toHaveLength(0);
    expect((await tachesMission())[0]?.faitAt).toBeNull();
  });

  it('confie la mission : elle part chez le partenaire sans l’origine interne, la tâche est cochée', async () => {
    const [tache] = await tachesMission();
    const p = await partenaire();
    const { status, body } = await api<MissionConfiee>(ouvert, 'POST', 'mission', {
      espace: 'mis-mandat',
      tacheId: tache!.id,
      partenaireId: p.id,
      titre: 'Comprendre le recul des rendez-vous',
      consigne: 'Pouvez-vous regarder la cause du recul ?',
    });
    expect(status).toBe(200);
    expect(body).toMatchObject({ etat: 'submitted', titre: 'Comprendre le recul des rendez-vous' });
    expect((await tachesMission())[0]?.faitAt).not.toBeNull();

    // Chez Alpes (après un passage du relais) : le titre, la consigne et les faits de l'indicateur,
    // rien d'interne.
    await passerRelais();
    const [recue] = await releverAlpes();
    expect(recue?.type).toBe('mission');
    const corps = JSON.stringify(recue?.corps);
    expect(corps).toContain('Rendez-vous');
    expect(corps).not.toContain(tache!.id);
    expect(corps).not.toContain(indicateurId);
    expect(corps).not.toContain('origine');

    // L'origine reste dans la proposition de l'OS.
    const [prop] = await withInstance(t.owner.db, client.id, (tx) =>
      tx
        .select()
        .from(propositions)
        .where(
          and(eq(propositions.instanceId, client.id), eq(propositions.type, 'partenaire.mission')),
        ),
    );
    expect(prop?.statut).toBe('appliquee');
    expect(prop?.contenu).toMatchObject({ origine: { tacheId: tache!.id, indicateurId } });

    // Une tâche déjà confiée ne repart pas.
    const encore = await api<{ error: string }>(ouvert, 'POST', 'mission', {
      espace: 'mis-mandat',
      tacheId: tache!.id,
      partenaireId: p.id,
      titre: 'Titre',
      consigne: 'Consigne',
    });
    expect(encore.status).toBe(400);
    expect(encore.body.error).toMatch(/déjà confiée/);
    expect(await missionsEnBase()).toHaveLength(1);
  });

  it('montre la mission ouverte dans le cockpit et ne repropose pas de mission sur le même indicateur', async () => {
    const jour = await api<Jour>(ouvert, 'GET', 'jour?jour=2027-01-22');
    expect(jour.body.missions).toHaveLength(1);
    expect(jour.body.missions[0]).toMatchObject({
      mandat: 'mis-mandat',
      mandatNom: 'Verrerie Alpha',
      partenaire: 'Alpes OS · Essai',
      etat: 'submitted',
    });
    const suivante = await api<SemaineDuCockpit>(ouvert, 'POST', 'semaine/recalculer', {
      lundi: LUNDI_SUIVANT,
    });
    expect(suivante.body.proposition.taches.map((x) => x.genre)).not.toContain('mission');
  });

  it('voit revenir « faite » : état, lien, sujet de l’Inbox rangé dans le programme', async () => {
    const m = (await missionsEnBase())[0]!;
    const p = await partenaire();
    // Alpes a relevé la mission plus haut ; elle l'accepte puis la termine avec un lien.
    const recue = { id: m.id, contextId: m.contextId } as Mission;
    await alpes.envoyer({
      connexion: p.connexionId,
      type: 'etat',
      corps: etat({ mission: recue, etat: 'working' }),
    });
    await alpes.envoyer({
      connexion: p.connexionId,
      type: 'etat',
      corps: etat({
        mission: recue,
        etat: 'completed',
        message: 'Cause trouvée : un poste vacant.',
        resultat: { lien: 'https://exemple.test/analyse' },
      }),
    });
    await passerRelais();
    // La mission est datée de l'instant réel dans la base : on la date de l'horloge du test, pour
    // que la lecture ne dépende ni du jour ni de l'heure où tourne la suite.
    await t.owner.db
      .update(missions)
      .set({ updatedAt: VENDREDI })
      .where(eq(missions.sens, 'envoyee'));
    const jour = await api<Jour>(ouvert, 'GET', `jour?jour=${VENDREDI.toISOString().slice(0, 10)}`);
    expect(jour.body.missions[0]).toMatchObject({
      etat: 'completed',
      dernierMessage: 'Cause trouvée : un poste vacant.',
    });
    // Après la journée de travail, le sujet part dans « déborde » : le test tourne à l'heure réelle.
    const sujet = [...jour.body.programme.elements, ...jour.body.programme.debordement].find(
      (e) => e.source.type === 'sujet' && e.titre.includes('mission faite'),
    );
    expect(sujet).toBeDefined();
  });

  it('une fois la mission close, l’indicateur qui recule encore redonne une tâche de mission', async () => {
    maintenant = VENDREDI;
    const suivante = await valider(LUNDI_SUIVANT);
    expect(suivante.status).toBe(200);
    expect(suivante.body.proposition.taches.map((x) => x.genre)).toContain('mission');
    const ouvertes = (await tachesMission()).filter((x) => x.faitAt === null);
    expect(ouvertes).toHaveLength(1);
    expect(ouvertes[0]?.missionIndicateurId).toBe(indicateurId);
  });

  it('écritures réelles fermées : la mission est enregistrée en simulation, rien ne part, la tâche est cochée', async () => {
    const [tache] = (await tachesMission()).filter((x) => x.faitAt === null);
    const p = await partenaire();
    const avant = appelsRelais.length;
    const envoi = () =>
      api<MissionConfiee>(ferme, 'POST', 'mission', {
        espace: 'mis-mandat',
        tacheId: tache!.id,
        partenaireId: p.id,
        titre: 'Essai à blanc',
        consigne: 'Rien ne doit partir.',
      });
    // Un double clic : une seule mission est créée, l'autre envoi est refusé.
    const [a, b] = await Promise.all([envoi(), envoi()]);
    expect([a.status, b.status].sort()).toEqual([200, 400]);
    const r = a.status === 200 ? a : b;
    expect(r.body.etat).toBe('simulation');
    expect((await missionsEnBase()).filter((m) => m.etat === 'simulation')).toHaveLength(1);
    expect(appelsRelais.length).toBe(avant);
    await passerRelais();
    expect(await releverAlpes()).toEqual([]);
    expect((await tachesMission()).filter((x) => x.faitAt === null)).toHaveLength(0);
  });
});
