import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { messageFictif } from '../../test/message-fictif.js';
import { buildApp } from '../app.js';
import { configureConnexion } from '../connexions/service.js';
import type { Tx } from '../db.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { createInstance } from '../instances/service.js';
import { createToken } from '../mcp/tokens.js';
import { demanderAClaude, demandesAClaude } from '../messages/claude.js';
import { rangerMessages, recalculer } from '../messages/copie.js';
import { boiteDe, creerBoite } from '../messages/passage.js';
import type { santeRoutines } from './sante.js';
import { executions, postes, type CleRoutine } from './schema.js';
import { demanderExecution, demarrerExecution, getExecution, noterEtape } from './service.js';

type Sante = Awaited<ReturnType<typeof santeRoutines>>;
const POSTE = { nom: 'mac-fictif', claude: '2.1', skills: ['alimenter-inbox'] };

describe('interface de l’exécuteur', () => {
  let t: TestApp;
  let app: FastifyInstance;
  let i: Instance;
  let headers: { authorization: string };

  const dans = <T>(fn: (tx: Tx) => Promise<T>) => withInstance(t.app.db, i.id, fn);
  const envoyer = (url: string, payload: object) =>
    app.inject({ method: 'POST', url: `/api/runner/${url}`, headers, payload });
  const demander = (cle: CleRoutine, par: string, ageMin = 0) =>
    dans(async (tx) => {
      const { id } = await demanderExecution(tx, cle, par);
      await tx
        .update(executions)
        .set({ createdAt: new Date(Date.now() - ageMin * 60_000) })
        .where(eq(executions.id, id));
      return id;
    });
  const prendre = async (cle: CleRoutine, ilYaMin: number) => {
    const id = await demander(cle, 'planification', ilYaMin);
    await dans(async (tx) => {
      await demarrerExecution(tx, id);
      await tx
        .update(executions)
        .set({ debut: new Date(Date.now() - ilYaMin * 60_000) })
        .where(eq(executions.id, id));
    });
    return id;
  };
  const lire = (id: string) => dans((tx) => getExecution(tx, id));
  const controle = async (id: string) => {
    const s = (
      await app.inject({ method: 'GET', url: '/api/i/mandat-a/routines/sante' })
    ).json<Sante>();
    return s.routines.find((r) => r.cle === 'inbox')?.controles.find((c) => c.id === id);
  };

  beforeAll(async () => {
    t = await setupTestApp();
    i = await createInstance(t.owner.db, { slug: 'mandat-a', nom: 'Mandat A', type: 'mandat' });
    const { token } = await createToken(t.owner.db, { nom: 'runner', portee: 'runner' });
    headers = { authorization: `Bearer ${token}` };
    app = buildApp({ pool: t.app.pool, db: t.app.db, version: 'test' });
  });
  afterAll(async () => {
    await app.close();
    await t.drop();
  });
  beforeEach(() => dans(async (tx) => void (await tx.delete(executions))));

  it('la demande du pilote passe devant, puis les plus anciennes', async () => {
    const recente = await demander('quotidienne', 'planification', 10);
    const pilote = await demander('hebdo', 'pilote');
    const ancienne = await demander('inbox', 'planification', 30);
    const res = await app.inject({ method: 'GET', url: '/api/runner/demandes', headers });
    expect(res.json<{ id: string }[]>().map((d) => d.id)).toEqual([pilote, ancienne, recente]);
  });

  it('dit quelles connexions manquent dans l’espace', async () => {
    await demander('inbox', 'pilote');
    const absentes = async () =>
      (await app.inject({ method: 'GET', url: '/api/runner/demandes', headers })).json<
        { absentes: string[] }[]
      >()[0]?.absentes;
    expect(await absentes()).toEqual(['messagerie', 'agenda']);
    await dans((tx) => configureConnexion(tx, { kind: 'messagerie', fournisseur: 'infomaniak' }));
    expect(await absentes()).toEqual(['agenda']);
  });

  it('le signe de vie ferme les exécutions que l’exécuteur n’a plus en main', async () => {
    const perdue = await prendre('inbox', 10);
    const enMain = await prendre('quotidienne', 10);
    expect((await envoyer('presence', { ...POSTE, enMain: [enMain] })).statusCode).toBe(200);
    expect(await lire(perdue)).toMatchObject({
      statut: 'echouee',
      rapport: { cause: 'interrompue' },
    });
    expect((await lire(enMain)).statut).toBe('en_cours');
  });

  it('n’écrit pas au journal la réponse à un mail, même en cas de panne', async () => {
    const siege = await createInstance(t.owner.db, {
      slug: 'siege',
      nom: 'Siège',
      type: 'propre',
    });
    await creerBoite(t.app.db, siege, 'moi@exemple.example');
    const [demande] = await withInstance(t.app.db, siege.id, async (tx) => {
      const boite = (await boiteDe(tx))!;
      const [id] = await rangerMessages(tx, boite, [messageFictif('m1')], new Date());
      await recalculer(tx, boite, [id!]);
      await demanderAClaude(tx, id!, 'Dis oui');
      return demandesAClaude(tx, siege);
    });
    // Une base qui refuse d'écrire cite tout ce qu'elle devait écrire.
    await t.owner.pool.query("alter table mail_redactions add constraint essai check (corps = '')");
    const lignes: string[] = [];
    const bavarde = buildApp({
      pool: t.app.pool,
      db: t.app.db,
      version: 'test',
      logger: { level: 'info', stream: { write: (l: string) => void lignes.push(l) } },
    });
    const { instance, conversation, demandeLe } = demande!;
    const panne = await bavarde.inject({
      method: 'POST',
      url: '/api/runner/mails-reponses',
      headers,
      payload: { instance, conversation, demandeLe, reponse: 'Une offre CONFIDENTIELLE' },
    });
    await bavarde.close();
    expect(panne.statusCode).toBe(500);
    expect(panne.body).not.toContain('CONFIDENTIELLE');
    expect(lignes.join('')).toContain('mail request failed');
    expect(lignes.join('')).not.toContain('CONFIDENTIELLE');
  });

  it('un ancien exécuteur, qui n’annonce rien, ne ferme rien', async () => {
    const id = await prendre('inbox', 10);
    expect((await envoyer('presence', POSTE)).statusCode).toBe(200);
    expect((await lire(id)).statut).toBe('en_cours');
  });

  it('fin : la cause est gardée, ou la demande reprend sa place', async () => {
    const arretee = await prendre('inbox', 1);
    await envoyer(`executions/${arretee}/fin`, {
      instance: 'mandat-a',
      erreur: 'Arrêt fictif',
      cause: 'interrompue',
    });
    expect((await lire(arretee)).rapport).toMatchObject({
      cause: 'interrompue',
      echec: ['Arrêt fictif'],
    });
    const remise = await prendre('quotidienne', 1);
    const res = await envoyer(`executions/${remise}/fin`, { instance: 'mandat-a', remettre: true });
    expect(res.json()).toEqual({ statut: 'demandee' });
    expect(await lire(remise)).toMatchObject({ statut: 'demandee', rapport: null });
  });

  describe('Claude s’arrête alors que des étapes sont faites', () => {
    const avecEtape = async () => {
      const id = await prendre('inbox', 1);
      await dans((tx) => noterEtape(tx, id, 'Lire les messages', 'fait'));
      return id;
    };

    it('sans rapport : la refaire pourrait doubler son travail, elle reste en échec', async () => {
      const id = await avecEtape();
      await envoyer(`executions/${id}/fin`, { instance: 'mandat-a' });
      const { statut, rapport } = await lire(id);
      expect(statut).toBe('echouee');
      expect(rapport).toMatchObject({ fait: ['Lire les messages'] });
      expect(rapport?.cause).toBeUndefined();
    });

    it('limite atteinte en route : un essai est compté, la trace des étapes reste', async () => {
      const id = await avecEtape();
      await envoyer(`executions/${id}/fin`, { instance: 'mandat-a', remettre: true });
      expect(await lire(id)).toMatchObject({
        statut: 'echouee',
        rapport: { cause: 'interrompue', fait: ['Lire les messages'] },
      });
    });
  });

  it('fin d’une exécution qui n’existe plus : refusée clairement, l’exécuteur n’insiste pas', async () => {
    const res = await envoyer(`executions/${crypto.randomUUID()}/fin`, { instance: 'mandat-a' });
    expect(res.statusCode).toBe(404);
  });

  it('une routine arrêtée sans rapport ni explication pourra être refaite', async () => {
    const id = await prendre('inbox', 1);
    await envoyer(`executions/${id}/fin`, { instance: 'mandat-a' });
    expect((await lire(id)).rapport).toMatchObject({ cause: 'arret' });
  });

  it('Claude déconnecté : la routine ne peut pas tourner, avec la date et le geste', async () => {
    const depuis = new Date(Date.now() - 3 * 3_600_000).toISOString();
    await envoyer('presence', { ...POSTE, etat: { claude: 'deconnecte', depuis } });
    expect(await controle('connexion-claude')).toMatchObject({
      etat: 'manque',
      action: 'reconnecter',
    });
    expect((await controle('connexion-claude'))?.detail).toMatch(/depuis 3 h/);
    await envoyer('presence', { ...POSTE, etat: { claude: 'limite', depuis } });
    expect((await controle('connexion-claude'))?.etat).toBe('attention');
    await envoyer('presence', { ...POSTE, etat: { claude: 'ok', depuis } });
    expect((await controle('connexion-claude'))?.etat).toBe('ok');
  });

  it('garde ce que l’exécuteur dit des notes qui ne partent pas', async () => {
    const depuis = new Date().toISOString();
    const notes = { raison: 'conflit', nombre: 2, depuis };
    const etat = { claude: 'ok', depuis };
    await envoyer('presence', { ...POSTE, etat: { ...etat, notes } });
    const lu = async () => (await t.owner.db.select().from(postes))[0]?.etat;
    expect(await lu()).toEqual({ ...etat, notes });
    await envoyer('presence', { ...POSTE, etat });
    expect(await lu()).toEqual(etat);
  });

  it('un dernier passage en échec se voit sur la routine, avec son motif', async () => {
    expect(await controle('dernier-passage')).toBeUndefined();
    const id = await prendre('inbox', 1);
    await envoyer(`executions/${id}/fin`, { instance: 'mandat-a', erreur: 'Arrêt fictif' });
    expect(await controle('dernier-passage')).toMatchObject({
      etat: 'attention',
      detail: 'Arrêt fictif',
    });
  });

  describe('reconnecter Claude à distance', () => {
    const presence = (etat?: object) =>
      envoyer('presence', { ...POSTE, ...(etat ? { etat } : {}) });
    const DECONNECTE = { claude: 'deconnecte', depuis: '2026-10-08T04:10:00.000Z' };
    const cliquer = () =>
      app.inject({ method: 'POST', url: '/api/i/mandat-a/routines/reconnecter', payload: {} });

    it('le clic part avec le signe de vie suivant, une seule fois', async () => {
      expect((await presence(DECONNECTE)).json()).toEqual({ ok: true, reconnecter: false });
      expect((await cliquer()).statusCode).toBe(200);
      expect((await presence(DECONNECTE)).json()).toEqual({ ok: true, reconnecter: true });
      expect((await presence(DECONNECTE)).json()).toEqual({ ok: true, reconnecter: false });
    });

    it('Mac muet, ou exécuteur trop ancien : le clic est refusé avec la raison', async () => {
      await presence();
      expect((await cliquer()).statusCode).toBe(409);
      await presence(DECONNECTE);
      await t.owner.db.update(postes).set({ vuLe: new Date(Date.now() - 10 * 60_000) });
      const refus = await cliquer();
      expect(refus.statusCode).toBe(409);
      expect(refus.json<{ error: string }>().error).toMatch(/Mac ne répond pas/);
    });

    it('le bilan du matin est lisible depuis l’écran', async () => {
      await presence(DECONNECTE);
      const res = await app.inject({ method: 'GET', url: '/api/i/mandat-a/routines/bilan' });
      expect(res.json()).toMatchObject({ blocage: { type: 'deconnecte' } });
    });
  });

  it('confie les recherches à Claude, et les refuse tout de suite quand il est mis de côté', async () => {
    const file = await app.inject({ method: 'GET', url: '/api/runner/codex', headers });
    expect(file.json()).toEqual({ travail: null, moteur: 'claude' });
    const engager = (claudeEngage: boolean) =>
      app.inject({ method: 'PUT', url: '/api/preferences/options', payload: { claudeEngage } });
    await engager(false);
    try {
      const refus = await app.inject({
        method: 'POST',
        url: '/api/i/mandat-a/base/recherche',
        payload: { consignes: 'PME fictives', nombre: 1 },
      });
      expect(refus.statusCode).toBeGreaterThanOrEqual(400);
      expect(refus.json<{ error: string }>().error).toContain('Claude n’est pas engagé');
    } finally {
      await engager(true);
    }
  });
});
