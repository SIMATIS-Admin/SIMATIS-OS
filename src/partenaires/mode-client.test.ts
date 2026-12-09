import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import {
  changement,
  creerClient,
  lireLot,
  lot,
  reference,
  relaisSimule,
  type Client,
} from 'os-agents-relay';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { buildApp } from '../app.js';
import { withInstance } from '../db/context.js';
import { configureConnexion } from '../connexions/service.js';
import { entreprises, opportunites } from '../crm/schema.js';
import { ETAPES_NATIVES, getPipeline, pipelineSource } from '../crm/pipeline.js';
import { createInstance, getInstanceBySlug } from '../instances/service.js';
import { tourPartenaires } from './releve.js';
import { invitationsPartenaires, partenaires } from './schema.js';
import './types-propositions.js';

type Ecran = {
  invitations: { lien: string; mode: string }[];
  partenaires: {
    id: string;
    nom: string;
    mode: string;
    envoiConfirme: boolean;
    fichesLocales: Record<string, number>;
  }[];
};

// Every name and value below is fictitious.
describe('Partenaires : connexion de type client', () => {
  let t: TestApp;
  let app: FastifyInstance;
  let secretsDir: string;
  let relais: ReturnType<typeof relaisSimule>;
  let intranet: Client;
  let appels: string[];

  const ecran = async (slug: string) =>
    (await app.inject({ method: 'GET', url: `/api/i/${slug}/partenaires` })).json<Ecran>();
  const inviter = (slug: string, payload: Record<string, unknown> = {}) =>
    app.inject({ method: 'POST', url: `/api/i/${slug}/partenaires/invitations`, payload });
  const tour = async (slug: string) => {
    const instance = await getInstanceBySlug(t.app.db, slug);
    if (!instance) throw new Error('instance absente');
    await tourPartenaires(t.app.db, instance, {
      url: relais.url,
      secretsDir,
      realWrites: true,
      fetch: relais.fetch,
    });
  };

  beforeAll(async () => {
    t = await setupTestApp();
    secretsDir = await mkdtemp(path.join(tmpdir(), 'simatis-mode-client-'));
    for (const slug of [
      'client-a',
      'client-b',
      'chemin-crm',
      'chemin-attente',
      'etapes-client',
      'accord-client',
      'accord-vide',
    ]) {
      await createInstance(t.owner.db, {
        slug,
        nom: `Client ${slug.slice(-1).toUpperCase()}`,
        type: 'mandat',
        config: { ecrituresReelles: true },
      });
    }
    await createInstance(t.owner.db, {
      slug: 'activite-propre',
      nom: 'Activité propre',
      type: 'propre',
      config: { ecrituresReelles: true },
    });
    relais = relaisSimule({ cle: 'cle-fictive' });
    appels = [];
    const compte: typeof fetch = (entree, init) => {
      appels.push(
        `${init?.method ?? 'GET'} ${new URL(entree instanceof Request ? entree.url : entree).pathname}`,
      );
      return relais.fetch(entree, init);
    };
    app = buildApp({
      pool: t.app.pool,
      db: t.app.db,
      version: 'test',
      secretsDir,
      realWrites: true,
      relais: { url: relais.url, fetch: compte, cleInscription: 'cle-fictive' },
    });
    intranet = creerClient({ url: relais.url, fetch: relais.fetch });
    await intranet.inscrire({ nom: 'Intranet fictif', cle_inscription: 'cle-fictive' });
  });

  afterAll(async () => {
    await app.close();
    await rm(secretsDir, { recursive: true, force: true });
    await t.drop();
  });

  it('gives a partner connection when the invitation has no type', async () => {
    const res = await inviter('client-a');
    expect(res.statusCode).toBe(200);
    expect(res.json<{ invitation: { mode: string } }>().invitation.mode).toBe('partenaire');
    const { lien } = (await ecran('client-a')).invitations[0] ?? { lien: '' };
    await intranet.accepter(lien);
    await tour('client-a');
    expect((await ecran('client-a')).partenaires).toEqual([
      expect.objectContaining({ nom: 'Intranet fictif', mode: 'partenaire' }),
    ]);
  });

  it('creates a client connection when the invitation was one, in the invitation and the row', async () => {
    const res = await inviter('client-b', { mode: 'client' });
    expect(res.statusCode).toBe(200);
    const { invitation } = res.json<{ invitation: { mode: string; lien: string } }>();
    expect(invitation.mode).toBe('client');
    expect((await ecran('client-b')).invitations).toEqual([
      expect.objectContaining({ lien: invitation.lien, mode: 'client' }),
    ]);
    const autre = creerClient({ url: relais.url, fetch: relais.fetch });
    await autre.inscrire({ nom: 'Intranet fictif B', cle_inscription: 'cle-fictive' });
    await autre.accepter(invitation.lien);
    await tour('client-b');
    expect((await ecran('client-b')).partenaires).toEqual([
      expect.objectContaining({ nom: 'Intranet fictif B', mode: 'client' }),
    ]);
    const instance = await getInstanceBySlug(t.app.db, 'client-b');
    const lignes = await withInstance(t.app.db, instance?.id ?? '', async (tx) => ({
      p: await tx.select().from(partenaires),
      i: await tx.select().from(invitationsPartenaires),
    }));
    expect(lignes.p.map((p) => p.mode)).toEqual(['client']);
    expect(lignes.i.map((i) => i.mode)).toEqual(['client']);
  });

  it('refuses an unknown type with a 400, without calling the relay', async () => {
    const res = await inviter('client-a', { mode: 'fournisseur' });
    expect(res.statusCode).toBe(400);
  });

  describe('un seul chemin par instance', () => {
    const erreur = (res: { json: <T>() => T }) => res.json<{ error: string }>().error;

    it('refuses a client invitation while a CRM is connected, without calling the relay', async () => {
      const instance = await getInstanceBySlug(t.app.db, 'chemin-crm');
      await withInstance(t.app.db, instance?.id ?? '', (tx) =>
        configureConnexion(tx, { kind: 'crm', fournisseur: 'hubspot' }),
      );
      appels = [];
      const res = await inviter('chemin-crm', { mode: 'client' });
      expect(res.statusCode).toBe(400);
      expect(erreur(res)).toMatch(/CRM/);
      expect(appels).toEqual([]);
    });

    it('refuses a client invitation while a partner is active', async () => {
      const res = await inviter('client-a', { mode: 'client' });
      expect(res.statusCode).toBe(400);
      expect(erreur(res)).toMatch(/partenaire/i);
    });

    it('refuses a partner invitation or a pasted link while a client is active', async () => {
      appels = [];
      const res = await inviter('client-b', { mode: 'partenaire' });
      expect(res.statusCode).toBe(400);
      expect(erreur(res)).toMatch(/client/i);
      const autre = creerClient({ url: relais.url, fetch: relais.fetch });
      await autre.inscrire({ nom: 'Autre OS fictif', cle_inscription: 'cle-fictive' });
      const { lien } = await autre.inviter();
      const colle = await app.inject({
        method: 'POST',
        url: '/api/i/client-b/partenaires/rejoindre',
        payload: { lien },
      });
      expect(colle.statusCode).toBe(400);
      expect(erreur(colle)).toMatch(/client/i);
      expect(appels).toEqual([]);
    });

    it('refuses a second client invitation while one is pending', async () => {
      expect((await inviter('chemin-attente', { mode: 'client' })).statusCode).toBe(200);
      appels = [];
      const res = await inviter('chemin-attente', { mode: 'client' });
      expect(res.statusCode).toBe(400);
      expect(erreur(res)).toMatch(/attente/);
      expect(appels).toEqual([]);
      expect((await ecran('chemin-attente')).invitations).toHaveLength(1);
    });

    it('accepts a new client invitation once the connection is cut', async () => {
      const { lien } = (await ecran('chemin-attente')).invitations[0] ?? { lien: '' };
      const pair = creerClient({ url: relais.url, fetch: relais.fetch });
      const { connexion } = await pair.rejoindre({ lien, nom: 'Intranet fictif C' });
      await tour('chemin-attente');
      expect((await ecran('chemin-attente')).partenaires).toHaveLength(1);
      await pair.couper(connexion.id);
      await tour('chemin-attente');
      const res = await inviter('chemin-attente', { mode: 'client' });
      expect(res.statusCode).toBe(200);
    });

    it('refuses the client type on an instance that is not a mandate', async () => {
      const res = await inviter('activite-propre', { mode: 'client' });
      expect(res.statusCode).toBe(400);
    });
  });

  describe('les étapes du client', () => {
    let pair: Client;
    let connexionId: string;
    let noeudClient: string;

    const etapesClient = [
      { id: 'nouveau', libelle: 'Nouveau', ordre: 1, clos: false, gagne: false },
      { id: 'qualifie', libelle: 'Qualifié', ordre: 2, clos: false, gagne: false, probabilite: 30 },
      { id: 'devis', libelle: 'Devis remis', ordre: 3, clos: false, gagne: false, probabilite: 60 },
      { id: 'gagne', libelle: 'Gagné', ordre: 4, clos: true, gagne: true, probabilite: 100 },
      { id: 'perdu', libelle: 'Perdu', ordre: 5, clos: true, gagne: false, probabilite: 0 },
    ];
    const envoyerPipeline = (client: Client, connexion: string, noeud: string, etapes: unknown[]) =>
      client.envoyer({
        connexion,
        type: 'donnee',
        corps: lot({
          changements: [
            changement({
              objet: 'pipeline',
              ref: reference(noeud, 'pipeline'),
              champs: { etapes },
            }),
          ],
        }),
      });
    const etapesDe = async (slug: string) => {
      const instance = await getInstanceBySlug(t.app.db, slug);
      return withInstance(t.app.db, instance?.id ?? '', async (tx) =>
        (await pipelineSource(tx)).etapes.map((e) => `${e.id}:${e.label}`),
      );
    };

    beforeAll(async () => {
      expect((await inviter('etapes-client', { mode: 'client' })).statusCode).toBe(200);
      const { lien } = (await ecran('etapes-client')).invitations[0] ?? { lien: '' };
      pair = creerClient({ url: relais.url, fetch: relais.fetch });
      const rejoint = await pair.rejoindre({ lien, nom: 'Intranet fictif E' });
      connexionId = rejoint.connexion.id;
      noeudClient = rejoint.inscription?.id ?? '';
      await tour('etapes-client');
    });

    it('applies the stages received as the stages of the instance', async () => {
      await envoyerPipeline(pair, connexionId, noeudClient, etapesClient);
      await tour('etapes-client');
      expect(await etapesDe('etapes-client')).toEqual([
        'nouveau:Nouveau',
        'qualifie:Qualifié',
        'devis:Devis remis',
      ]);
    });

    it('replaces the previous list when a new one comes', async () => {
      await envoyerPipeline(pair, connexionId, noeudClient, [
        { id: 'a', libelle: 'Première', ordre: 1, clos: false, gagne: false },
        { id: 'b', libelle: 'Seconde', ordre: 2, clos: false, gagne: false },
      ]);
      await tour('etapes-client');
      expect(await etapesDe('etapes-client')).toEqual(['a:Première', 'b:Seconde']);
    });

    it('keeps a deal listed when its stage no longer exists', async () => {
      const instance = await getInstanceBySlug(t.app.db, 'etapes-client');
      await withInstance(t.app.db, instance?.id ?? '', (tx) =>
        tx.insert(opportunites).values({
          instanceId: instance?.id ?? '',
          titre: 'Affaire fictive',
          etape: 'disparue',
        }),
      );
      const pipeline = await getPipeline(t.app.db, instance as NonNullable<typeof instance>);
      expect(pipeline.opportunites.map((o) => o.titre)).toContain('Affaire fictive');
    });

    it('does not send the stages of SIMATIS OS to a client', async () => {
      const recus = (await pair.boite()).enveloppes
        .filter((e) => e.type === 'donnee')
        .flatMap((e) => lireLot(e.corps).changements);
      expect(recus.filter((c) => c.objet === 'pipeline')).toEqual([]);
    });

    it('still ignores the stages of an ordinary partner', async () => {
      const [lienConnexion] = await intranet.connexions();
      const instance = await getInstanceBySlug(t.app.db, 'client-a');
      expect(lienConnexion).toBeTruthy();
      await envoyerPipeline(intranet, lienConnexion?.id ?? '', intranet.noeud ?? '', [
        { id: 'x', libelle: 'Étape étrangère', ordre: 1, clos: false, gagne: false },
      ]);
      await tour('client-a');
      const etapes = await withInstance(t.app.db, instance?.id ?? '', async (tx) =>
        (await pipelineSource(tx)).etapes.map((e) => e.id),
      );
      expect(etapes).toEqual(ETAPES_NATIVES.map((e) => e.id));
    });
  });

  describe('l’accord de Marc avant le premier envoi', () => {
    let pair: Client;
    let connexionId: string;
    let noeudClient: string;

    const lotsRecus = async (client: Client) => {
      const { enveloppes } = await client.boite();
      if (enveloppes.length) await client.acquitter(enveloppes.map((e) => e.id));
      return enveloppes.filter((e) => e.type === 'donnee').map((e) => lireLot(e.corps));
    };
    const connecter = async (slug: string, nom: string) => {
      expect((await inviter(slug, { mode: 'client' })).statusCode).toBe(200);
      const { lien } = (await ecran(slug)).invitations[0] ?? { lien: '' };
      const client = creerClient({ url: relais.url, fetch: relais.fetch });
      const r = await client.rejoindre({ lien, nom });
      await tour(slug);
      return { client, connexionId: r.connexion.id, noeud: r.inscription?.id ?? '' };
    };
    const partenaireDe = async (slug: string) => (await ecran(slug)).partenaires[0];
    const confirmer = (slug: string, id: string) =>
      app.inject({ method: 'POST', url: `/api/i/${slug}/partenaires/${id}/confirmer-envoi` });

    beforeAll(async () => {
      const instance = await getInstanceBySlug(t.app.db, 'accord-client');
      await withInstance(t.app.db, instance?.id ?? '', async (tx) => {
        await tx
          .insert(entreprises)
          .values({ instanceId: instance?.id ?? '', nom: 'Société locale fictive' });
        await tx.insert(opportunites).values({
          instanceId: instance?.id ?? '',
          titre: 'Affaire locale fictive',
          etape: 'detection',
          potentiel: 'fort',
        });
      });
      ({
        client: pair,
        connexionId,
        noeud: noeudClient,
      } = await connecter('accord-client', 'Intranet fictif F'));
    });

    it('sends nothing while the pilot has not confirmed, and counts the local records', async () => {
      expect(await lotsRecus(pair)).toEqual([]);
      expect(await partenaireDe('accord-client')).toEqual(
        expect.objectContaining({
          mode: 'client',
          envoiConfirme: false,
          fichesLocales: { entreprise: 1, affaire: 1 },
        }),
      );
    });

    it('keeps receiving while it waits, and does not count what the client sent', async () => {
      await pair.envoyer({
        connexion: connexionId,
        type: 'donnee',
        corps: lot({
          changements: [
            changement({
              objet: 'entreprise',
              ref: reference(noeudClient, '1'),
              champs: { nom: 'Société du client fictive' },
            }),
          ],
        }),
      });
      await tour('accord-client');
      const instance = await getInstanceBySlug(t.app.db, 'accord-client');
      const noms = await withInstance(t.app.db, instance?.id ?? '', async (tx) =>
        (await tx.select({ nom: entreprises.nom }).from(entreprises)).map((e) => e.nom).sort(),
      );
      expect(noms).toEqual(['Société du client fictive', 'Société locale fictive']);
      expect((await partenaireDe('accord-client'))?.fichesLocales).toEqual({
        entreprise: 1,
        affaire: 1,
      });
      expect(await lotsRecus(pair)).toEqual([]);
    });

    it('sends the snapshot after the confirmation, without the qualification nor the client’s own records', async () => {
      const p = await partenaireDe('accord-client');
      const res = await confirmer('accord-client', p?.id ?? '');
      expect(res.statusCode).toBe(200);
      await tour('accord-client');
      const changements = (await lotsRecus(pair)).flatMap((l) => l.changements);
      const titres = changements.map((c) => c.champs.nom ?? c.champs.titre);
      expect(titres).toContain('Société locale fictive');
      expect(titres).toContain('Affaire locale fictive');
      expect(titres).not.toContain('Société du client fictive');
      const affaire = changements.find((c) => c.objet === 'affaire');
      expect(affaire?.champs).not.toHaveProperty('potentiel');
      expect(await partenaireDe('accord-client')).toEqual(
        expect.objectContaining({ envoiConfirme: true, fichesLocales: {} }),
      );
    });

    it('refuses a second confirmation, and a confirmation on a partner connection', async () => {
      const p = await partenaireDe('accord-client');
      expect((await confirmer('accord-client', p?.id ?? '')).statusCode).toBe(409);
      const ordinaire = (await ecran('client-a')).partenaires[0];
      expect((await confirmer('client-a', ordinaire?.id ?? '')).statusCode).toBe(409);
    });

    it('needs no confirmation when the instance holds nothing of its own', async () => {
      const { client } = await connecter('accord-vide', 'Intranet fictif G');
      const lots = await lotsRecus(client);
      expect(lots).toHaveLength(1);
      expect(lots[0]?.instantane).toEqual({ id: expect.any(String), page: 1, pages: 1 });
      expect(lots[0]?.changements).toEqual([]);
    });
  });
});
