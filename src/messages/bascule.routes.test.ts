import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { FausseBoite } from '../../test/fausse-boite.js';
import { messageFictif } from '../../test/message-fictif.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { createInstance } from '../instances/service.js';
import { rangerMessages, recalculer } from './copie.js';
import { boiteDe, creerBoite } from './passage.js';
import { registerMessagesRoutes, type EtatBoite } from './routes.js';

const MOI = 'moi@exemple.example';
type Copiee = Extract<EtatBoite, { copies: number }>;

describe('Routes de la bascule et des originaux', () => {
  let t: TestApp;
  let app: FastifyInstance;
  let siege: Instance;
  let source: FausseBoite;
  let mx: () => Promise<string[]>;
  let ouvertures: number;
  let mailsDir: string;

  const lignes = async <T extends object>(requete: string, valeurs: unknown[] = []) =>
    (await t.owner.pool.query<T>(requete, valeurs)).rows;
  const etat = async () => (await app.inject('/api/i/siege/mails/etat')).json<Copiee>();
  const basculer = (payload: object = {}, slug = 'siege') =>
    app.inject({ method: 'POST', url: `/api/i/${slug}/mails/bascule`, payload });
  const brancher = (fournisseur: string) =>
    lignes(
      `insert into connexions (instance_id, kind, fournisseur, etat) values ($1, 'messagerie', $2, 'ok')
       on conflict (instance_id, kind) do update set fournisseur = $2`,
      [siege.id, fournisseur],
    );

  beforeAll(async () => {
    t = await setupTestApp();
    siege = await createInstance(t.owner.db, { slug: 'siege', nom: 'Siège', type: 'propre' });
    await createInstance(t.owner.db, { slug: 'autre', nom: 'Autre', type: 'mandat' });
    mailsDir = await mkdtemp(path.join(tmpdir(), 'simatis-originaux-'));
    app = Fastify();
    registerMessagesRoutes(app, {
      db: t.app.db,
      ouvrir: () => {
        ouvertures += 1;
        return Promise.resolve(source);
      },
      realWrites: true,
      serveursDeReception: () => mx(),
      mailsDir,
    });
  });
  beforeEach(async () => {
    source = new FausseBoite();
    source.fournisseur = 'infomaniak';
    source.panne = null;
    mx = () => Promise.resolve(['mta-gw.infomaniak.ch']);
    ouvertures = 0;
    await lignes('delete from mail_boites');
    await creerBoite(t.app.db, siege, MOI);
    await withInstance(t.app.db, siege.id, async (tx) => {
      const b = (await boiteDe(tx))!;
      await recalculer(tx, b, await rangerMessages(tx, b, [messageFictif('g1')], new Date()));
    });
    await lignes(`update mail_boites set copie_finie_at = now(), releve_at = now(), repere = '1',
      erreur = 'Cette copie vient d’un autre fournisseur.', a_reconnecter = true`);
    await brancher('infomaniak');
  });
  afterAll(async () => {
    await app.close();
    await t.drop();
    await rm(mailsDir, { recursive: true, force: true });
  });

  it('la propose quand la même adresse est branchée chez Infomaniak, sans parler de panne', async () => {
    expect(await etat()).toMatchObject({
      etat: 'a_jour',
      bascule: { etat: 'possible' },
      erreur: null,
      aReconnecter: false,
    });
  });

  it('dit quelle autre adresse est branchée', async () => {
    source.adresse = 'autre@exemple.example';
    expect((await etat()).bascule).toEqual({
      etat: 'autre_adresse',
      adresse: 'autre@exemple.example',
    });
    const r = await basculer();
    expect(r.statusCode).toBe(409);
    expect(r.json<{ error: string }>().error).toContain('autre@exemple.example');
  });

  it('n’en parle pas chez Gmail, et n’y ouvre pas la messagerie à chaque minute', async () => {
    await brancher('gmail');
    expect((await etat()).bascule).toBeNull();
    expect(ouvertures).toBe(0);
    source.fournisseur = 'gmail';
    expect((await basculer()).statusCode).toBe(409);
    expect((await lignes('select fournisseur from mail_boites'))[0]).toEqual({
      fournisseur: 'gmail',
    });
  });

  it('un clic : la bascule commence, et un second clic ne la recommence pas', async () => {
    source.panne = null;
    const r = await basculer();
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json<Copiee>().bascule).toEqual({ etat: 'en_cours', vus: 0 });
    const debut = await lignes('select bascule_at from mail_boites');
    expect((await basculer()).statusCode).toBe(200);
    expect(await lignes('select bascule_at from mail_boites')).toEqual(debut);
  });

  it('pendant, dit combien de mails sont déjà vus là-bas', async () => {
    await lignes(`update mail_boites set fournisseur = 'infomaniak', bascule_at = now()`);
    await lignes(
      `insert into mail_dossiers (instance_id, boite_id, chemin, nom, usage)
       select instance_id, id, c, c, 'libelle' from mail_boites, unnest('{A,B}'::text[]) c`,
    );
    await lignes(
      `insert into mail_exemplaires (instance_id, boite_id, dossier_id, uid, cle, lu, suivi, recu_le, version)
       select instance_id, boite_id, id, n, 'k' || n, true, false, now(), 1
       from mail_dossiers, generate_series(1, 3) n`,
    );
    expect((await etat()).bascule).toEqual({ etat: 'en_cours', vus: 3 });
  });

  it('après, dit ce qu’elle a retrouvé', async () => {
    const bilan = { retrouves: 11980, gardes: 23, ranges: 4, le: '2026-12-28T12:00:00.000Z' };
    await lignes(`update mail_boites set fournisseur = 'infomaniak', bascule_bilan = $1`, [bilan]);
    expect((await etat()).bascule).toEqual({ etat: 'finie', ...bilan });
  });

  it('si les nouveaux mails arrivent encore ailleurs, demande confirmation', async () => {
    mx = () => Promise.resolve(['aspmx.l.google.com', 'alt1.aspmx.l.google.com']);
    const r = await basculer();
    expect(r.statusCode).toBe(409);
    expect(r.json()).toEqual({
      error: 'Vos nouveaux mails n’arrivent pas encore chez Infomaniak.',
      code: 'reception',
    });
    expect((await etat()).bascule).toEqual({ etat: 'possible' });
    expect((await basculer({ quandMeme: true })).statusCode).toBe(200);
  });

  it('sans réponse sur la réception, ne retient pas la bascule', async () => {
    mx = () => Promise.reject(new Error('ENOTFOUND'));
    expect((await basculer()).statusCode).toBe(200);
  });

  it('refuse un autre espace, et une boîte jamais copiée', async () => {
    expect((await basculer({}, 'autre')).statusCode).toBe(409);
    await lignes('delete from mail_boites');
    expect((await basculer()).statusCode).toBe(409);
  });

  it('une panne d’Infomaniak se dit, et la bascule reste en cours', async () => {
    const { SourceIndisponible } = await import('./types.js');
    source.panne = new SourceIndisponible('Infomaniak ne répond pas.', false);
    expect((await basculer()).statusCode).toBe(200);
    await vi.waitFor(
      async () =>
        expect(await etat()).toMatchObject({
          erreur: 'Infomaniak ne répond pas.',
          bascule: { etat: 'en_cours' },
        }),
      { timeout: 20_000 },
    );
  });

  it('dit combien d’originaux manquent, et combien de mails n’existent qu’ici', async () => {
    expect(await etat()).toMatchObject({ sansOriginal: 1, seulIci: 0 });
    await lignes('update mail_messages set seul_ici = true');
    expect(await etat()).toMatchObject({ sansOriginal: 0, seulIci: 1 });
  });

  it('effacer la copie efface aussi les originaux de cette boîte', async () => {
    const [{ id } = { id: '' }] = await lignes<{ id: string }>('select id from mail_boites');
    for (const boite of [id, 'autre']) {
      await mkdir(path.join(mailsDir, boite), { recursive: true });
      await writeFile(path.join(mailsDir, boite, 'a.eml.gz'), 'x');
    }
    const r = await app.inject({ method: 'DELETE', url: '/api/i/siege/mails/boite' });
    expect(r.statusCode).toBe(204);
    expect(await readdir(mailsDir)).toEqual(['autre']);
  });

  it('la pièce d’un mail resté chez Gmail dit pourquoi elle manque', async () => {
    await lignes(`update mail_messages set seul_ici = true`);
    const [p] = await lignes<{ id: string }>(
      `insert into mail_pieces (instance_id, message_id, cle, nom, type, taille)
       select instance_id, id, '1', 'plan.pdf', 'application/pdf', 3 from mail_messages returning id`,
    );
    const r = await app.inject(`/api/i/siege/mails/pieces/${p!.id}`);
    expect(r.statusCode).toBe(404);
    expect(r.json<{ error: string }>().error).toBe(
      'Cette pièce est restée chez Gmail : l’OS n’a pas gardé l’original de ce mail.',
    );
  });
});
