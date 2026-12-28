import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { configureConnexion } from '../connexions/service.js';
import { contacts, opportunites, rendezVous, taches } from '../crm/schema.js';
import { SOURCE_CRM_OS } from '../crm/source.js';
import { marquerFait } from '../pilotage/brief.js';
import { withInstance } from '../db/context.js';
import { devis } from '../conversion/schema.js';
import { sujets } from '../inbox/schema.js';
import { compterInbox } from '../inbox/service.js';
import type { Instance } from '../instances/schema.js';
import { mailBoites, mailConversations } from '../messages/schema.js';
import { createInstance } from '../instances/service.js';
import { reglageParDefaut } from '../prospection/campagnes.js';
import { prospectionBrouillons, prospectionCampagnes } from '../prospection/schema.js';
import { propositions } from '../propositions/schema.js';
import { executions, postes } from '../routines/schema.js';
import { demanderExecution, modifierRoutine } from '../routines/service.js';
import { SOURCE_RDV_LIBRE } from '../visio/enregistrement.js';
import { writeGoogleAppSecret } from '../secrets.js';
import { registerCockpitRoutes } from './routes.js';
import { cockpitJours } from './schema.js';
import type { JourDuCockpit } from './service.js';

// Mardi 12 janvier 2027, 10 h à Paris (UTC+1). Données fictives.
const JOUR = '2027-01-12';
const DIX_HEURES = new Date('2027-01-12T09:00:00Z');
const evt = (id: string, summary: string, debut: string, fin: string) =>
  debut.includes('T')
    ? { id, summary, start: { dateTime: debut }, end: { dateTime: fin } }
    : { id, summary, start: { date: debut }, end: { date: fin } };

