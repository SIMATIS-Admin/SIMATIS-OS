import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { messageFictif } from '../../test/message-fictif.js';
import { EnvoiRefuse, type MailBrut } from '../connecteurs/envoi-refuse.js';
import { configureConnexion, registerConnector } from '../connexions/service.js';
import type { SyncCtx, WriteResult } from '../connexions/types.js';
import { withInstance } from '../db/context.js';
import { deposerSujet } from '../inbox/depot.js';
import type { Instance } from '../instances/schema.js';
import { createInstance } from '../instances/service.js';
import { ajouterSignature } from '../prospection/signatures.js';
import { rangerMessages, recalculer, retirerMessages } from './copie.js';
import { reprendreEnvois, startEnvois, tournerEnvois } from './envoi.js';
import { boiteDe, creerBoite } from './passage.js';
import {
  ajouterPiece,
  compterRedactions,
  creerRedaction,
  demanderEnvoi,
  lireRedaction,
  listerRedactions,
  modifierRedaction,
  trancher,
  type Mode,
} from './redaction.js';
import { SourceIndisponible, type MessageLu, type SourceMail } from './types.js';

const MOI = 'moi@exemple.example';
const DEBUT = new Date(Date.UTC(2026, 11, 28, 9));
const plus = (minutes: number) => new Date(DEBUT.getTime() + minutes * 60_000);
const paul = { nom: 'Paul Fictif', adresse: 'paul@acme.example' };

