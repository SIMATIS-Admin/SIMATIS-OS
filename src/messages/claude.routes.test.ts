import Fastify, { type FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { messageFictif } from '../../test/message-fictif.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { createInstance } from '../instances/service.js';
import { registerClaudeMailRoutes, registerClaudeMailRunnerRoutes } from './claude.routes.js';
import type { DemandeMail } from './claude.js';
import { rangerMessages, recalculer } from './copie.js';
import { boiteDe, creerBoite } from './passage.js';
import { listerRedactions } from './redaction.js';
import { mailConversations } from './schema.js';

describe('Claude dans les mails : routes', () => {
  let t: TestApp;
  let app: FastifyInstance;
  let siege: Instance;
  let autre: Instance;
  let conversation: string;
  let ouvert = true;

  const dans = <T>(fn: Parameters<typeof withInstance<T>>[2]) =>
    withInstance(t.app.db, siege.id, fn);
  const pilote = (
    method: 'GET' | 'POST' | 'DELETE',
    suite = '',
    payload?: object,
    slug = 'siege',
  ) =>
    app.inject({
      method,
      url: `/api/i/${slug}/mails/conversations/${conversation}/claude${suite}`,
      ...(payload ? { payload } : {}),
    });
  const attente = async () =>
    (await app.inject({ url: '/api/runner/mails-reponses' })).json<DemandeMail[]>();
  const rendre = (payload: object) =>
    app.inject({ method: 'POST', url: '/api/runner/mails-reponses', payload });

  beforeAll(async () => {
    t = await setupTestApp();
    siege = await createInstance(t.owner.db, { slug: 'siege', nom: 'Siège', type: 'propre' });
    autre = await createInstance(t.owner.db, { slug: 'autre', nom: 'Autre', type: 'mandat' });
    app = Fastify();
    registerClaudeMailRoutes(app, { db: t.app.db });
    registerClaudeMailRunnerRoutes(app, {
      db: t.app.db,
      auth: async (_request, reply) => {
        if (!ouvert) await reply.code(401).send({ error: 'Jeton invalide' });
        return ouvert;
      },
    });
  });
  afterAll(async () => {
    await app.close();
    await t.drop();
  });
  beforeEach(async () => {
    ouvert = true;
    await t.owner.pool.query('delete from mail_boites');
    await creerBoite(t.app.db, siege, 'moi@exemple.example');
    await dans(async (tx) => {
      const b = (await boiteDe(tx))!;
      await recalculer(tx, b, await rangerMessages(tx, b, [messageFictif('m1')], new Date()));
    });
    const { rows } = await t.owner.pool.query<{ id: string }>('select id from mail_conversations');
    conversation = rows[0]!.id;
  });

  it('demande, réponse de l’exécuteur, brouillon posé', async () => {
    expect((await pilote('GET')).json()).toEqual({ claude: null });
    const demandee = await pilote('POST', '', { consigne: ' Dis oui ' });
    expect(demandee.json()).toMatchObject({ claude: { enCours: true, consigne: 'Dis oui' } });
    expect((await pilote('POST', '', { consigne: 'Encore' })).statusCode).toBe(409);
    const [d] = await attente();
    expect(d).toMatchObject({ instance: 'siege', conversation, consigne: 'Dis oui' });
    const rendu = await rendre({
      instance: 'siege',
      conversation,
      demandeLe: d!.demandeLe,
      mot: 'Voilà.',
      reponse: 'Bonjour',
    });
    expect(rendu.json()).toEqual({ ok: true });
    expect(await dans(listerRedactions)).toMatchObject([{ corps: '<p>Bonjour</p>', claude: true }]);
    expect(await attente()).toEqual([]);
    // Rien à reprendre : il n'y avait pas de texte avant.
    expect((await pilote('POST', '/avant')).statusCode).toBe(409);
    expect((await pilote('GET')).json()).toMatchObject({
      claude: { enCours: false, mot: 'Voilà.' },
    });
    expect((await pilote('DELETE')).json()).toEqual({ claude: null });
  });

  it('sert aussi la boîte d’un mandat, chacun la sienne', async () => {
    await creerBoite(t.app.db, autre, 'moi@client.example');
    const sienne = await withInstance(t.app.db, autre.id, async (tx) => {
      const b = (await boiteDe(tx))!;
      await recalculer(tx, b, await rangerMessages(tx, b, [messageFictif('c1')], new Date()));
      return (await tx.select({ id: mailConversations.id }).from(mailConversations))[0]!.id;
    });
    await pilote('POST', '', { consigne: 'Chez moi' });
    const demander = await app.inject({
      method: 'POST',
      url: `/api/i/autre/mails/conversations/${sienne}/claude`,
      payload: { consigne: 'Chez lui' },
    });
    expect(demander.statusCode).toBe(200);
    expect((await attente()).map((d) => [d.instance, d.conversation, d.consigne]).sort()).toEqual([
      ['autre', sienne, 'Chez lui'],
      ['siege', conversation, 'Chez moi'],
    ]);
  });

  it('ne plus attendre n’efface pas une réponse déjà là', async () => {
    await pilote('POST', '', { consigne: 'Oui' });
    expect((await pilote('DELETE', '?attente=1')).json()).toEqual({ claude: null });
    expect(await attente()).toEqual([]);
    await pilote('POST', '', { consigne: 'Oui' });
    const [d] = await attente();
    await rendre({ instance: 'siege', conversation, demandeLe: d!.demandeLe, mot: 'Voilà.' });
    expect((await pilote('DELETE', '?attente=1')).json()).toMatchObject({
      claude: { enCours: false, mot: 'Voilà.' },
    });
    expect((await pilote('GET')).json()).toMatchObject({ claude: { mot: 'Voilà.' } });
  });

  it('accepte un texte que la base refuserait tel quel', async () => {
    await pilote('POST', '', { consigne: 'Dis oui' });
    const [d] = await attente();
    const { instance, demandeLe } = d!;
    const rendu = { mot: 'Voi\u0000là', reponse: 'Bonjour\u0000 Paul' };
    expect((await rendre({ instance, conversation, demandeLe, ...rendu })).json()).toEqual({
      ok: true,
    });
    expect((await pilote('GET')).json()).toMatchObject({ claude: { mot: 'Voilà' } });
    expect(await dans(listerRedactions)).toMatchObject([{ corps: '<p>Bonjour Paul</p>' }]);
  });

  it('refuse une demande vide, une autre instance, un exécuteur inconnu', async () => {
    expect((await pilote('POST', '', { consigne: '  ' })).statusCode).toBe(400);
    expect((await pilote('POST', '', { consigne: 'Oui' }, 'autre')).statusCode).toBe(404);
    expect((await pilote('POST', '', { consigne: 'Oui' }, 'absente')).statusCode).toBe(404);
    ouvert = false;
    expect((await app.inject({ url: '/api/runner/mails-reponses' })).statusCode).toBe(401);
    expect((await rendre({ instance: 'siege' })).statusCode).toBe(401);
    ouvert = true;
    expect((await rendre({ instance: 'siege' })).statusCode).toBe(400);
  });

  it('un retour inutilisable devient un échec que le pilote voit', async () => {
    await pilote('POST', '', { consigne: 'Oui' });
    const [d] = await attente();
    const base = { instance: 'siege', conversation, demandeLe: d!.demandeLe };
    expect((await rendre(base)).statusCode).toBe(400);
    expect((await rendre({ ...base, erreur: 'Rien reçu.' })).json()).toEqual({ ok: true });
    const { rows } = await t.owner.pool.query('select erreur from mail_demandes');
    expect(rows).toEqual([{ erreur: 'Rien reçu.' }]);
  });
});