describe('Cockpit : sélection du jour', () => {
  let t: TestApp;
  let app: FastifyInstance;
  let secretsDir: string;
  let propre: Instance;
  let mandat: Instance;
  let horloge = DIX_HEURES;
  let evenements: unknown[] = [];

  const appel = async (method: 'GET' | 'POST', url: string, payload?: unknown) => {
    const r = await app.inject({
      method,
      url: `/api/i/se-propre/cockpit/${url}`,
      ...(payload ? { payload: payload } : {}),
    });
    return { status: r.statusCode, body: r.json<JourDuCockpit & { error?: string }>() };
  };
  const lire = async (jour = JOUR) => (await appel('GET', `jour?jour=${jour}`)).body.selection;
  const creer = async (
    instance: Instance,
    titre: string,
    v: Partial<typeof taches.$inferInsert> = {},
  ) => {
    const [l] = await withInstance(t.owner.db, instance.id, (tx) =>
      tx
        .insert(taches)
        .values({
          instanceId: instance.id,
          source: 'os',
          sourceId: titre,
          titre,
          canal: 'tache',
          type: 'tache',
          echeance: new Date('2027-01-12T11:00:00Z'),
          ...v,
        })
        .returning({ id: taches.id }),
    );
    return l!.id;
  };
  const tache = async (instance: Instance, id: string) => {
    const [l] = await withInstance(t.owner.db, instance.id, (tx) =>
      tx.select().from(taches).where(eq(taches.id, id)),
    );
    return l!;
  };

  beforeAll(async () => {
    t = await setupTestApp();
    const creerInstance = (slug: string, nom: string, type: 'propre' | 'mandat') =>
      createInstance(t.owner.db, { slug, nom, type });
    propre = await creerInstance('se-propre', 'Activité fictive', 'propre');
    mandat = await creerInstance('se-mandat', 'Mandat fictif', 'mandat');
    secretsDir = await mkdtemp(path.join(tmpdir(), 'simatis-selection-'));
    await writeGoogleAppSecret(secretsDir, 'GOCSPX-fictif');
    await writeFile(path.join(secretsDir, 'se-propre.google.json'), '{"refresh_token":"r"}');
    await withInstance(t.owner.db, propre.id, (tx) =>
      configureConnexion(tx, { kind: 'agenda', fournisseur: 'google-agenda', reglages: {} }),
    );
    app = Fastify();
    registerCockpitRoutes(app, {
      db: t.app.db,
      connexionDeps: { secretsDir, realWrites: false },
      googleFetch: (url) =>
        Promise.resolve(
          new Response(
            JSON.stringify(
              url.includes('oauth2') ? { access_token: 'jeton-fictif' } : { items: evenements },
            ),
          ),
        ),
      maintenant: () => horloge,
    });
    await app.ready();
  });
  afterAll(async () => {
    await app.close();
    await t.drop();
    await rm(secretsDir, { recursive: true, force: true });
  });
  beforeEach(async () => {
    horloge = DIX_HEURES;
    evenements = [];
    await t.owner.db.delete(cockpitJours);
    for (const i of [propre, mandat])
      await withInstance(t.owner.db, i.id, async (tx) => {
        await tx.delete(sujets).where(eq(sujets.instanceId, i.id));
        await tx.delete(taches).where(eq(taches.instanceId, i.id));
        await tx.delete(rendezVous).where(eq(rendezVous.instanceId, i.id));
        await tx.delete(propositions).where(eq(propositions.instanceId, i.id));
        await tx.delete(executions).where(eq(executions.instanceId, i.id));
      });
  });

  it('classe l’agenda du jour : créneau réservé, vrai rendez-vous, thème du moment', async () => {
    await creer(propre, 'Fond de dossier');
    await creer(propre, 'Relance fictive', { type: 'email', canal: 'email' });
    evenements = [
      evt('p', 'P - Mandat fictif x Simatis', JOUR, '2027-01-13'),
      evt('b', 'B - Marc - Commerce', '2027-01-12T08:00:00Z', '2027-01-12T11:00:00Z'),
      evt('v', 'V - Client fictif x Simatis', '2027-01-12T10:00:00Z', '2027-01-12T10:30:00Z'),
      evt('demain', 'Point de demain', '2027-01-13T10:00:00Z', '2027-01-13T10:30:00Z'),
    ];
    const s = await lire();
    expect(s.agenda.map((a) => [a.titre, a.reserve])).toEqual([
      ['B - Marc - Commerce', true],
      ['V - Client fictif x Simatis', false],
    ]);
    // Un vrai rendez-vous mène à sa fiche ; un créneau réservé n'en a pas.
    expect(s.agenda.map((a) => a.lien)).toEqual([null, '#/se-propre/fiche/rdv/v']);
    expect(s.off).toBe(false);
    expect(s.candidats[0]?.titre).toBe('Relance fictive');
    // Le créneau terminé, le thème ne joue plus.
    horloge = new Date('2027-01-12T14:00:00Z');
    expect((await lire()).candidats[0]?.titre).toBe('Fond de dossier');
  });

  it('un mail lié à l’affaire vise le contact de l’affaire ; minuit pile attend demain', async () => {
    const [contactId, opportuniteId] = await withInstance(t.owner.db, mandat.id, async (tx) => {
      const base = { instanceId: mandat.id, source: 'os' };
      const [c] = await tx
        .insert(contacts)
        .values({ ...base, sourceId: 'c-relance', nom: 'Camille Exemple' })
        .returning({ id: contacts.id });
      const [o] = await tx
        .insert(opportunites)
        .values({
          ...base,
          sourceId: 'o-relance',
          titre: 'Affaire fictive',
          etape: 'detection',
          contactId: c!.id,
        })
        .returning({ id: opportunites.id });
      return [c!.id, o!.id];
    });
    const mail = { type: 'email', canal: 'email' } as const;
    const aCocher = await creer(mandat, 'Par affaire', { ...mail, opportuniteId });
    await creer(mandat, 'Par contact', { ...mail, contactId });
    await creer(mandat, 'Demain', { ...mail, echeance: new Date('2027-01-12T23:00:00Z') });
    const { candidats } = await lire();
    expect(candidats.map((c) => [c.titre, c.mail, c.personne]).sort()).toEqual([
      ['Par affaire', 'relance', contactId],
      ['Par contact', 'relance', contactId],
    ]);
    // Une relance cochée compte comme activité de l'affaire.
    const deps = { secretsDir, realWrites: false };
    await marquerFait(t.app.db, mandat, aCocher, deps, DIX_HEURES);
    const [o] = await withInstance(t.owner.db, mandat.id, (tx) =>
      tx.select().from(opportunites).where(eq(opportunites.id, opportuniteId)),
    );
    expect(o?.derniereActivite).toEqual(DIX_HEURES);
  });

  describe('relances préparées par Claude', () => {
    const preparer = async (actif: boolean) => {
      const [camille, louis] = await withInstance(t.owner.db, mandat.id, async (tx) => {
        await configureConnexion(tx, { kind: 'messagerie', fournisseur: 'gmail', reglages: {} });
        await modifierRoutine(tx, 'quotidienne', { actif, params: { aRelire: 3 } });
        return tx
          .insert(contacts)
          .values(
            ['Camille Exemple', 'Louis Exemple'].map((nom, n) => ({
              instanceId: mandat.id,
              nom,
              email: `relance-${n}@exemple.test`,
            })),
          )
          .returning({ id: contacts.id });
      });
      const mail = { type: 'email', canal: 'email' } as const;
      await creer(mandat, 'Relancer Camille', { ...mail, contactId: camille!.id });
      const echeance = new Date('2027-01-12T14:00:00Z');
      const prete = await creer(mandat, 'Relancer Louis', {
        ...mail,
        contactId: louis!.id,
        echeance,
      });
      const contenu = { contactId: louis!.id, tacheIds: [prete], to: 'relance-1@exemple.test' };
      await withInstance(t.owner.db, mandat.id, (tx) =>
        tx.insert(propositions).values({
          instanceId: mandat.id,
          type: 'email.brouillon',
          auteur: 'Routine',
          niveau: 'L1',
          contenu,
        }),
      );
    };
    const lireMails = async () => {
      const { candidats, relances } = await lire();
      return { mails: candidats.map((c) => [c.titre, c.mail]), relances };
    };

    it('routine active : la relance prête devant, l’autre attend Claude', async () => {
      await preparer(true);
      expect(await lireMails()).toEqual({
        mails: [
          ['Relancer Louis', 'prete'],
          ['Relancer Camille', 'attendue'],
        ],
        relances: { 'se-mandat': { max: 3, preparation: null } },
      });
      await withInstance(t.owner.db, mandat.id, (tx) =>
        demanderExecution(tx, 'quotidienne', 'pilote'),
      );
      expect((await lire()).relances['se-mandat']).toEqual({ max: 3, preparation: 'demandee' });
    });

    it('routine en pause : ce qui est prêt se relit, le reste est à écrire', async () => {
      await preparer(false);
      expect(await lireMails()).toEqual({
        mails: [
          ['Relancer Louis', 'prete'],
          ['Relancer Camille', 'relance'],
        ],
        relances: {},
      });
    });

    it('messagerie débranchée : rien n’attend une préparation impossible', async () => {
      await preparer(true);
      await withInstance(t.owner.db, mandat.id, (tx) =>
        configureConnexion(tx, {
          kind: 'messagerie',
          fournisseur: 'gmail',
          etat: 'non_configuree',
        }),
      );
      expect((await lireMails()).mails).toContainEqual(['Relancer Camille', 'relance']);
    });

    it('routine en échec, ou Mac éteint : les relances reviennent dans la journée', async () => {
      await preparer(true);
      const id = await withInstance(t.owner.db, mandat.id, async (tx) => {
        const e = await demanderExecution(tx, 'quotidienne', 'planification');
        await tx.update(executions).set({ statut: 'echouee' }).where(eq(executions.id, e.id));
        return e.id;
      });
      const aEcrire = async () =>
        expect(await lireMails()).toEqual({
          mails: [
            ['Relancer Louis', 'prete'],
            ['Relancer Camille', 'relance'],
          ],
          relances: {},
        });
      await aEcrire();
      const demandee = (minutes: number) =>
        withInstance(t.owner.db, mandat.id, (tx) =>
          tx
            .update(executions)
            .set({ statut: 'demandee', updatedAt: new Date(Date.now() - minutes * 60_000) })
            .where(eq(executions.id, id)),
        );
      await demandee(30);
      await aEcrire();
      // Le Mac travaille sur un autre espace : la demande attend son tour.
      await t.owner.db.insert(postes).values({ nom: 'mac-essai', vuLe: new Date() });
      expect((await lire()).relances['se-mandat']).toEqual({ max: 3, preparation: 'demandee' });
      // Claude déconnecté ou à sa limite : personne ne sait quand son tour viendra.
      for (const claude of ['deconnecte', 'limite'] as const) {
        await t.owner.db.update(postes).set({ etat: { claude, depuis: new Date().toISOString() } });
        await aEcrire();
      }
      await t.owner.db.delete(postes);
      await demandee(1);
      expect((await lire()).relances['se-mandat']).toEqual({ max: 3, preparation: 'demandee' });
    });
  });

  it('ne coche pas la copie d’un autre CRM : elle se rouvrirait à la synchronisation', async () => {
    const id = await creer(mandat, 'Copie', { source: SOURCE_CRM_OS });
    const deps = { secretsDir, realWrites: false };
    await expect(marquerFait(t.app.db, mandat, id, deps)).rejects.toThrow();
    expect((await tache(mandat, id)).faitAt).toBeNull();
  });

  it('une seule carte en cours ; la précédente revient à faire', async () => {
    const a = await creer(propre, 'Première');
    const b = await creer(mandat, 'Seconde');
    const un = await appel('POST', 'jour/en-cours', { jour: JOUR, id: `tache:${a}` });
    expect(un.status).toBe(200);
    expect(un.body.selection.enCours).toMatchObject({
      titre: 'Première',
      depuis: DIX_HEURES.toISOString(),
    });
    expect(un.body.selection.candidats.map((c) => c.titre)).toEqual(['Seconde']);
    // Double clic : l'heure de début ne bouge pas.
    horloge = new Date('2027-01-12T09:05:00Z');
    const encore = await appel('POST', 'jour/en-cours', { jour: JOUR, id: `tache:${a}` });
    expect(encore.body.selection.enCours?.depuis).toBe(DIX_HEURES.toISOString());
    const deux = await appel('POST', 'jour/en-cours', { jour: JOUR, id: `tache:${b}` });
    expect(deux.body.selection.enCours?.titre).toBe('Seconde');
    expect(deux.body.selection.candidats.map((c) => c.titre)).toEqual(['Première']);
    const rien = await appel('POST', 'jour/en-cours', { jour: JOUR, id: null });
    expect(rien.body.selection.enCours).toBeNull();
  });

  it('refuse une carte inconnue et garde celle en cours ; une carte finie ailleurs en sort', async () => {
    const a = await creer(propre, 'Première');
    await appel('POST', 'jour/en-cours', { jour: JOUR, id: `tache:${a}` });
    const refus = await appel('POST', 'jour/en-cours', { jour: JOUR, id: 'tache:inconnue' });
    expect(refus.status).toBe(400);
    expect((await lire()).enCours?.titre).toBe('Première');
    await withInstance(t.owner.db, propre.id, (tx) =>
      tx.update(taches).set({ faitAt: DIX_HEURES }).where(eq(taches.id, a)),
    );
    const s = await lire();
    expect(s.enCours).toBeNull();
    expect(s.faits.map((f) => f.titre)).toEqual(['Première']);
  });

  it('range les faits du jour : tâches, sujets du pilote et séances, les plus récents d’abord', async () => {
    await creer(mandat, 'Faite', { faitAt: new Date('2027-01-12T07:30:00Z') });
    await creer(propre, 'Faite hier', { faitAt: new Date('2027-01-11T15:00:00Z') });
    const sujet = (titre: string, traitePar: string) =>
      withInstance(t.owner.db, propre.id, (tx) =>
        tx.insert(sujets).values({
          instanceId: propre.id,
          source: 'os',
          sourceId: titre,
          type: 'autre',
          titre,
          origine: 'os',
          statut: 'traite',
          traiteAt: new Date('2027-01-12T08:30:00Z'),
          traitePar,
        }),
      );
    await sujet('Sujet traité', 'pilote');
    await sujet('Sujet refermé seul', 'routine');
    await appel('POST', 'jour/seances/mails/fait', { jour: JOUR, fait: true });
    expect((await lire()).faits.map((f) => f.titre)).toEqual([
      'Mails de prospection',
      'Sujet traité',
      'Faite',
    ]);
  });

  it('change la durée d’une tâche HubSpot dans l’OS seul', async () => {
    const id = await creer(mandat, 'Tâche du CRM', { source: 'hubspot', sourceId: 'crm-9' });
    const demande = { jour: JOUR, slug: 'se-mandat', id };
    const { status, body } = await appel('POST', 'jour/duree', { ...demande, minutes: 45 });
    expect(status).toBe(200);
    expect(body.selection.candidats[0]).toMatchObject({ minutes: 45, estimee: false });
    const ligne = await tache(mandat, id);
    expect(ligne).toMatchObject({ dureeMinutes: 45, echeanceChoisie: false });
    expect(ligne.echeance?.toISOString()).toBe('2027-01-12T11:00:00.000Z');
    expect((await appel('POST', 'jour/duree', { ...demande, minutes: 2 })).status).toBe(400);
  });

  it('reporte un lot en sautant les jours off, et l’annulation rend la date d’origine', async () => {
    const a = await creer(propre, 'Une');
    const b = await creer(mandat, 'Deux', { source: 'hubspot', sourceId: 'crm-10' });
    evenements = [
      evt('off', 'Marc off', '2027-01-13', '2027-01-15'),
      evt('noel', 'Vacances scolaires fictives', '2027-01-12', '2027-01-20'),
    ];
    const avant = await lire();
    expect(avant.off).toBe(false);
    expect(avant.reporterAu).toBe('2027-01-15');
    const lot = [
      { slug: 'se-propre', id: a },
      { slug: 'se-mandat', id: b },
    ];
    const reporte = await appel('POST', 'jour/reporter', { jour: JOUR, taches: lot });
    expect(reporte.body.selection.candidats).toEqual([]);
    expect(await tache(mandat, b)).toMatchObject({
      echeance: new Date('2027-01-15T11:00:00Z'),
      echeanceChoisie: true,
    });
    const annule = await appel('POST', 'jour/reporter/annuler', {
      jour: JOUR,
      taches: lot.map((x) => ({ ...x, echeance: '2027-01-12T11:00:00.000Z', choisie: false })),
    });
    expect(annule.body.selection.candidats).toHaveLength(2);
    expect(await tache(mandat, b)).toMatchObject({
      echeance: new Date('2027-01-12T11:00:00Z'),
      echeanceChoisie: false,
    });
    expect((await lire('2027-01-13')).off).toBe(true);
  });

  it('compte les rendez-vous créés dans l’OS ; l’heure de leur copie Google l’emporte', async () => {
    const os = (instance: Instance, eventId: string, v: Partial<typeof rendezVous.$inferInsert>) =>
      withInstance(t.owner.db, instance.id, (tx) =>
        tx.insert(rendezVous).values({
          instanceId: instance.id,
          eventId,
          titre: eventId,
          debut: new Date('2027-01-12T10:00:00Z'),
          fin: new Date('2027-01-12T11:00:00Z'),
          statut: 'rdv',
          ...v,
        }),
      );
    await os(propre, 'os:sans-copie', {});
    await os(mandat, 'os:deplace', {});
    await os(propre, 'os:ecarte', { statut: 'ignore' });
    await os(propre, 'os:enregistrement', { source: SOURCE_RDV_LIBRE });
    await os(propre, 'os:hier', {
      debut: new Date('2027-01-11T10:00:00Z'),
      fin: new Date('2027-01-11T11:00:00Z'),
    });
    evenements = [
      {
        ...evt('g1', 'Copie déplacée', '2027-01-12T14:00:00Z', '2027-01-12T15:00:00Z'),
        extendedProperties: { private: { simatisOs: 'os:deplace' } },
      },
      {
        ...evt('g2', 'Déclinée', '2027-01-12T12:00:00Z', '2027-01-12T13:00:00Z'),
        attendees: [{ email: 'moi@exemple.test', self: true, responseStatus: 'declined' }],
      },
    ];
    // La fiche s'ouvre dans l'espace qui porte le rendez-vous, même lu dans Google.
    expect((await lire()).agenda.map((a) => [a.titre, a.debut, a.lien])).toEqual([
      ['os:sans-copie', '2027-01-12T10:00:00.000Z', '#/se-propre/fiche/rdv/os%3Asans-copie'],
      ['Copie déplacée', '2027-01-12T14:00:00.000Z', '#/se-mandat/fiche/rdv/os%3Adeplace'],
    ]);
  });

  it('une tâche à heure fixe garde son heure au report, changement d’heure compris', async () => {
    // Vendredi 26 mars 2027, 9 h (UTC+1) ; le lundi 29, Paris est à UTC+2.
    const id = await creer(propre, 'À neuf heures', {
      avecHeure: true,
      echeance: new Date('2027-03-26T08:00:00Z'),
    });
    horloge = new Date('2027-03-26T07:00:00Z');
    const r = await appel('POST', 'jour/reporter', {
      jour: '2027-03-26',
      taches: [{ slug: 'se-propre', id }],
    });
    expect(r.status).toBe(200);
    expect((await tache(propre, id)).echeance?.toISOString()).toBe('2027-03-29T07:00:00.000Z');
  });

  it('laisse à l’Inbox les propositions à valider', async () => {
    await withInstance(t.owner.db, propre.id, (tx) =>
      tx.insert(sujets).values(
        (['autre', 'a_valider'] as const).map((type) => ({
          instanceId: propre.id,
          cle: `essai:${type}`,
          titre: `Sujet ${type}`,
          type,
          origine: 'os' as const,
        })),
      ),
    );
    expect((await lire()).candidats.map((c) => c.titre)).toEqual(['Sujet autre']);
  });

  it('dit ce qui attend dans l’Inbox, dans tout le périmètre, comme son compteur', async () => {
    const deposer = (i: Instance, lignes: Partial<typeof sujets.$inferInsert>[]) =>
      withInstance(t.owner.db, i.id, (tx) =>
        tx.insert(sujets).values(
          lignes.map((l, n) => ({
            instanceId: i.id,
            cle: `attente:${n}`,
            titre: `Entrée ${n}`,
            type: 'autre' as const,
            origine: 'os' as const,
            ...l,
          })),
        ),
      );
    const tri = {
      etat: 'propose' as const,
      decision: 'classer' as const,
      raison: 'Fictif',
      proposeLe: DIX_HEURES.toISOString(),
      doublonDe: null,
      echeance: null,
    };
    await deposer(propre, [
      { type: 'compte_rendu', origine: 'os' },
      { type: 'compte_rendu', origine: 'agenda', tri },
      { type: 'mail_a_repondre', origine: 'linkedin', tri: { ...tri, etat: 'acquitte' } },
      { type: 'a_valider' },
      { statut: 'traite' },
      // Mise en attente : elle ne compte plus jusqu'à son retour.
      { revientLe: new Date(Date.now() + 86_400_000) },
      { type: 'autre', revientLe: new Date(Date.now() - 86_400_000) },
    ]);
    await deposer(mandat, [{ type: 'autre', origine: 'test-vma' }, { type: 'compte_rendu' }]);
    const { attente } = (await appel('GET', `jour?jour=${JOUR}`)).body;
    expect(attente.inbox).toEqual({
      n: await compterInbox(t.app.db, propre),
      natures: { visio: 2, compte_rendu: 1, linkedin: 1, a_valider: 1, test: 1, autre: 1 },
      proposees: 1,
    });
    expect(attente.inbox.n).toBe(7);
  });

  it('nomme ceux qui attendent une réponse dans la boîte du pilote, une fois chacun', async () => {
    const boite = async (i: Instance, lignes: [string, string | null, boolean][]) =>
      withInstance(t.owner.db, i.id, async (tx) => {
        const [b] = await tx
          .insert(mailBoites)
          .values({ instanceId: i.id, adresse: `${i.slug}@exemple.test` })
          .returning({ id: mailBoites.id });
        await tx.insert(mailConversations).values(
          lignes.map(([adresse, nom, attendReponse], n) => ({
            instanceId: i.id,
            boiteId: b!.id,
            cleFil: `fil-${n}`,
            interlocuteurs: [{ adresse, nom }],
            enBoite: true,
            attendReponse,
            dernierAt: new Date(DIX_HEURES.getTime() - n * 3_600_000),
          })),
        );
      });
    await boite(propre, [
      ['camille@exemple.test', 'Camille Exemple', true],
      ['louis@exemple.test', null, true],
      ['camille@exemple.test', 'Camille Exemple', true],
      ['nadia@exemple.test', 'Nadia Exemple', false],
      ['paul@exemple.test', 'Paul Exemple', true],
      ['rose@exemple.test', 'Rose Exemple', true],
    ]);
    await boite(mandat, [['autre@exemple.test', 'Autre Exemple', true]]);
    const { attente } = (await appel('GET', `jour?jour=${JOUR}`)).body;
    expect(attente.mails).toEqual({
      n: 5,
      noms: ['Camille Exemple', 'louis@exemple.test', 'Paul Exemple'],
    });
  });

  it('une tâche de devis ouvre le dernier brouillon de son affaire, jamais un devis parti', async () => {
    const affaire = async (statuts: ('brouillon' | 'transmis')[]) =>
      withInstance(t.owner.db, mandat.id, async (tx) => {
        const base = { instanceId: mandat.id };
        const [o] = await tx
          .insert(opportunites)
          .values({ ...base, titre: 'Affaire au devis', etape: 'detection' })
          .returning({ id: opportunites.id });
        const lignes = [];
        for (const [n, statut] of statuts.entries())
          lignes.push(
            ...(await tx
              .insert(devis)
              .values({
                ...base,
                opportuniteId: o!.id,
                numero: `${o!.id}-${n}`,
                statut,
                createdAt: new Date(DIX_HEURES.getTime() + n * 1000),
              })
              .returning({ id: devis.id })),
          );
        return { id: o!.id, devis: lignes.map((l) => l.id) };
      });
    const avec = await affaire(['brouillon', 'brouillon', 'transmis']);
    const parti = await affaire(['transmis']);
    await creer(mandat, 'Devis à finir', { opportuniteId: avec.id });
    await creer(mandat, 'Devis parti', { opportuniteId: parti.id });
    const lus = new Map((await lire()).candidats.map((c) => [c.titre, c.ecran]));
    expect(lus.get('Devis à finir')).toBe(`#/se-mandat/devis/ouvrir/${avec.devis[1]}`);
    expect(lus.get('Devis parti')).toBeUndefined();
  });

  it('report d’un lot : tout ou rien', async () => {
    const a = await creer(propre, 'Une');
    const r = await appel('POST', 'jour/reporter', {
      jour: JOUR,
      taches: [
        { slug: 'se-propre', id: a },
        { slug: 'se-mandat', id: '00000000-0000-4000-8000-000000000000' },
      ],
    });
    expect(r.status).toBe(400);
    expect((await tache(propre, a)).echeance?.toISOString()).toBe('2027-01-12T11:00:00.000Z');
  });

  it('ne mène à une campagne que si son mail attend une relecture', async () => {
    const mail = async (
      titre: string,
      etat: 'pret' | 'a_verifier' | 'a_rediger' | 'ecarte',
      statut: 'relecture' | 'redaction' = 'relecture',
    ) => {
      const tacheId = await creer(mandat, titre, { canal: 'email', type: 'email' });
      return withInstance(t.owner.db, mandat.id, async (tx) => {
        const [c] = await tx
          .insert(prospectionCampagnes)
          .values({ instanceId: mandat.id, mode: 'froid', statut, reglage: reglageParDefaut() })
          .returning();
        await tx.insert(prospectionBrouillons).values({
          instanceId: mandat.id,
          campagneId: c!.id,
          tacheId,
          contactNom: titre,
          contactEmail: 'fictif@exemple.test',
          etat,
        });
        return c!.id;
      });
    };
    const pret = await mail('prêt', 'pret');
    const aVerifier = await mail('à vérifier', 'a_verifier');
    await mail('à rédiger', 'a_rediger');
    await mail('écarté', 'ecarte');
    await mail('en rédaction', 'pret', 'redaction');
    const lus = new Map((await lire()).candidats.map((c) => [c.titre, c]));
    expect(lus.get('prêt')).toMatchObject({
      mail: 'campagne',
      ecran: `#/se-mandat/prospection/ouvrir/${pret}`,
    });
    expect(lus.get('à vérifier')).toMatchObject({ mail: 'campagne', campagne: aVerifier });
    for (const titre of ['à rédiger', 'écarté', 'en rédaction'])
      expect(lus.get(titre)).toMatchObject({ mail: 'autre' });
  });
});
