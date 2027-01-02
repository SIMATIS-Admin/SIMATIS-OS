import Fastify, { type FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { FausseBoite } from '../../test/fausse-boite.js';
import { messageFictif } from '../../test/message-fictif.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { createInstance } from '../instances/service.js';
import { rangerLibelles, rangerMessages, recalculer } from './copie.js';
import { boiteDe, creerBoite } from './passage.js';
import { mailConversations } from './schema.js';
import { pageReunie, type PageReunie } from './reunir.js';
import { registerMessagesRoutes } from './routes.js';
import type { LibelleLu, MessageLu } from './types.js';

const JOUR = 86_400_000;
const MAINTENANT = new Date(Date.UTC(2026, 11, 28, 9));
const aMoi = (slug: string) => ({ nom: 'Moi', adresse: `moi@${slug}.example` });
const ilYA = (jours: number) => new Date(MAINTENANT.getTime() - jours * JOUR);

describe('Mails de plusieurs boîtes', () => {
  let t: TestApp;
  let app: FastifyInstance;
  let siege: Instance;
  let acme: Instance;
  let borea: Instance;
  let demo: Instance;

  const ranger = (i: Instance, lus: MessageLu[], libelles: LibelleLu[] = []) =>
    withInstance(t.app.db, i.id, async (tx) => {
      const boite = (await boiteDe(tx))!;
      await rangerLibelles(tx, boite, libelles);
      await recalculer(tx, boite, await rangerMessages(tx, boite, lus, MAINTENANT));
    });
  const page = (
    i: Instance,
    o: Partial<Parameters<typeof pageReunie>[2]> = {},
  ): Promise<PageReunie | null> =>
    pageReunie(t.app.db, i, { vue: 'boite', filtre: 'tous', ...o }, MAINTENANT);
  const dit = (lignes: { boite: string; objet: string | null }[] = []) =>
    lignes.map((l) => `${l.boite} ${l.objet}`);
  const lire = (slug: string, suite: string) =>
    app.inject({ method: 'GET', url: `/api/i/${slug}/mails${suite}` });

  beforeAll(async () => {
    t = await setupTestApp();
    const creer = (slug: string, nom: string, type: Instance['type'], couleur?: string) =>
      createInstance(t.owner.db, { slug, nom, type, config: couleur ? { couleur } : {} });
    siege = await creer('siege', 'Siège', 'propre');
    acme = await creer('acme', 'Acme', 'mandat', '#123456');
    borea = await creer('borea', 'Boréa', 'mandat');
    demo = await creer('demo', 'Démo', 'prospect');
    app = Fastify();
    registerMessagesRoutes(app, {
      db: t.app.db,
      ouvrir: () => Promise.resolve(new FausseBoite()),
      realWrites: true,
    });
  });
  beforeEach(async () => {
    await t.owner.pool.query('delete from mail_boites');
    await creerBoite(t.app.db, siege, 'moi@siege.example');
    await creerBoite(t.app.db, acme, 'moi@acme.example');
  });
  afterAll(async () => {
    await app.close();
    await t.drop();
  });

  const auto = { automatique: true };
  it('réunit dans Mon activité les boîtes des mandats, chaque ligne avec la sienne', async () => {
    await ranger(siege, [
      messageFictif('s1', { objet: 's1', recuLe: ilYA(1), ...auto }),
      messageFictif('s2', { objet: 's2', recuLe: ilYA(3), ...auto }),
      messageFictif('s3', { objet: 's3', recuLe: ilYA(4), a: [aMoi('siege')] }),
    ]);
    await ranger(acme, [
      messageFictif('a1', { objet: 'a1', recuLe: ilYA(2), ...auto }),
      messageFictif('a2', { objet: 'a2', recuLe: ilYA(2.5), a: [aMoi('acme')] }),
    ]);
    const p = (await page(siege))!;
    expect(dit(p.aRepondre)).toEqual(['acme a2', 'siege s3']);
    expect(dit(p.lignes)).toEqual(['siege s1', 'acme a1', 'siege s2']);
    expect(p.suite).toBeNull();
  });

  it('ne montre dans un mandat que sa boîte, même en demandant une autre', async () => {
    await creerBoite(t.app.db, borea, 'moi@borea.example');
    for (const i of [siege, acme, borea])
      await ranger(i, [messageFictif(i.slug, { objet: 'secret', ...auto })]);
    expect(dit((await page(acme))!.lignes)).toEqual(['acme secret']);
    expect(dit((await page(acme, { q: 'secret' }))!.lignes)).toEqual(['acme secret']);
    for (const boite of ['siege', 'borea', 'inconnue'])
      expect(await page(acme, { boite })).toBeNull();
    expect(await page(siege, { boite: demo.slug })).toBeNull();
    expect((await lire('acme', '?boite=borea')).statusCode).toBe(404);
    expect((await lire('acme', '/autres-boites')).json()).toEqual([]);
  });

  it('ne montre que la boîte choisie, libellé compris', async () => {
    const libelle = { cle: 'L', nom: 'Projets', fond: null, encre: null };
    await ranger(siege, [messageFictif('s', { objet: 's', ...auto })]);
    await ranger(acme, [messageFictif('a', { objet: 'a', libelles: ['L'], ...auto })], [libelle]);
    const choisie = (await page(siege, { boite: 'acme' }))!;
    expect(dit(choisie.lignes)).toEqual(['acme a']);
    const vue = `l:${choisie.lignes[0]!.libelles[0]!}` as const;
    expect(dit((await page(siege, { vue, boite: 'acme' }))!.lignes)).toEqual(['acme a']);
    expect(dit((await page(siege, { vue, boite: 'siege' }))!.lignes)).toEqual([]);
  });

  it('pagine sans trou ni doublon, même à la même seconde dans deux boîtes', async () => {
    // Quatre mails par minute, deux dans chaque boîte : les fins de page tombent à date égale.
    const serie = (nom: string) =>
      Array.from({ length: 70 }, (_, n) =>
        messageFictif(`${nom}${n}`, {
          objet: `${nom}${n}`,
          recuLe: new Date(ilYA(5).getTime() + Math.floor(n / 2) * 60_000),
          ...auto,
        }),
      );
    await ranger(siege, serie('s'));
    await ranger(acme, serie('a'));
    const vues: PageReunie['lignes'] = [];
    const tailles: number[] = [];
    let suite: string | undefined;
    do {
      const p: PageReunie = (await page(siege, { suite }))!;
      vues.push(...p.lignes);
      tailles.push(p.lignes.length);
      suite = p.suite ?? undefined;
    } while (suite);
    expect(tailles).toEqual([50, 50, 40]);
    expect(new Set(vues.map((l) => l.id)).size).toBe(140);
    const dates = vues.map((l) => l.dernierLe);
    expect(dates).toEqual([...dates].sort().reverse());
  });

  it('range les mails en attente par date de retour, ceux qui sont revenus à l’envers', async () => {
    const attendre = (i: Instance, jours: number) =>
      withInstance(t.app.db, i.id, (tx) =>
        tx.update(mailConversations).set({ attenteJusqua: ilYA(jours) }),
      );
    await ranger(siege, [messageFictif('s', { objet: 's', recuLe: ilYA(9) })]);
    await ranger(acme, [messageFictif('a', { objet: 'a', recuLe: ilYA(1) })]);
    await attendre(siege, -2);
    await attendre(acme, -5);
    expect(dit((await page(siege, { vue: 'attente' }))!.lignes)).toEqual(['siege s', 'acme a']);
    await attendre(siege, 1);
    await attendre(acme, 3);
    expect(dit((await page(siege))!.revenues)).toEqual(['siege s', 'acme a']);
  });

  it('donne à Mon activité l’état et les compteurs des autres boîtes copiées', async () => {
    await ranger(acme, [messageFictif('a', { objet: 'a' })]);
    const boites = (await lire('siege', '/autres-boites')).json<Record<string, unknown>[]>();
    expect(boites).toEqual([
      expect.objectContaining({
        slug: 'acme',
        nom: 'Acme',
        couleur: '#123456',
        etat: expect.objectContaining({ adresse: 'moi@acme.example', copies: 1 }) as unknown,
        colonne: expect.objectContaining({ nonLus: 1 }) as unknown,
      }),
    ]);
  });
});