describe('Envoi des mails', () => {
  let t: TestApp;
  let siege: Instance;
  // Le fournisseur fictif : ce qui part, et ce qu'il répond.
  let partis: MailBrut[] = [];
  let repondre: (m: MailBrut) => Promise<Partial<WriteResult>> = () => Promise.resolve({});
  let source: Partial<SourceMail> = {};

  const dans = <T>(fn: Parameters<typeof withInstance<T>>[2]) =>
    withInstance(t.app.db, siege.id, fn);
  const recevoir = (m: MessageLu) =>
    dans(async (tx) => {
      const boite = (await boiteDe(tx))!;
      await recalculer(tx, boite, await rangerMessages(tx, boite, [m], DEBUT));
    });
  const tourner = (quand: Date, realWrites = true) =>
    tournerEnvois(
      t.app.db,
      {
        secretsDir: './secrets-absents',
        realWrites,
        ouvrir: () => Promise.resolve(source as SourceMail),
      },
      quand,
    );
  const preparer = async (mode: Mode = 'nouveau', cle?: string) => {
    const messageId = cle
      ? (
          await t.owner.pool.query<{ id: string }>('select id from mail_messages where cle = $1', [
            cle,
          ])
        ).rows[0]!.id
      : undefined;
    const r = (await dans((tx) =>
      creerRedaction(tx, { mode, ...(messageId ? { messageId } : {}) }),
    ))!;
    await dans((tx) =>
      modifierRedaction(tx, r.id, {
        a: [paul],
        corps: '<p>Bonjour Paul</p>',
        ...(mode === 'nouveau' ? { objet: 'Étude fictive' } : {}),
      }),
    );
    return r.id;
  };
  const demander = (id: string, le?: Date) =>
    dans((tx) => demanderEnvoi(tx, id, le ? { le } : {}, DEBUT));
  const lire = (id: string) => dans((tx) => lireRedaction(tx, id));
  const contenu = (m: MailBrut | undefined) => Buffer.from(m!.brut, 'base64').toString('utf8');

  beforeAll(async () => {
    t = await setupTestApp();
    siege = await createInstance(t.owner.db, { slug: 'siege', nom: 'Siège', type: 'propre' });
    await t.owner.pool.query(`update instances set config = '{"ecrituresReelles": true}'`);
    registerConnector({
      fournisseur: 'essai',
      sync: () => Promise.resolve({ lus: 0, crees: 0, maj: 0, erreurs: [] }),
      write: async (ctx: SyncCtx, op) => {
        expect(op.op).toBe('message.brut');
        if (!ctx.reel) return { simulation: true };
        const m = op.data as MailBrut;
        partis.push(m);
        return { simulation: false, ...(await repondre(m)) };
      },
    });
    await dans((tx) => configureConnexion(tx, { kind: 'messagerie', fournisseur: 'essai' }));
  });
  afterAll(() => t.drop());
  beforeEach(async () => {
    partis = [];
    repondre = () => Promise.resolve({});
    source = {};
    await t.owner.pool.query('delete from mail_boites');
    await creerBoite(t.app.db, siege, MOI);
  });

  it('part au bout du délai d’annulation, une seule fois', async () => {
    const id = await preparer();
    await demander(id);
    expect(await tourner(DEBUT)).toBe(0);
    repondre = () => Promise.resolve({ cle: 'g1' });
    const faits = await Promise.all([tourner(plus(1)), tourner(plus(1)), tourner(plus(1))]);
    expect(faits.reduce((a, b) => a + b, 0)).toBe(1);
    expect(partis).toHaveLength(1);
    expect(partis[0]).toMatchObject({ de: MOI, destinataires: [paul.adresse], cci: [] });
    expect(contenu(partis[0])).toContain('To: Paul Fictif <paul@acme.example>');
    expect(await lire(id)).toMatchObject({ etat: 'envoye', erreur: null });
    expect(await tourner(plus(2))).toBe(0);
  });

  it('une réponse partie règle l’entrée de l’Inbox qui la demandait, une simulation non', async () => {
    await recevoir(messageFictif('m1', { cleFil: 'fil-1' }));
    await dans((tx) =>
      deposerSujet(tx, {
        type: 'mail_a_repondre',
        titre: 'Répondre à Paul',
        origine: 'messagerie',
        source: 'routine',
        sourceId: 'gmail:fil-1',
      }),
    );
    const statut = async () =>
      (await t.owner.pool.query<{ statut: string }>('select statut from sujets')).rows[0]!.statut;
    const id = await preparer('repondre', 'm1');
    await demander(id);
    await tourner(plus(1), false);
    expect(await statut()).toBe('a_traiter');
    await demander(id);
    await tourner(plus(1));
    expect(partis).toHaveLength(1);
    expect(await statut()).toBe('traite');
  });

  it('part à la date choisie', async () => {
    const id = await preparer();
    await demander(id, plus(60));
    expect(await tourner(plus(59))).toBe(0);
    expect(await tourner(plus(60))).toBe(1);
  });

  it('réessaie de plus en plus tard, puis rend le mail au pilote', async () => {
    const id = await preparer();
    await demander(id);
    repondre = () =>
      Promise.reject(new EnvoiRefuse('Le serveur d’envoi ne répond pas.', 'reessayer'));
    let quand = plus(1);
    for (const minutes of [1, 2, 4, 8, 16, 30]) {
      expect(await tourner(quand)).toBe(1);
      const r = (await lire(id))!;
      expect(r).toMatchObject({ etat: 'a_envoyer', erreur: 'Le serveur d’envoi ne répond pas.' });
      const suite = new Date(quand.getTime() + minutes * 60_000);
      expect(r.envoyerLe).toBe(suite.toISOString());
      quand = suite;
    }
    await tourner(quand);
    expect(await lire(id)).toMatchObject({ etat: 'echec', corps: '<p>Bonjour Paul</p>' });
  });

  it('garde le même identifiant d’un essai à l’autre', async () => {
    const id = await preparer();
    await demander(id);
    repondre = () => Promise.reject(new EnvoiRefuse('Panne', 'reessayer'));
    await tourner(plus(1));
    await tourner(plus(10));
    const ids = partis.map((m) => /^Message-ID: (.+)$/im.exec(contenu(m))?.[1]?.trim());
    expect(ids[0]).toMatch(/^<.+@exemple\.example>$/);
    expect(new Set(ids).size).toBe(1);
  });

  it('un refus du fournisseur rend le mail, texte compris', async () => {
    const id = await preparer();
    await demander(id);
    repondre = () => Promise.reject(new EnvoiRefuse('Une adresse n’est pas valable.', 'corriger'));
    await tourner(plus(1));
    expect(await lire(id)).toMatchObject({
      etat: 'echec',
      erreur: 'Une adresse n’est pas valable.',
      corps: '<p>Bonjour Paul</p>',
    });
    expect(await tourner(plus(90))).toBe(0);
  });

  it('coupé pendant l’envoi, il attend un regard et ne repart jamais seul', async () => {
    const id = await preparer();
    await demander(id);
    repondre = () => Promise.reject(new Error('socket hang up'));
    await tourner(plus(1));
    expect(await lire(id)).toMatchObject({ etat: 'a_verifier' });
    expect(await tourner(plus(90))).toBe(0);
    expect(partis).toHaveLength(1);
  });

  it('garde un mail parti avec une adresse refusée tant que le pilote ne l’a pas lu', async () => {
    const id = await preparer();
    await demander(id);
    repondre = () => Promise.resolve({ cle: 'g1', refusees: ['lea@acme.example'] });
    await tourner(plus(1));
    const reserve = 'Parti, sauf pour lea@acme.example : adresse refusée.';
    expect(await lire(id)).toMatchObject({ etat: 'envoye', erreur: reserve });
    await recevoir(messageFictif('g1', { emplacements: ['envoyes'], recuLe: plus(1) }));
    await tourner(plus(2));
    expect(await lire(id)).toMatchObject({ erreur: reserve });
    expect((await dans(listerRedactions)).map((r) => r.id)).toEqual([id]);
    expect(await dans(compterRedactions)).toBe(1);
    // Déjà parti : il ne peut pas redevenir un brouillon.
    expect(await dans((tx) => trancher(tx, id, false))).toBe('fermee');
    expect(await dans((tx) => trancher(tx, id, true))).toMatchObject({ erreur: null });
    await tourner(plus(3));
    expect(await lire(id)).toBeNull();
  });

  it('un arrêt de l’OS pendant l’envoi laisse le mail à vérifier', async () => {
    const id = await preparer();
    await demander(id);
    await t.owner.pool.query("update mail_redactions set etat = 'envoi'");
    await reprendreEnvois(t.app.db);
    expect(await lire(id)).toMatchObject({ etat: 'a_verifier' });
    expect(await tourner(plus(90))).toBe(0);
  });

  it('retrouve dans la boîte un mail à vérifier, par son identifiant ou par ce qu’il dit', async () => {
    repondre = () => Promise.reject(new Error('socket hang up'));
    const [a, b, c] = [await preparer(), await preparer(), await preparer()];
    await dans((tx) => modifierRedaction(tx, b, { objet: 'Autre étude' }));
    await dans((tx) => modifierRedaction(tx, c, { objet: 'Jamais partie' }));
    for (const id of [a, b, c]) await demander(id);
    await tourner(plus(1));
    const { rows } = await t.owner.pool.query<{ message_id: string }>(
      'select message_id from mail_redactions where id = $1',
      [a],
    );
    const envoye = {
      emplacements: ['envoyes' as const],
      de: { nom: null, adresse: MOI },
      a: [paul],
    };
    await recevoir(
      messageFictif('g1', { ...envoye, messageId: rows[0]!.message_id, recuLe: plus(1) }),
    );
    // Gmail donne son propre identifiant : l'objet, le destinataire et l'heure le disent.
    await recevoir(messageFictif('g2', { ...envoye, objet: 'Autre étude', recuLe: plus(1) }));
    await recevoir(messageFictif('g3', { ...envoye, objet: 'Jamais partie', recuLe: plus(-600) }));
    await tourner(plus(3));
    // Partis et déjà dans la copie : l'OS n'a plus rien à en garder.
    expect(await lire(a)).toBeNull();
    expect(await lire(b)).toBeNull();
    expect(await lire(c)).toMatchObject({ etat: 'a_verifier' });
  });

  it('une réponse à vérifier, retrouvée dans la boîte, règle aussi l’entrée de l’Inbox', async () => {
    await t.owner.pool.query('delete from sujets');
    await recevoir(messageFictif('m1', { cleFil: 'fil-1' }));
    await dans((tx) =>
      deposerSujet(tx, {
        type: 'mail_a_repondre',
        titre: 'Répondre à Paul',
        origine: 'messagerie',
        source: 'routine',
        sourceId: 'gmail:fil-1',
      }),
    );
    const id = await preparer('repondre', 'm1');
    await demander(id);
    repondre = () => Promise.reject(new Error('socket hang up'));
    await tourner(plus(1));
    const { rows } = await t.owner.pool.query<{ message_id: string }>(
      'select message_id from mail_redactions',
    );
    const messageId = rows[0]!.message_id;
    await recevoir(
      messageFictif('m2', {
        cleFil: 'fil-1',
        emplacements: ['envoyes'],
        messageId,
        recuLe: plus(1),
      }),
    );
    await tourner(plus(3));
    expect(await lire(id)).toBeNull();
    const sujets = await t.owner.pool.query('select statut, issue, brouillon from sujets');
    expect(sujets.rows).toEqual([
      { statut: 'traite', issue: 'reponse', brouillon: 'Bonjour Paul' },
    ]);
  });

  it('envois réels coupés : rien ne part, le brouillon reste et le dit', async () => {
    const id = await preparer();
    await demander(id);
    await tourner(plus(1), false);
    expect(partis).toEqual([]);
    expect(await lire(id)).toMatchObject({
      etat: 'brouillon',
      envoyerLe: null,
      erreur: 'Les envois réels sont coupés dans les paramètres de cet espace.',
    });
  });

  it('joint les pièces et la signature, puis les oublie une fois parti', async () => {
    const signature = await dans((tx) =>
      ajouterSignature(tx, {
        nom: 'Fictive',
        typeMime: 'image/png',
        imageBase64: 'iVBORw0KGgo=',
      }),
    );
    const id = await preparer();
    await dans((tx) => modifierRedaction(tx, id, { signature: signature.id }));
    await dans((tx) =>
      ajouterPiece(tx, id, {
        nom: 'Plan.pdf',
        type: 'application/pdf',
        contenu: Buffer.from('un plan'),
      }),
    );
    await demander(id);
    await tourner(plus(1));
    expect(contenu(partis[0])).toContain(Buffer.from('un plan').toString('base64'));
    expect(contenu(partis[0])).toContain('cid:signature');
    const { rows } = await t.owner.pool.query('select 1 from mail_redaction_pieces');
    expect(rows).toEqual([]);
  });

  it('transférer relit les pièces et les images dans la boîte', async () => {
    const piece = { type: 'application/pdf', taille: 7, cid: null };
    await recevoir(
      messageFictif('m1', {
        pieces: [
          { cle: '1', nom: 'Devis.pdf', ...piece },
          { cle: '2', nom: 'logo.png', type: 'image/png', taille: 4, cid: 'logo@x' },
        ],
      }),
    );
    const id = await preparer('transferer', 'm1');
    await dans((tx) => modifierRedaction(tx, id, { citation: '<img src="cid:logo@x">' }));
    await demander(id);
    source = {
      pieces: () => Promise.reject(new SourceIndisponible('Gmail ne répond pas.', false)),
    };
    await tourner(plus(1));
    expect(await lire(id)).toMatchObject({ etat: 'a_envoyer', erreur: 'Gmail ne répond pas.' });
    source = {
      pieces: (_cle, cles) =>
        Promise.resolve(
          new Map(cles.map((c) => [c, Buffer.from(c === '1' ? 'un devis' : 'logo')])),
        ),
    };
    await tourner(plus(3));
    expect(contenu(partis[0])).toContain(Buffer.from('un devis').toString('base64'));
    expect(contenu(partis[0])).toMatch(/Content-Id: <logo@x>/i);
  });

  it('un transfert programmé garde sa pièce quand la copie relit le mail d’origine', async () => {
    const piece = { type: 'application/pdf', taille: 7, cid: null };
    const m1 = messageFictif('m1', { pieces: [{ cle: '1', nom: 'Devis.pdf', ...piece }] });
    await recevoir(m1);
    const id = await preparer('transferer', 'm1');
    await demander(id, plus(60));
    // Lu, ou archivé au téléphone : la copie range ce mail de nouveau.
    await recevoir({ ...m1, lu: true, emplacements: [] });
    expect((await lire(id))?.pieces.map((p) => p.nom)).toEqual(['Devis.pdf']);
    const demandes: unknown[] = [];
    source = {
      pieces: (cle, cles) => {
        demandes.push([cle, cles]);
        return Promise.resolve(new Map([['1', Buffer.from('un devis')]]));
      },
    };
    await tourner(plus(60));
    expect(demandes).toEqual([['m1', ['1']]]);
    expect(contenu(partis[0])).toContain(Buffer.from('un devis').toString('base64'));
  });

  it('un transfert dont l’original a été supprimé ne part pas sans sa pièce', async () => {
    const piece = { type: 'application/pdf', taille: 7, cid: null };
    await recevoir(messageFictif('m1', { pieces: [{ cle: '1', nom: 'Devis.pdf', ...piece }] }));
    const id = await preparer('transferer', 'm1');
    await demander(id, plus(60));
    await dans(async (tx) => retirerMessages(tx, (await boiteDe(tx))!, ['m1']));
    source = { pieces: () => Promise.resolve(new Map()) };
    await tourner(plus(60));
    expect(partis).toEqual([]);
    expect((await lire(id))?.erreur).toContain('Devis.pdf');
  });

  it('ne laisse pas partir un transfert dont la pièce a disparu', async () => {
    await recevoir(
      messageFictif('m1', {
        pieces: [{ cle: '1', nom: 'Devis.pdf', type: 'application/pdf', taille: 7, cid: null }],
      }),
    );
    const id = await preparer('transferer', 'm1');
    await demander(id);
    source = { pieces: () => Promise.resolve(new Map()) };
    await tourner(plus(1));
    expect(partis).toEqual([]);
    expect(await lire(id)).toMatchObject({ etat: 'echec' });
    expect((await lire(id))?.erreur).toContain('Devis.pdf');
  });

  it('pendant le passage chez Infomaniak, un mail dont une pièce ou une image manque attend', async () => {
    await recevoir(
      messageFictif('m1', {
        pieces: [
          { cle: '1', nom: 'Devis.pdf', type: 'application/pdf', taille: 7, cid: null },
          { cle: '2', nom: 'logo.png', type: 'image/png', taille: 4, cid: 'logo@x' },
        ],
      }),
    );
    const id = await preparer('transferer', 'm1');
    await dans((tx) => modifierRedaction(tx, id, { citation: '<img src="cid:logo@x">' }));
    await demander(id);
    await t.owner.pool.query('update mail_boites set bascule_at = now()');
    source = { pieces: () => Promise.resolve(new Map([['1', Buffer.from('un devis')]])) };
    await tourner(plus(1));
    expect(partis).toEqual([]);
    expect(await lire(id)).toMatchObject({ etat: 'a_envoyer' });
    expect((await lire(id))?.erreur).toContain('Infomaniak');
  });

  it('répond dans le fil de la conversation, au nom que le pilote porte déjà', async () => {
    await recevoir(
      messageFictif('e1', {
        emplacements: ['envoyes'],
        de: { nom: 'Marc Fictif', adresse: MOI },
        recuLe: plus(-60),
      }),
    );
    await recevoir(messageFictif('m1', { messageId: '<un@acme.example>', recuLe: plus(-30) }));
    const id = await preparer('repondre', 'm1');
    await demander(id);
    await tourner(plus(1));
    expect(partis[0]?.threadId).toBeTruthy();
    expect(contenu(partis[0])).toContain('In-Reply-To: <un@acme.example>');
    expect(contenu(partis[0])).toContain(`From: Marc Fictif <${MOI}>`);
  });

  it('dit qui n’a pas reçu un mail refusé pour une partie des destinataires', async () => {
    const id = await preparer();
    await demander(id);
    repondre = () => Promise.resolve({ refusees: ['zoe@bati.example'] });
    await tourner(plus(1));
    expect(await lire(id)).toMatchObject({ etat: 'envoye' });
    expect((await lire(id))?.erreur).toContain('zoe@bati.example');
  });

  it('prévient quand la copie n’a pas pu être rangée dans les mails envoyés', async () => {
    const id = await preparer();
    await demander(id);
    repondre = () => Promise.resolve({ copie: false });
    await tourner(plus(1));
    expect(await lire(id)).toMatchObject({
      etat: 'envoye',
      erreur: 'Parti, mais la copie n’a pas pu être rangée dans vos mails envoyés.',
    });
  });

  it('à l’arrêt de l’OS, l’envoi commencé se termine', async () => {
    const id = await preparer();
    await demander(id);
    let commence = () => {};
    const parti = new Promise<void>((r) => (commence = r));
    repondre = async () => {
      commence();
      await new Promise((r) => setTimeout(r, 100));
      return {};
    };
    const arreter = startEnvois(t.app.db, {
      secretsDir: './secrets-absents',
      realWrites: true,
      ouvrir: () => Promise.resolve(source as SourceMail),
      everyMs: 10,
      onError: (e) => {
        throw e;
      },
    });
    await t.owner.pool.query("update mail_redactions set envoyer_at = now() - interval '1 second'");
    await parti;
    await arreter();
    expect(await lire(id)).toMatchObject({ etat: 'envoye' });
  });

  it('chaque espace envoie depuis sa boîte, même si une autre ne répond pas', async () => {
    const mandat = await createInstance(t.owner.db, {
      slug: 'mandat',
      nom: 'Mandat',
      type: 'mandat',
    });
    const LUI = 'moi@client.example';
    await t.owner.pool.query(
      `update instances set config = '{"ecrituresReelles": true}' where id = $1`,
      [mandat.id],
    );
    await creerBoite(t.app.db, mandat, LUI);
    const chezLui = <T>(fn: Parameters<typeof withInstance<T>>[2]) =>
      withInstance(t.app.db, mandat.id, fn);
    await chezLui((tx) => configureConnexion(tx, { kind: 'messagerie', fournisseur: 'essai' }));
    const sienne = (await chezLui((tx) => creerRedaction(tx, { mode: 'nouveau' })))!;
    await chezLui((tx) =>
      modifierRedaction(tx, sienne.id, { a: [paul], objet: 'Chez lui', corps: '<p>Bonjour</p>' }),
    );
    await chezLui((tx) => demanderEnvoi(tx, sienne.id, {}, DEBUT));
    await demander(await preparer());
    let finir = () => {};
    const muet = new Promise<void>((ok) => (finir = ok));
    repondre = async (m) => {
      if (m.de === MOI) await muet;
      return {};
    };
    const passage = tourner(plus(1));
    try {
      await vi.waitFor(async () =>
        expect(await chezLui((tx) => lireRedaction(tx, sienne.id))).toMatchObject({
          etat: 'envoye',
        }),
      );
    } finally {
      finir();
    }
    expect(await passage).toBe(2);
    expect(partis.map((m) => m.de).sort()).toEqual([LUI, MOI]);
  });

  it('n’écrit ni objet ni adresse au journal', async () => {
    // Le journal ne s'efface pas : on ne regarde que ce que ce mail y ajoute.
    const avant = await t.owner.pool.query<{ max: string }>(
      'select coalesce(max(id), 0) as max from journal',
    );
    const id = await preparer();
    await demander(id);
    await tourner(plus(1));
    const { rows } = await t.owner.pool.query('select * from journal where id > $1', [
      avant.rows[0]!.max,
    ]);
    expect(rows.length).toBeGreaterThan(0);
    expect(JSON.stringify(rows)).not.toMatch(/Étude|paul@|Bonjour/);
  });
});
