import { mkdtemp, readdir, readFile, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { FausseBoite } from '../../test/fausse-boite.js';
import { messageFictif } from '../../test/message-fictif.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { createInstance } from '../instances/service.js';
import { rangerMessages, recalculer } from './copie.js';
import {
  avecOriginaux,
  effacerOriginaux,
  garderOriginaux,
  menageOriginaux,
  startOriginaux,
  type Originaux,
} from './originaux.js';
import { boiteDe, creerBoite } from './passage.js';
import { SourceIndisponible, type MessageLu } from './types.js';

const MAINTENANT = new Date('2026-12-28T12:00:00Z');
const JOUR = 864e5;
const brut = (cle: string) =>
  Buffer.from(
    [
      'Content-Type: multipart/mixed; boundary=b',
      '',
      '--b',
      '',
      `Texte ${cle}`,
      '--b',
      'Content-Type: application/pdf',
      '',
      `plan de ${cle}`,
      '--b--',
    ].join('\r\n'),
  );

describe('Originaux des mails', () => {
  let t: TestApp;
  let siege: Instance;
  let dossier: string;
  let source: FausseBoite;
  let o: Originaux;

  const dans = <T>(fn: Parameters<typeof withInstance<T>>[2]) =>
    withInstance(t.app.db, siege.id, fn);
  const boite = async () => (await dans(boiteDe))!;
  const ranger = (...mails: MessageLu[]) =>
    dans(async (tx) => {
      const b = (await boiteDe(tx))!;
      await recalculer(tx, b, await rangerMessages(tx, b, mails, MAINTENANT));
      for (const m of mails) {
        source.recevoir(m);
        source.originaux.set(m.cle, brut(m.cle));
      }
    });
  const garder = (le = MAINTENANT) => garderOriginaux(t.app.db, siege, source, o, le);
  const fichiers = async () =>
    (await readdir(dossier, { recursive: true })).filter((f) => f.includes('.eml')).sort();
  const attendus = async () => {
    const b = await boite();
    const { rows } = await t.owner.pool.query<{ id: string }>(
      'select id from mail_messages where original_at is not null',
    );
    return rows.map(({ id }) => path.join(b.id, id.slice(0, 2), `${id}.eml.gz`)).sort();
  };
  const cles = async () =>
    (
      await t.owner.pool.query<{ cle: string }>(
        'select cle from mail_messages where original_at is not null order by recu_le desc',
      )
    ).rows.map((r) => r.cle);

  beforeAll(async () => {
    t = await setupTestApp();
    siege = await createInstance(t.owner.db, { slug: 'siege', nom: 'Siège', type: 'propre' });
  });
  beforeEach(async () => {
    dossier = await mkdtemp(path.join(tmpdir(), 'simatis-originaux-'));
    o = { dossier, parPassage: { gmail: 2, infomaniak: 3 } };
    source = new FausseBoite();
    await t.owner.pool.query('delete from mail_boites');
    await creerBoite(t.app.db, siege, 'moi@exemple.example');
  });
  afterAll(async () => {
    await t.drop();
    await rm(dossier, { recursive: true, force: true });
  });

  const jours = (n: number) => new Date(MAINTENANT.getTime() - n * JOUR);
  const cinq = () =>
    ranger(...[3, 1, 5, 2, 4].map((n) => messageFictif(`m${n}`, { recuLe: jours(n) })));

  it('garde un original par mail, les plus récents d’abord, quelques-uns à la fois', async () => {
    await cinq();
    expect(await garder()).toBe(2);
    expect(await cles()).toEqual(['m1', 'm2']);
    expect(await fichiers()).toEqual(await attendus());
    await garder();
    await garder();
    expect(await garder()).toBe(0);
    expect(await cles()).toEqual(['m1', 'm2', 'm3', 'm4', 'm5']);
    const [premier] = await fichiers();
    const contenu = gunzipSync(await readFile(path.join(dossier, premier!))).toString();
    expect(contenu).toMatch(/plan de m\d/);
  });

  it('un mail que le fournisseur ne rend pas ne retient pas les autres', async () => {
    await cinq();
    source.originaux.delete('m1');
    source.originaux.delete('m2');
    await garder();
    await garder();
    expect(await cles()).toEqual(['m3', 'm4']);
    source.originaux.set('m1', brut('m1'));
    await garder(new Date(MAINTENANT.getTime() + 2 * JOUR));
    expect(await cles()).toContain('m1');
  });

  it('ni les brouillons, ni ce que le fournisseur n’a plus, ni la boîte d’un autre', async () => {
    await ranger(messageFictif('b', { emplacements: ['brouillons'] }), messageFictif('g'));
    await t.owner.pool.query(`update mail_messages set seul_ici = true where cle = 'g'`);
    expect(await garder()).toBe(0);
    await ranger(messageFictif('n'));
    source.fournisseur = 'infomaniak';
    expect(await garder()).toBe(0);
  });

  it('s’arrête avant de remplir le disque', async () => {
    await cinq();
    o = { ...o, placeLibre: () => Promise.resolve(4 * 1024 ** 3) };
    await expect(garder()).rejects.toThrow('Le disque du serveur est presque plein');
    expect(await fichiers()).toEqual([]);
  });

  describe('lire une pièce', () => {
    const pieces = (c: string[]) => avecOriginaux(t.app.db, siege, o, source).pieces('m1', c);
    const texte = async (c: string[]) =>
      Object.fromEntries([...(await pieces(c))].map(([k, v]) => [k, v.toString()]));

    it('vient de l’original, même quand le fournisseur est muet', async () => {
      await ranger(messageFictif('m1'));
      source.contenus.set('m1/1', Buffer.from('de Gmail'));
      expect(await texte(['1'])).toEqual({ 1: 'de Gmail' });
      await garder();
      source.panne = new SourceIndisponible('Gmail ne répond pas.', false);
      // Chez Gmail, la deuxième partie s'appelle 1.
      expect(await texte(['1'])).toEqual({ 1: 'plan de m1' });
      await t.owner.pool.query(`update mail_boites set fournisseur = 'infomaniak'`);
      expect(await texte(['2'])).toEqual({ 2: 'plan de m1' });
    });

    it('vient du fournisseur si l’original est illisible ou incomplet', async () => {
      await ranger(messageFictif('m1'));
      await garder();
      source.contenus.set('m1/7', Buffer.from('de Gmail'));
      expect(await texte(['1', '7'])).toEqual({ 1: 'plan de m1', 7: 'de Gmail' });
      const [f] = await fichiers();
      await writeFile(path.join(dossier, f!), 'abîmé');
      source.contenus.set('m1/1', Buffer.from('de Gmail'));
      expect(await texte(['1'])).toEqual({ 1: 'de Gmail' });
    });
  });

  it('le ménage retire l’original d’un mail effacé, et rien d’une boîte qu’il ne connaît pas', async () => {
    await cinq();
    await garder();
    await mkdir(path.join(dossier, 'inconnue', 'ab'), { recursive: true });
    await writeFile(path.join(dossier, 'inconnue', 'ab', 'abc.eml.gz'), 'x');
    await t.owner.pool.query(`delete from mail_messages where cle = 'm1'`);
    await menageOriginaux(t.app.db, siege, o);
    expect(await fichiers()).toEqual(
      [...(await attendus()), path.join('inconnue', 'ab', 'abc.eml.gz')].sort(),
    );
    expect(await cles()).toEqual(['m2']);
  });

  it('effacer la copie efface ses originaux', async () => {
    await cinq();
    await garder();
    await effacerOriginaux(o, (await boite()).id);
    expect(await fichiers()).toEqual([]);
    // Déjà vide : rien à dire.
    await effacerOriginaux(o, (await boite()).id);
  });

  it('tourne tout seul, et ne répète pas la même panne', async () => {
    await ranger(messageFictif('m1'));
    const pannes: string[] = [];
    const reglages = {
      ...o,
      everyMs: 10,
      ouvrir: () => Promise.resolve(source),
      onError: (probleme: string) => void pannes.push(probleme),
    };
    source.panne = new SourceIndisponible('Gmail ne répond pas.', false);
    let arreter = startOriginaux(t.app.db, reglages);
    await vi.waitFor(() => expect(pannes).toHaveLength(1));
    await new Promise((ok) => setTimeout(ok, 100));
    await arreter();
    expect(pannes).toEqual(['Gmail ne répond pas.']);
    source.panne = null;
    arreter = startOriginaux(t.app.db, reglages);
    await vi.waitFor(async () => expect(await fichiers()).toHaveLength(1), { timeout: 5000 });
    await arreter();
  });

  it('la panne d’une boîte laisse les autres garder les leurs', async () => {
    const mandat = await createInstance(t.owner.db, {
      slug: 'mandat',
      nom: 'Mandat',
      type: 'mandat',
    });
    await creerBoite(t.app.db, mandat, 'moi@client.example');
    const sienne = new FausseBoite();
    for (const cle of ['c1', 'c2']) {
      sienne.recevoir(messageFictif(cle));
      sienne.originaux.set(cle, brut(cle));
    }
    await withInstance(t.app.db, mandat.id, async (tx) => {
      const b = (await boiteDe(tx))!;
      await rangerMessages(tx, b, [...sienne.messages.values()], MAINTENANT);
    });
    source.panne = new SourceIndisponible('Gmail ne répond pas.', false);
    await ranger(messageFictif('m1'));
    const arreter = startOriginaux(t.app.db, {
      ...o,
      // Un mail par passage : le second n'est gardé que si le passage d'après a lieu.
      parPassage: { gmail: 1, infomaniak: 1 },
      everyMs: 10,
      ouvrir: (i) => Promise.resolve(i.id === siege.id ? source : sienne),
      onError: () => undefined,
    });
    await vi.waitFor(async () => expect(await fichiers()).toHaveLength(2), { timeout: 5000 });
    await arreter();
  });

  it('un mail effacé pendant qu’on le gardait n’en laisse pas', async () => {
    await ranger(messageFictif('m1'));
    source.avantLecture = async () => {
      await t.owner.pool.query('delete from mail_messages');
    };
    await garder();
    expect(await fichiers()).toEqual([]);
  });
});
