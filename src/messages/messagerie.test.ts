import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { messageFictif } from '../../test/message-fictif.js';
import type { Messagerie } from '../connecteurs/messagerie.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { createInstance } from '../instances/service.js';
import { rangerMessages, recalculer } from './copie.js';
import { copieUtilisable, messagerieCopie, messagerieDeLecture } from './messagerie.js';
import { boiteDe, creerBoite } from './passage.js';
import { creerRedaction, modifierRedaction } from './redaction.js';
import type { MessageLu } from './types.js';

const MOI = 'moi@exemple.example';
const moi = { nom: 'Moi', adresse: MOI };
const paul = { nom: 'Paul Fictif', adresse: 'paul@acme.example' };
const lea = { nom: null, adresse: 'lea@acme.example' };
const JOUR = 86_400_000;
const ilYA = (jours: number) => new Date(Date.now() - jours * JOUR);

describe('La copie lue comme une messagerie', () => {
  let t: TestApp;
  let siege: Instance;
  let copie: Messagerie;

  const dans = <T>(fn: Parameters<typeof withInstance<T>>[2]) =>
    withInstance(t.app.db, siege.id, fn);
  const ranger = (...lus: MessageLu[]) =>
    dans(async (tx) => {
      const boite = (await boiteDe(tx))!;
      await recalculer(tx, boite, await rangerMessages(tx, boite, lus, new Date()));
    });
  const etat = (valeurs: string) => t.owner.pool.query(`update mail_boites set ${valeurs}`);

  beforeAll(async () => {
    t = await setupTestApp();
    siege = await createInstance(t.owner.db, { slug: 'siege', nom: 'Siège', type: 'propre' });
  });
  afterAll(() => t.drop());
  beforeEach(async () => {
    await t.owner.pool.query('delete from mail_boites');
    await creerBoite(t.app.db, siege, MOI);
    await etat('copie_finie_at = now(), releve_at = now()');
    copie = messagerieCopie(dans, (await dans(boiteDe))!, siege.slug);
  });

  it('rend les échanges avec une adresse, les plus récents d’abord', async () => {
    await ranger(
      messageFictif('recu', { recuLe: ilYA(3) }),
      messageFictif('envoye', {
        recuLe: ilYA(2),
        de: moi,
        a: [lea],
        cc: [paul],
        emplacements: ['envoyes'],
        enReponseA: '<recu@acme.example>',
      }),
      messageFictif('autre', { de: lea, recuLe: ilYA(1) }),
      // Son adresse est citée dans le texte : ce n'est pas un échange avec lui.
      messageFictif('cite', { de: lea, texte: 'Voir paul@acme.example', recuLe: ilYA(1) }),
      messageFictif('jete', { emplacements: ['corbeille'], recuLe: ilYA(1) }),
      messageFictif('vieux', { recuLe: ilYA(400) }),
    );
    const mails = await copie.historique('Paul@ACME.example', { mois: 12 });
    expect(mails.map((m) => m.id)).toEqual(['envoye', 'recu']);
    expect(mails[0]).toEqual({
      id: 'envoye',
      threadId: 'fil-envoye',
      date: expect.stringMatching(/Z$/) as string,
      de: `Moi <${MOI}>`,
      a: 'lea@acme.example',
      cc: 'Paul Fictif <paul@acme.example>',
      inReplyTo: '<recu@acme.example>',
      objet: 'Étude du site',
      extrait: 'Extrait envoye',
    });
    expect(await copie.historique('paul@acme.example', { mois: 24, max: 1 })).toHaveLength(1);
    const [entier] = await copie.historique('paul@acme.example', { mois: 12, complet: true });
    expect(entier).toMatchObject({ corps: 'Texte envoye' });
    expect(await copie.historique('inconnu@acme.example', { mois: 12 })).toEqual([]);
  });

  it('ne laisse pas un nom affiché passer pour une adresse', async () => {
    const de = { ...lea, nom: 'Moi <faux@x.example>, "' };
    await ranger(messageFictif('m', { de, recuLe: ilYA(3) }));
    const [m] = await copie.historique('lea@acme.example', { mois: 1 });
    expect(m?.de).toBe('lea@acme.example');
  });

  it('résume chaque conversation de la boîte par son dernier mail', async () => {
    await ranger(
      messageFictif('un', { cleFil: 'f1', recuLe: ilYA(3) }),
      messageFictif('deux', { cleFil: 'f1', recuLe: ilYA(2), a: [moi, lea], automatique: true }),
      // Une réponse commencée n'est pas un mail de la conversation.
      messageFictif('ebauche', { cleFil: 'f1', emplacements: ['brouillons'], de: moi }),
      messageFictif('range', { cleFil: 'f2', emplacements: [], recuLe: ilYA(1) }),
      messageFictif('ancien', { cleFil: 'f3', recuLe: ilYA(20) }),
    );
    expect(await copie.filsRecents(14)).toEqual([
      {
        threadId: 'f1',
        de: 'Paul Fictif <paul@acme.example>',
        date: expect.any(String) as string,
        objet: 'Étude du site',
        extrait: 'Extrait deux',
        a: [MOI, 'lea@acme.example'],
        automatique: true,
      },
    ]);
  });

  it('rend le texte entier du dernier mail d’un fil', async () => {
    await ranger(
      messageFictif('un', { cleFil: 'f1', recuLe: ilYA(3) }),
      messageFictif('deux', {
        cleFil: 'f1',
        recuLe: ilYA(2),
        texte: null,
        html: '<p>Bonjour,</p><p>À <b>jeudi</b> &amp; merci</p>',
      }),
    );
    expect(await copie.texteFil!('f1')).toMatch(/^Bonjour,\s+À jeudi & merci$/);
    expect(await copie.texteFil!('inconnu')).toBeNull();
  });

  it('retrouve un mail par sa clé d’avant la bascule', async () => {
    await ranger(messageFictif('neuve', { html: '<p>Oui</p>' }));
    await t.owner.pool.query(`update mail_messages set source = 'gmail', source_id = 'ancienne'`);
    expect(await copie.message!('ancienne')).toMatchObject({ id: 'ancienne', html: '<p>Oui</p>' });
    expect((await copie.historique('paul@acme.example', { mois: 12 }))[0]?.id).toBe('ancienne');
    await expect(copie.message!('neuve')).rejects.toThrow('Ce mail n’est plus dans votre boîte.');
  });

  it('compte les brouillons de la boîte et ceux de l’OS, sauf ceux de Claude à relire', async () => {
    await ranger(messageFictif('b', { emplacements: ['brouillons'], a: [paul], de: moi }));
    const [mien, sien] = await dans(async (tx) => [
      (await creerRedaction(tx, { mode: 'nouveau' }))!,
      (await creerRedaction(tx, { mode: 'nouveau' }))!,
    ]);
    await dans((tx) => modifierRedaction(tx, mien.id, { a: [lea], objet: 'À finir' }));
    await t.owner.pool.query('update mail_redactions set claude_at = now() where id = $1', [
      sien.id,
    ]);
    const brouillons = await copie.brouillons();
    expect(brouillons.map(({ draftId, objet, a }) => ({ draftId, objet, a }))).toEqual([
      { draftId: `os:${mien.id}`, objet: 'À finir', a: 'lea@acme.example' },
      { draftId: 'b', objet: 'Étude du site', a: 'Paul Fictif <paul@acme.example>' },
    ]);
  });

  it('dit son compte et où s’ouvre une conversation', async () => {
    expect(await copie.compte()).toBe(MOI);
    expect(copie.lienFil!('a/b c')).toBe('#/siege/messages/fil/a%2Fb%20c');
  });

  it('ne sert que terminée, à jour, et du fournisseur branché', async () => {
    const utilisable = async () => (await dans((tx) => copieUtilisable(tx))) !== null;
    const choisie = async (fournisseur: string) =>
      (await messagerieDeLecture({ lire: dans, instance: siege, fournisseur, secrets: {} }))
        .lienFil !== undefined;
    expect(await utilisable()).toBe(true);
    expect(await choisie('gmail')).toBe(true);
    // La lecture directe de Gmail n'a pas de lien à elle.
    await etat(`releve_at = now() - interval '25 hours'`);
    expect(await utilisable()).toBe(false);
    expect(await choisie('gmail')).toBe(false);
    await etat('releve_at = now(), copie_finie_at = null');
    expect(await utilisable()).toBe(false);
    await etat(`copie_finie_at = now(), fournisseur = 'infomaniak'`);
    expect(await choisie('gmail')).toBe(false);
    await t.owner.pool.query('delete from mail_boites');
    expect(await utilisable()).toBe(false);
  });
});
