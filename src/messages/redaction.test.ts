import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { messageFictif } from '../../test/message-fictif.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { createInstance } from '../instances/service.js';
import { ajouterSignature, definirDefaut } from '../prospection/signatures.js';
import { rangerMessages, recalculer } from './copie.js';
import { boiteDe, creerBoite } from './passage.js';
import {
  ajouterPiece,
  annulerEnvoi,
  creerRedaction,
  demanderEnvoi,
  lireRedaction,
  listerRedactions,
  MAX_PIECES,
  modifierRedaction,
  retirerPiece,
  supprimerRedaction,
  type Mode,
  type RedactionVue,
} from './redaction.js';
import type { MessageLu } from './types.js';

const MOI = 'moi@exemple.example';
const MAINTENANT = new Date(Date.UTC(2026, 11, 28, 9));
const paul = { nom: 'Paul Fictif', adresse: 'paul@acme.example' };
const lea = { nom: 'Léa Fictive', adresse: 'lea@acme.example' };
const zoe = { nom: null, adresse: 'zoe@bati.example' };
const moi = { nom: 'Moi', adresse: MOI };

describe('Rédactions', () => {
  let t: TestApp;
  let siege: Instance;
  let autre: Instance;

  const dans = <T>(fn: Parameters<typeof withInstance<T>>[2], i = siege) =>
    withInstance(t.app.db, i.id, fn);
  const recevoir = (m: MessageLu) =>
    dans(async (tx) => {
      const boite = (await boiteDe(tx))!;
      await recalculer(tx, boite, await rangerMessages(tx, boite, [m], MAINTENANT));
    });
  const messageDe = async (cle: string) => {
    const { rows } = await t.owner.pool.query<{ id: string; conversation_id: string }>(
      'select id, conversation_id from mail_messages where cle = $1',
      [cle],
    );
    return rows[0]!;
  };
  const creer = async (mode: Mode, cle?: string): Promise<RedactionVue> => {
    const messageId = cle && (await messageDe(cle)).id;
    const r = await dans((tx) => creerRedaction(tx, { mode, ...(messageId ? { messageId } : {}) }));
    if (!r) throw new Error('Rédaction non créée');
    return r;
  };
  const modifier = (id: string, patch: Parameters<typeof modifierRedaction>[2]) =>
    dans((tx) => modifierRedaction(tx, id, patch));
  const envoyer = (id: string, le?: Date) =>
    dans((tx) => demanderEnvoi(tx, id, le ? { le } : {}, MAINTENANT));

  beforeAll(async () => {
    t = await setupTestApp();
    siege = await createInstance(t.owner.db, { slug: 'siege', nom: 'Siège', type: 'propre' });
    autre = await createInstance(t.owner.db, { slug: 'autre', nom: 'Autre', type: 'mandat' });
  });
  afterAll(() => t.drop());
  beforeEach(async () => {
    await t.owner.pool.query('delete from mail_boites');
    await creerBoite(t.app.db, siege, MOI);
    await t.owner.pool.query("update mail_boites set alias = '{contact@exemple.example}'");
  });

  it('répond à l’expéditeur, dans le même fil', async () => {
    await recevoir(
      messageFictif('m1', {
        de: paul,
        a: [moi, lea],
        cc: [zoe],
        references: ['<racine@acme.example>'],
      }),
    );
    const r = await creer('repondre', 'm1');
    expect(r).toMatchObject({
      mode: 'repondre',
      a: [paul],
      cc: [],
      cci: [],
      objet: 'Re: Étude du site',
    });
    expect(r.conversation).toBe((await messageDe('m1')).conversation_id);
    const { rows } = await t.owner.pool.query('select en_reponse_a, refs from mail_redactions');
    expect(rows).toEqual([
      { en_reponse_a: '<m1@acme.example>', refs: ['<racine@acme.example>', '<m1@acme.example>'] },
    ]);
  });

  it('répond à l’adresse demandée par l’expéditeur', async () => {
    await recevoir(messageFictif('m1', { de: paul, repondreA: [lea] }));
    expect((await creer('repondre', 'm1')).a).toEqual([lea]);
  });

  it('répond au prospect quand un formulaire écrit depuis l’adresse du pilote', async () => {
    await recevoir(messageFictif('m1', { de: moi, a: [moi], repondreA: [lea] }));
    expect((await creer('repondre', 'm1')).a).toEqual([lea]);
    // Une adresse de réponse qui est la sienne ne remplace pas l'expéditeur.
    await recevoir(messageFictif('m2', { cleFil: 'f2', de: paul, a: [moi], repondreA: [moi] }));
    expect((await creer('repondre', 'm2')).a).toEqual([paul]);
  });

  it('répond à tous, sans s’écrire à soi-même ni deux fois à la même personne', async () => {
    await recevoir(
      messageFictif('m1', {
        de: paul,
        a: [moi, lea, { nom: 'Paul', adresse: 'PAUL@acme.example' }],
        cc: [zoe, lea, { nom: null, adresse: 'contact@exemple.example' }],
      }),
    );
    expect(await creer('tous', 'm1')).toMatchObject({ a: [paul, lea], cc: [zoe] });
  });

  it('poursuit son propre mail avec ses destinataires', async () => {
    await recevoir(
      messageFictif('m1', { de: moi, a: [paul], cc: [lea], emplacements: ['envoyes'] }),
    );
    expect(await creer('repondre', 'm1')).toMatchObject({ a: [paul], cc: [] });
    await t.owner.pool.query('delete from mail_redactions');
    expect(await creer('tous', 'm1')).toMatchObject({ a: [paul], cc: [lea] });
  });

  it.each([
    ['repondre', 'Étude', 'Re: Étude'],
    ['repondre', 'RE : Étude', 'RE : Étude'],
    ['repondre', 're: Étude', 're: Étude'],
    ['transferer', 'Étude', 'Fwd: Étude'],
    ['transferer', 'TR: Étude', 'TR: Étude'],
    ['transferer', 'Re: Étude', 'Fwd: Re: Étude'],
    ['repondre', null, 'Re: '],
  ] as const)('%s à « %s » a pour objet « %s »', async (mode, objet, attendu) => {
    await recevoir(messageFictif('m1', { objet }));
    expect((await creer(mode, 'm1')).objet).toBe(attendu);
  });

  it('transfère avec les pièces, sans destinataire ni lien au fil', async () => {
    await recevoir(
      messageFictif('m1', {
        pieces: [
          { cle: '1', nom: 'offre.pdf', type: 'application/pdf', taille: 1200, cid: null },
          { cle: '2', nom: 'logo.png', type: 'image/png', taille: 90, cid: 'logo' },
        ],
      }),
    );
    const r = await creer('transferer', 'm1');
    expect(r).toMatchObject({
      a: [],
      cc: [],
      conversation: (await messageDe('m1')).conversation_id,
    });
    expect(r.pieces.map((p) => [p.nom, p.taille])).toEqual([['offre.pdf', 1200]]);
    const { rows } = await t.owner.pool.query('select en_reponse_a from mail_redactions');
    expect(rows).toEqual([{ en_reponse_a: null }]);
  });

  it('reprend le brouillon commencé, et change ses destinataires pour répondre à tous', async () => {
    await recevoir(messageFictif('m1', { de: paul, a: [moi, lea] }));
    const premier = await creer('repondre', 'm1');
    await modifier(premier.id, { corps: '<p>Bonjour</p>' });
    const repris = await creer('repondre', 'm1');
    expect(repris).toMatchObject({ id: premier.id, corps: '<p>Bonjour</p>', a: [paul] });
    expect(await creer('tous', 'm1')).toMatchObject({
      id: premier.id,
      mode: 'tous',
      corps: '<p>Bonjour</p>',
      a: [paul, lea],
    });
  });

  it('garde le texte, mais ni les adresses ni la citation, en répondant à un autre mail du fil', async () => {
    const heure = (h: number) => new Date(Date.UTC(2026, 11, 28, h));
    const html = '<p>Entre nous</p>';
    await recevoir(
      messageFictif('m1', { cleFil: 'f', de: paul, a: [moi], html, recuLe: heure(7) }),
    );
    const premier = await creer('repondre', 'm1');
    await modifier(premier.id, { corps: '<p>Bonjour</p>' });
    await recevoir(
      messageFictif('m2', {
        cleFil: 'f',
        de: lea,
        a: [moi, zoe],
        html: '<p>Pour tous</p>',
        references: ['<m1@acme.example>'],
        recuLe: heure(8),
      }),
    );
    const suite = await creer('tous', 'm2');
    expect(suite).toMatchObject({
      id: premier.id,
      mode: 'tous',
      corps: '<p>Bonjour</p>',
      a: [lea, zoe],
      source: (await messageDe('m2')).id,
    });
    expect(suite.citation).toContain('Pour tous');
    expect(suite.citation).not.toContain('Entre nous');
    const { rows } = await t.owner.pool.query('select en_reponse_a, refs from mail_redactions');
    expect(rows).toEqual([
      { en_reponse_a: '<m2@acme.example>', refs: ['<m1@acme.example>', '<m2@acme.example>'] },
    ]);
    // Le même bouton, sur un autre mail : la réponse change aussi de destinataire.
    expect(await creer('repondre', 'm1')).toMatchObject({ id: premier.id, a: [paul] });
  });

  it('propose la signature des nouveaux messages, ou celle des réponses', async () => {
    const image = { typeMime: 'image/png', imageBase64: 'iVBORw0KGgo=' };
    const [longue, courte] = await dans(async (tx) => {
      const s = [
        await ajouterSignature(tx, { nom: 'Longue', ...image }),
        await ajouterSignature(tx, { nom: 'Courte', ...image }),
      ];
      await definirDefaut(tx, s[0]!.id);
      await definirDefaut(tx, s[1]!.id, 'defautReponse');
      return s;
    });
    await recevoir(messageFictif('m1'));
    expect((await creer('nouveau')).signature).toBe(longue!.id);
    expect((await creer('transferer', 'm1')).signature).toBe(longue!.id);
    const reponse = await creer('repondre', 'm1');
    expect(reponse.signature).toBe(courte!.id);
    expect(await modifier(reponse.id, { signature: null })).toMatchObject({ signature: null });
  });

  it('ne crée rien depuis un mail d’un autre espace, ou sans boîte', async () => {
    await recevoir(messageFictif('m1'));
    const { id } = await messageDe('m1');
    expect(
      await dans((tx) => creerRedaction(tx, { mode: 'repondre', messageId: id }), autre),
    ).toBeNull();
    expect(await dans((tx) => creerRedaction(tx, { mode: 'nouveau' }), autre)).toBeNull();
    const r = await creer('repondre', 'm1');
    expect(await dans((tx) => lireRedaction(tx, r.id), autre)).toBeNull();
    expect(await dans((tx) => modifierRedaction(tx, r.id, { objet: 'x' }), autre)).toBeNull();
    expect(await dans((tx) => supprimerRedaction(tx, r.id), autre)).toBe(false);
  });

  it('refuse un envoi sans destinataire ou avec une adresse incomplète', async () => {
    const r = await creer('nouveau');
    expect(await envoyer(r.id)).toEqual({ refus: 'Ajoutez un destinataire.' });
    await modifier(r.id, { a: [paul], cc: [{ nom: null, adresse: 'lea@acme' }] });
    expect(await envoyer(r.id)).toEqual({ refus: 'Adresse à corriger : lea@acme' });
  });

  it('laisse dix secondes pour annuler, et garde le même identifiant', async () => {
    const r = await creer('nouveau');
    await modifier(r.id, { a: [paul], objet: 'Bonjour' });
    expect(await envoyer(r.id)).toMatchObject({
      etat: 'a_envoyer',
      envoyerLe: new Date(MAINTENANT.getTime() + 10_000).toISOString(),
    });
    const lireIdentifiant = async () =>
      (await t.owner.pool.query<{ message_id: string }>('select message_id from mail_redactions'))
        .rows[0]!.message_id;
    const identifiant = await lireIdentifiant();
    expect(identifiant).toMatch(/^<[\da-f-]{36}@exemple\.example>$/);
    expect(await modifier(r.id, { objet: 'Trop tard' })).toBe('fermee');
    expect(await dans((tx) => supprimerRedaction(tx, r.id))).toBe(false);
    expect(await dans((tx) => annulerEnvoi(tx, r.id))).toMatchObject({
      etat: 'brouillon',
      envoyerLe: null,
      objet: 'Bonjour',
    });
    await envoyer(r.id);
    expect(await lireIdentifiant()).toBe(identifiant);
  });

  it('programme un envoi, jamais dans le passé', async () => {
    const r = await creer('nouveau');
    await modifier(r.id, { a: [paul], objet: 'Bonjour' });
    const demain = new Date(MAINTENANT.getTime() + 86_400_000);
    expect(await envoyer(r.id, demain)).toMatchObject({ envoyerLe: demain.toISOString() });
    await dans((tx) => annulerEnvoi(tx, r.id));
    expect(await envoyer(r.id, new Date(MAINTENANT.getTime() - 1000))).toEqual({
      refus: 'Choisissez une date à venir.',
    });
  });

  it('dit qu’il est trop tard une fois l’envoi commencé', async () => {
    const r = await creer('nouveau');
    await modifier(r.id, { a: [paul], objet: 'Bonjour' });
    await envoyer(r.id);
    await t.owner.pool.query("update mail_redactions set etat = 'envoi'");
    expect(await dans((tx) => annulerEnvoi(tx, r.id))).toBe('partie');
  });

  it('garde les pièces ajoutées, dans la limite de 20 Mo', async () => {
    const r = await creer('nouveau');
    const piece = (taille: number, nom = 'offre.pdf') =>
      dans((tx) =>
        ajouterPiece(tx, r.id, { nom, type: 'application/pdf', contenu: Buffer.alloc(taille, 1) }),
      );
    const avec = await piece(1000);
    expect(avec).toMatchObject({ pieces: [{ nom: 'offre.pdf', taille: 1000 }] });
    expect(await piece(MAX_PIECES)).toBe('trop_lourd');
    const { id } = (avec as RedactionVue).pieces[0]!;
    expect(await dans((tx) => retirerPiece(tx, r.id, id))).toMatchObject({ pieces: [] });
  });

  it('liste ce qui n’est pas encore parti, le plus récent d’abord', async () => {
    const premier = await creer('nouveau');
    const second = await creer('nouveau');
    await modifier(premier.id, { objet: 'Repris' });
    expect((await dans(listerRedactions)).map((r) => r.id)).toEqual([premier.id, second.id]);
    await t.owner.pool.query("update mail_redactions set etat = 'envoye' where id = $1", [
      premier.id,
    ]);
    expect((await dans(listerRedactions)).map((r) => r.id)).toEqual([second.id]);
  });
});
