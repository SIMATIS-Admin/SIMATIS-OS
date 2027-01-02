import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { buildApp } from '../app.js';
import { googleTokenPath } from '../secrets.js';
import type { Instance } from '../instances/schema.js';
import { createInstance } from '../instances/service.js';
import type { EtatBoite } from './routes.js';

const TEMOIN = 'Contenu confidentiel fictif';
const MOI = 'moi@exemple.example';
const b64 = (texte: string) => Buffer.from(texte).toString('base64url');
// La copie continue après la réponse : une machine chargée y met plus que la seconde d'usage.
const attendre = (verifier: () => unknown) => vi.waitFor(verifier, { timeout: 20_000 });

describe('Routes de la copie des mails', () => {
  let t: TestApp;
  let app: ReturnType<typeof buildApp>;
  let secretsDir: string;
  let siege: Instance;
  let mandat: Instance;
  let journal: string[];
  let google: (chemin: string) => Response | object | undefined;
  let methodes: string[];

  const messages = ['m1', 'm2'];
  const boiteGmail = (chemin: string): object | undefined => {
    if (chemin === '/profile') return { emailAddress: MOI, messagesTotal: 2, historyId: '7' };
    if (chemin === '/settings/sendAs') return { sendAs: [] };
    if (chemin === '/labels') return { labels: [] };
    if (chemin === '/history') return { historyId: '7' };
    if (chemin === '/messages') return { messages: messages.map((id) => ({ id })) };
    const id = chemin.replace('/messages/', '');
    if (messages.includes(id))
      return {
        id,
        threadId: `f-${id}`,
        internalDate: '1790000000000',
        labelIds: ['INBOX'],
        snippet: TEMOIN,
        payload: {
          mimeType: 'text/plain',
          headers: [
            { name: 'From', value: 'Paul <paul@acme.example>' },
            { name: 'Subject', value: TEMOIN },
          ],
          body: { data: b64(TEMOIN) },
        },
      };
    return undefined;
  };
  const appeler = (
    method: 'GET' | 'POST' | 'DELETE',
    suite: string,
    slug = 'siege',
    payload?: object,
  ) =>
    app.inject({ method, url: `/api/i/${slug}/mails/${suite}`, ...(payload ? { payload } : {}) });
  const etat = async (slug = 'siege') => (await appeler('GET', 'etat', slug)).json<EtatBoite>();
  const brancher = async (fournisseur = 'gmail', statut = 'ok', instance = siege) =>
    t.owner.pool.query(
      `insert into connexions (instance_id, kind, fournisseur, etat) values ($1, 'messagerie', $2, $3)
       on conflict (instance_id, kind) do update set fournisseur = $2, etat = $3`,
      [instance.id, fournisseur, statut],
    );

  beforeAll(async () => {
    t = await setupTestApp();
    siege = await createInstance(t.owner.db, { slug: 'siege', nom: 'Siège', type: 'propre' });
    mandat = await createInstance(t.owner.db, { slug: 'mandat', nom: 'Mandat', type: 'mandat' });
    await createInstance(t.owner.db, { slug: 'demo', nom: 'Démo', type: 'prospect' });
    secretsDir = await mkdtemp(path.join(tmpdir(), 'simatis-copie-mails-'));
    for (const slug of ['siege', 'mandat'])
      await writeFile(
        googleTokenPath(secretsDir, slug),
        JSON.stringify({ refresh_token: 'fictif' }),
      );
    await writeFile(path.join(secretsDir, 'google-client.json'), JSON.stringify({ secret: 's' }));
    app = buildApp({
      pool: t.app.pool,
      db: t.app.db,
      version: 'test',
      secretsDir,
      logger: {
        level: 'trace',
        stream: { write: (ligne: string) => void journal.push(ligne) },
      },
      googleFetch: (url, init) => {
        if (url.startsWith('https://oauth2.googleapis.com/'))
          return Promise.resolve(new Response(JSON.stringify({ access_token: 'at' })));
        methodes.push(init.method ?? 'GET');
        const r = google(new URL(url).pathname.replace('/gmail/v1/users/me', ''));
        if (r instanceof Response) return Promise.resolve(r);
        return Promise.resolve(new Response(JSON.stringify(r ?? {}), { status: r ? 200 : 404 }));
      },
    });
  });
  beforeEach(async () => {
    journal = [];
    methodes = [];
    google = boiteGmail;
    await t.owner.pool.query('delete from mail_boites');
    await t.owner.pool.query('delete from connexions');
  });
  afterAll(async () => {
    await app.close();
    await t.drop();
    await rm(secretsDir, { recursive: true, force: true });
  });

  it('dit pourquoi la copie n’est pas possible', async () => {
    expect(await etat()).toEqual({ etat: 'indisponible', raison: 'connexion' });
    expect(await etat('mandat')).toEqual({ etat: 'indisponible', raison: 'connexion' });
    expect(await etat('demo')).toEqual({ etat: 'indisponible', raison: 'espace' });
    expect((await appeler('POST', 'boite')).statusCode).toBe(409);
    expect((await appeler('POST', 'boite', 'demo', { accord: true })).statusCode).toBe(409);
    await brancher('imap');
    expect(await etat()).toEqual({ etat: 'indisponible', raison: 'connexion' });
    expect((await appeler('GET', 'etat', 'inconnu')).statusCode).toBe(404);
  });

  it('propose de copier la boîte branchée, puis la copie', async () => {
    await brancher();
    expect(await etat()).toEqual({ etat: 'a_copier', adresse: MOI, accord: false });
    const r = await appeler('POST', 'boite');
    expect(r.statusCode).toBe(201);
    expect(r.json<EtatBoite>()).toMatchObject({ adresse: MOI });
    await attendre(async () =>
      expect(await etat()).toMatchObject({
        etat: 'a_jour',
        adresse: MOI,
        copies: 2,
        total: 2,
        erreur: null,
        aReconnecter: false,
        releveLe: expect.any(String) as string,
      }),
    );
    // Lecture seule : aucun appel n'écrit chez Google.
    expect(new Set(methodes)).toEqual(new Set(['GET']));
  });

  it('distingue un accès refusé d’une boîte absente', async () => {
    await brancher();
    await rm(googleTokenPath(secretsDir, 'siege'));
    try {
      expect(await etat()).toEqual({
        etat: 'indisponible',
        raison: 'refus',
        detail: 'Google demande de reconnecter votre boîte dans Paramètres > Connexions.',
      });
    } finally {
      await writeFile(
        googleTokenPath(secretsDir, 'siege'),
        JSON.stringify({ refresh_token: 'fictif' }),
      );
    }
  });

  it('ne copie la boîte d’un client qu’avec son accord, et le note', async () => {
    await brancher('gmail', 'ok', mandat);
    expect(await etat('mandat')).toEqual({ etat: 'a_copier', adresse: MOI, accord: true });
    for (const corps of [undefined, {}, { accord: false }]) {
      const r = await appeler('POST', 'boite', 'mandat', corps);
      expect(r.statusCode).toBe(409);
      expect(r.json()).toEqual({ error: 'Confirmez d’abord l’accord de ce client.' });
    }
    expect((await t.owner.pool.query('select 1 from mail_boites')).rows).toEqual([]);
    expect((await appeler('POST', 'boite', 'mandat', { accord: true })).statusCode).toBe(201);
    await attendre(async () =>
      expect(await etat('mandat')).toMatchObject({ etat: 'a_jour', copies: 2, envoisReels: false }),
    );
    const { rows } = await t.owner.pool.query<{ action: string }>(
      'select action from journal where instance_id = $1',
      [mandat.id],
    );
    expect(rows.map((r) => r.action)).toContain(
      'Copie de la boîte mail commencée, accord du client confirmé',
    );
    // Rien n'entre dans la boîte de l'autre espace.
    const page = await app.inject({ method: 'GET', url: '/api/i/siege/mails?boite=siege' });
    expect(page.json()).toEqual({ revenues: [], aRepondre: [], lignes: [], suite: null });
  });

  it('refuse de mêler une seconde boîte à la première', async () => {
    await brancher();
    await appeler('POST', 'boite');
    google = (c) =>
      c === '/profile'
        ? { emailAddress: 'autre@exemple.example', messagesTotal: 2, historyId: '7' }
        : boiteGmail(c);
    const r = await appeler('POST', 'boite');
    expect(r.statusCode).toBe(409);
    expect(r.json<{ error: string }>().error).toContain(MOI);
    expect((await t.owner.pool.query('select adresse from mail_boites')).rows).toEqual([
      { adresse: MOI },
    ]);
  });

  it('dit combien de mails n’ont pas pu être copiés', async () => {
    await brancher();
    google = (c) => (c === '/messages/m2' ? new Response('{}', { status: 400 }) : boiteGmail(c));
    await appeler('POST', 'boite');
    await attendre(async () =>
      expect(await etat()).toMatchObject({ etat: 'a_jour', copies: 1, nonCopies: 1 }),
    );
  });

  it('n’écrit pas dans le journal ce qui est cherché', async () => {
    await app.inject({ method: 'GET', url: '/api/i/siege/mails?q=confidentiel' });
    expect(journal.join('')).toContain('/api/i/siege/mails');
    expect(journal.join('')).not.toContain('confidentiel');
  });

  it('propose encore de copier quand Google ne répond pas', async () => {
    await brancher();
    google = () => new Response('{}', { status: 503 });
    expect(await etat()).toEqual({ etat: 'a_copier', adresse: null, accord: false });
    const r = await appeler('POST', 'boite');
    expect(r.statusCode).toBe(502);
    expect(r.json()).toEqual({ error: 'Gmail ne répond pas.' });
  });

  it('garde lisible une boîte débranchée, à reconnecter', async () => {
    await brancher();
    await appeler('POST', 'boite');
    await attendre(async () => expect(await etat()).toMatchObject({ copies: 2 }));
    await brancher('gmail', 'non_configuree');
    expect(await etat()).toMatchObject({ copies: 2, aReconnecter: true });
  });

  it('actualise à la demande, sans attendre l’heure du prochain essai', async () => {
    await brancher();
    expect((await appeler('POST', 'actualiser')).statusCode).toBe(409);
    await appeler('POST', 'boite');
    await attendre(async () => expect(await etat()).toMatchObject({ etat: 'a_jour' }));
    google = () => new Response('{}', { status: 503 });
    // « À jour » s'écrit un peu avant la fin du passage : une demande faite entre les deux le rejoint.
    await attendre(async () =>
      expect((await appeler('POST', 'actualiser')).json<EtatBoite>()).toMatchObject({
        erreur: 'Gmail ne répond pas.',
      }),
    );
    google = boiteGmail;
    expect((await appeler('POST', 'actualiser')).json<EtatBoite>()).toMatchObject({ erreur: null });
  });

  it('efface toute la copie sans toucher à la connexion', async () => {
    await brancher();
    await appeler('POST', 'boite');
    await attendre(async () => expect(await etat()).toMatchObject({ copies: 2 }));
    expect((await appeler('DELETE', 'boite')).statusCode).toBe(204);
    const { rows: tables } = await t.owner.pool.query<{ tablename: string }>(
      "select tablename from pg_tables where tablename like 'mail\\_%'",
    );
    expect(tables).toHaveLength(13);
    for (const { tablename } of tables) {
      const { rows } = await t.owner.pool.query(`select count(*)::int as n from ${tablename}`);
      expect([tablename, rows[0]]).toEqual([tablename, { n: 0 }]);
    }
    expect((await t.owner.pool.query('select fournisseur, etat from connexions')).rows).toEqual([
      { fournisseur: 'gmail', etat: 'ok' },
    ]);
    expect(await etat()).toEqual({ etat: 'a_copier', adresse: MOI, accord: false });
  });

  it('ne laisse rien d’un mail dans les réponses d’erreur ni dans le journal', async () => {
    await brancher();
    google = (c) =>
      c.startsWith('/messages/')
        ? new Response(JSON.stringify({ error: { message: `${TEMOIN} paul@acme.example` } }), {
            status: 503,
          })
        : boiteGmail(c);
    const r = await appeler('POST', 'boite');
    await attendre(async () =>
      expect(await etat()).toMatchObject({ erreur: 'Gmail ne répond pas.' }),
    );
    await attendre(() => expect(journal.join('')).toContain('Gmail ne répond pas.'));
    const tout = `${r.body} ${JSON.stringify(await etat())} ${journal.join('')}`;
    expect(tout).not.toContain(TEMOIN);
    expect(tout).not.toContain('paul@acme.example');
  });
});
