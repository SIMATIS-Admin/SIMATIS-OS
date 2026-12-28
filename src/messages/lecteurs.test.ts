import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { FastifyInstance } from 'fastify';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { messageFictif } from '../../test/message-fictif.js';
import { buildApp } from '../app.js';
import { boitesDeInstance } from '../crm/mails.js';
import { contacts, entreprises } from '../crm/schema.js';
import { withInstance } from '../db/context.js';
import { lecteurDeFil } from '../inbox/contenu.js';
import type { Instance } from '../instances/schema.js';
import { createInstance } from '../instances/service.js';
import { createToken } from '../mcp/tokens.js';
import { rapprocherInstance } from '../prospection/rapprochement.js';
import { prospectionOccurrences } from '../prospection/schema.js';
import { rangerMessages, recalculer } from './copie.js';
import { boiteDe, creerBoite } from './passage.js';

const MOI = 'moi@exemple.example';
const JOUR = 86_400_000;
const ilYA = (jours: number) => new Date(Date.now() - jours * JOUR);

// Aucun secret n'est posé : la moindre lecture directe échoue. Ce qui répond vient de la copie.
describe('Ce qui lisait la messagerie lit la copie', () => {
  let t: TestApp;
  let siege: Instance;
  let app: FastifyInstance;
  let client: Client;
  let secretsDir: string;
  let contactId: string;

  const deps = () => ({ secretsDir, realWrites: false });
  const dans = <T>(fn: Parameters<typeof withInstance<T>>[2]) =>
    withInstance(t.app.db, siege.id, fn);
  const outil = async (name: string, args: Record<string, unknown> = {}) => {
    const r = (await client.callTool({ name, arguments: args })) as {
      isError?: boolean;
      content: { text: string }[];
    };
    const texte = r.content[0]?.text ?? '';
    if (r.isError) throw new Error(texte);
    return JSON.parse(texte) as Record<string, unknown>[];
  };
  const brancher = (fournisseur: string) =>
    t.owner.pool.query(
      `insert into connexions (instance_id, kind, fournisseur, etat) values ($1, 'messagerie', $2, 'ok')
       on conflict (instance_id, kind) do update set fournisseur = $2`,
      [siege.id, fournisseur],
    );

  beforeAll(async () => {
    t = await setupTestApp();
    siege = await createInstance(t.owner.db, { slug: 'siege', nom: 'Siège', type: 'propre' });
    secretsDir = await mkdtemp(path.join(tmpdir(), 'lecteurs-'));
    app = buildApp({
      pool: t.app.pool,
      db: t.app.db,
      version: 'test',
      lectureRole: t.lectureRole,
      secretsDir,
    });
    const base = await app.listen({ host: '127.0.0.1', port: 0 });
    const { token } = await createToken(t.owner.db, {
      nom: 'lecteurs',
      portee: 'instance',
      instanceSlug: 'siege',
    });
    client = new Client({ name: 'test', version: '0' });
    await client.connect(
      new StreamableHTTPClientTransport(new URL('/mcp', base), {
        requestInit: { headers: { Authorization: `Bearer ${token}` } },
      }),
    );
    contactId = await dans(async (tx) => {
      const [e] = await tx
        .insert(entreprises)
        .values({ instanceId: siege.id, nom: 'Acme fictive', domaine: 'acme.example' })
        .returning({ id: entreprises.id });
      const [c] = await tx
        .insert(contacts)
        .values({
          instanceId: siege.id,
          nom: 'Paul Fictif',
          email: 'paul@acme.example',
          entrepriseId: e!.id,
        })
        .returning({ id: contacts.id });
      return c!.id;
    });
  });
  afterAll(async () => {
    await client.close();
    await app.close();
    await t.drop();
    await rm(secretsDir, { recursive: true, force: true });
  });
  beforeEach(async () => {
    await t.owner.pool.query('delete from mail_boites');
    await rm(path.join(secretsDir, 'siege.lecture2.json'), { force: true });
    await brancher('gmail');
    await creerBoite(t.app.db, siege, MOI);
    await t.owner.pool.query('update mail_boites set copie_finie_at = now(), releve_at = now()');
    await dans(async (tx) => {
      const boite = (await boiteDe(tx))!;
      await recalculer(
        tx,
        boite,
        await rangerMessages(
          tx,
          boite,
          [
            messageFictif('recu', { cleFil: 'f1', recuLe: ilYA(5) }),
            messageFictif('b', {
              cleFil: 'f2',
              emplacements: ['brouillons'],
              de: { nom: 'Moi', adresse: MOI },
              a: [{ nom: null, adresse: 'paul@acme.example' }],
              recuLe: ilYA(6),
            }),
          ],
          new Date(),
        ),
      );
    });
  });

  it('les fiches', async () => {
    const [boite, ...reste] = await boitesDeInstance(t.app.db, siege, deps());
    expect(reste).toEqual([]);
    expect(await boite!.historique('paul@acme.example', { mois: 12 })).toMatchObject([
      { id: 'recu', threadId: 'f1' },
    ]);
  });

  it('l’Inbox garde le texte entier du mail à répondre', async () => {
    expect(await dans(async (tx) => (await lecteurDeFil(tx, siege, secretsDir))!('f1'))).toBe(
      'Texte recu',
    );
  });

  it('les outils des routines', async () => {
    expect(await outil('mails_sans_reponse')).toMatchObject([
      { threadId: 'f1', lien: '#/siege/messages/fil/f1' },
    ]);
    expect(await outil('brouillons_en_attente')).toMatchObject([{ draftId: 'b' }]);
    expect(await outil('historique_contact', { contactId })).toMatchObject([{ id: 'recu' }]);
    // Le lien vers l'OS se dépose tel quel.
    expect(
      await outil('deposer_sujet', {
        type: 'mail_a_repondre',
        titre: 'Mail fictif',
        origine: 'messagerie',
        cle: 'gmail:f1',
        lien: '#/siege/messages/fil/f1',
      }),
    ).toMatchObject({ statut: 'cree' });
  });

  it('le constat des relances envoyées', async () => {
    await dans(async (tx) => {
      const boite = (await boiteDe(tx))!;
      await tx.insert(prospectionOccurrences).values({
        instanceId: siege.id,
        mode: 'relance',
        contactId,
        contactNom: 'Paul Fictif',
        theme: 'Relance fictive',
        etat: 'brouillon',
        createdAt: ilYA(2),
      });
      const parti = messageFictif('parti', {
        de: { nom: 'Moi', adresse: MOI },
        a: [{ nom: null, adresse: 'paul@acme.example' }],
        emplacements: ['envoyes'],
        recuLe: ilYA(1),
      });
      await recalculer(tx, boite, await rangerMessages(tx, boite, [parti], new Date()));
    });
    expect(await rapprocherInstance(t.app.db, siege, deps())).toBe(1);
  });

  it('sans copie utilisable, lit la boîte comme avant', async () => {
    await t.owner.pool.query('update mail_boites set copie_finie_at = null');
    const [boite] = await boitesDeInstance(t.app.db, siege, deps());
    await expect(boite!.historique('paul@acme.example', { mois: 12 })).rejects.toThrow(
      'Messagerie non configurée',
    );
  });

  it('la seconde boîte reste lue quand la première est chez Infomaniak', async () => {
    await brancher('infomaniak');
    await t.owner.pool.query(`update mail_boites set fournisseur = 'infomaniak'`);
    expect(await boitesDeInstance(t.app.db, siege, deps())).toHaveLength(1);
    await writeFile(
      path.join(secretsDir, 'siege.lecture2.json'),
      JSON.stringify({ refresh_token: 'fictif' }),
    );
    expect(await boitesDeInstance(t.app.db, siege, deps())).toHaveLength(2);
  });

  it('mène d’un fil à sa conversation', async () => {
    const aller = (cle: string) =>
      app.inject({ url: `/api/i/siege/mails/fil?cle=${encodeURIComponent(cle)}` });
    const { rows } = await t.owner.pool.query<{ id: string }>(
      `select id from mail_conversations where cle_fil = 'f1'`,
    );
    expect((await aller('f1')).json()).toEqual({ id: rows[0]!.id });
    const absent = await aller('parti-ailleurs');
    expect(absent.statusCode).toBe(404);
    expect(absent.json()).toEqual({ error: 'Ce mail n’est plus dans votre boîte.' });
  });
});
