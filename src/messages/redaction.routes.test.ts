import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { messageFictif } from '../../test/message-fictif.js';
import { buildApp } from '../app.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { createInstance } from '../instances/service.js';
import { rangerMessages, recalculer } from './copie.js';
import type { Colonne, ConversationVue } from './lecture.js';
import { boiteDe, creerBoite } from './passage.js';
import { MAX_PIECES, type RedactionVue } from './redaction.js';
import type { MessageLu } from './types.js';

const MOI = 'moi@exemple.example';
const paul = { nom: 'Paul Fictif', adresse: 'paul@acme.example' };
const INCONNU = '00000000-0000-4000-8000-000000000000';

describe('Routes des rédactions', () => {
  let t: TestApp;
  let app: ReturnType<typeof buildApp>;
  let siege: Instance;

  type Methode = 'GET' | 'POST' | 'PATCH' | 'DELETE';
  const appeler = (method: Methode, suite: string, body?: unknown, slug = 'siege') =>
    app.inject({
      method,
      url: `/api/i/${slug}/mails/${suite}`,
      ...(body === undefined ? {} : { body: body as object }),
    });
  const creer = async (body: object = { mode: 'nouveau' }) => {
    const r = await appeler('POST', 'redactions', body);
    expect(r.statusCode).toBe(201);
    return r.json<RedactionVue>();
  };
  const joindre = (id: string, contenu: Buffer, nom = 'Offre.pdf', type = 'application/pdf') =>
    app.inject({
      method: 'POST',
      url: `/api/i/siege/mails/redactions/${id}/pieces?nom=${encodeURIComponent(nom)}`,
      headers: { 'content-type': 'application/octet-stream', 'x-type': type },
      body: contenu,
    });
  const recevoir = (m: MessageLu) =>
    withInstance(t.app.db, siege.id, async (tx) => {
      const boite = (await boiteDe(tx))!;
      await recalculer(tx, boite, await rangerMessages(tx, boite, [m], new Date()));
    });
  const messageDe = async (cle: string) =>
    (
      await t.owner.pool.query<{ id: string; conversation_id: string }>(
        'select id, conversation_id from mail_messages where cle = $1',
        [cle],
      )
    ).rows[0]!;
  const etat = (valeur: string) =>
    t.owner.pool.query('update mail_redactions set etat = $1', [valeur]);

  beforeAll(async () => {
    t = await setupTestApp();
    siege = await createInstance(t.owner.db, { slug: 'siege', nom: 'Siège', type: 'propre' });
    await createInstance(t.owner.db, { slug: 'autre', nom: 'Autre', type: 'mandat' });
    app = buildApp({ pool: t.app.pool, db: t.app.db, version: 'test' });
  });
  afterAll(async () => {
    await app.close();
    await t.drop();
  });
  beforeEach(async () => {
    await t.owner.pool.query('delete from mail_boites');
    await creerBoite(t.app.db, siege, MOI);
  });

  it('commence, garde et retrouve un mail', async () => {
    const r = await creer();
    const garde = await appeler('PATCH', `redactions/${r.id}`, {
      a: [paul],
      objet: 'Étude',
      corps: '<p>Bonjour</p>',
    });
    expect(garde.json()).toMatchObject({ a: [paul], objet: 'Étude', corps: '<p>Bonjour</p>' });
    expect((await appeler('GET', `redactions/${r.id}`)).json()).toMatchObject({ objet: 'Étude' });
    expect((await appeler('GET', 'redactions')).json()).toHaveLength(1);
    expect((await appeler('DELETE', `redactions/${r.id}`)).statusCode).toBe(204);
    expect((await appeler('GET', `redactions/${r.id}`)).statusCode).toBe(404);
  });

  it('refuse une demande mal faite, et ce qui n’est pas à cet espace', async () => {
    const r = await creer();
    expect((await appeler('POST', 'redactions', { mode: 'autre' })).statusCode).toBe(400);
    expect((await appeler('POST', 'redactions', { mode: 'repondre' })).statusCode).toBe(400);
    expect(
      (await appeler('POST', 'redactions', { mode: 'repondre', messageId: INCONNU })).statusCode,
    ).toBe(404);
    expect((await appeler('PATCH', `redactions/${r.id}`, { a: 'paul' })).statusCode).toBe(400);
    expect((await appeler('PATCH', `redactions/${r.id}`, { signature: INCONNU })).statusCode).toBe(
      400,
    );
    expect((await appeler('PATCH', 'redactions/x', { objet: 'x' })).statusCode).toBe(404);
    for (const [methode, suite] of [
      ['GET', ''],
      ['PATCH', ''],
      ['DELETE', ''],
      ['POST', '/envoi'],
      ['DELETE', '/envoi'],
      ['POST', '/parti'],
    ] as const) {
      const corps = methode === 'GET' || methode === 'DELETE' ? undefined : { parti: true };
      const rendu = await appeler(methode, `redactions/${r.id}${suite}`, corps, 'autre');
      expect([methode, suite, rendu.statusCode]).toEqual([methode, suite, 404]);
    }
    expect((await appeler('GET', 'redactions', undefined, 'autre')).json()).toEqual([]);
  });

  it('dit pourquoi un mail ne part pas, puis demande confirmation, puis obéit', async () => {
    const r = await creer();
    const envoyer = (body: object = {}) => appeler('POST', `redactions/${r.id}/envoi`, body);
    const vide = await envoyer();
    expect(vide.statusCode).toBe(409);
    expect(vide.json()).toEqual({ error: 'Ajoutez un destinataire.' });
    await appeler('PATCH', `redactions/${r.id}`, {
      a: [paul],
      corps: '<p>Vous trouverez <b>ci-</b>joint notre offre.</p>',
    });
    const doute = await envoyer();
    expect(doute.statusCode).toBe(409);
    expect(doute.json()).toMatchObject({
      aConfirmer: [
        'Ce mail n’a pas d’objet.',
        'Vous annoncez une pièce jointe, mais il n’y en a pas.',
      ],
    });
    const parti = await envoyer({ malgre: true });
    expect(parti.statusCode).toBe(200);
    expect(parti.json()).toMatchObject({ etat: 'a_envoyer' });
    expect((await appeler('PATCH', `redactions/${r.id}`, { objet: 'x' })).statusCode).toBe(409);
    const annule = await appeler('DELETE', `redactions/${r.id}/envoi`);
    expect(annule.json()).toMatchObject({ etat: 'brouillon' });
    await etat('envoi');
    const tard = await appeler('DELETE', `redactions/${r.id}/envoi`);
    expect([tard.statusCode, tard.json()]).toEqual([
      409,
      { error: 'Trop tard : ce mail est déjà parti.' },
    ]);
  });

  it('ne s’inquiète pas d’une pièce annoncée par le mail cité', async () => {
    await recevoir(messageFictif('m1', { texte: 'Vous trouverez ci-joint le plan.' }));
    const r = await creer({ mode: 'repondre', messageId: (await messageDe('m1')).id });
    expect(r.citation).toContain('ci-joint le plan');
    await appeler('PATCH', `redactions/${r.id}`, { corps: '<p>Merci</p>' });
    expect((await appeler('POST', `redactions/${r.id}/envoi`, {})).statusCode).toBe(200);
  });

  it('programme un envoi', async () => {
    const r = await creer();
    await appeler('PATCH', `redactions/${r.id}`, { a: [paul], objet: 'Étude' });
    const le = new Date(Date.now() + 86_400_000).toISOString();
    expect((await appeler('POST', `redactions/${r.id}/envoi`, { le: 'demain' })).statusCode).toBe(
      400,
    );
    expect((await appeler('POST', `redactions/${r.id}/envoi`, { le })).json()).toMatchObject({
      etat: 'a_envoyer',
      envoyerLe: le,
    });
    expect((await appeler('GET', 'colonne')).json<Colonne>()).toMatchObject({
      brouillons: 0,
      programmes: 1,
    });
  });

  it('un mail à vérifier : parti, ou à renvoyer', async () => {
    const r = await creer();
    const dire = (parti: unknown) => appeler('POST', `redactions/${r.id}/parti`, { parti });
    expect((await dire(true)).statusCode).toBe(409);
    await etat('a_verifier');
    expect((await dire('oui')).statusCode).toBe(400);
    expect((await dire(false)).json()).toMatchObject({ etat: 'brouillon', erreur: null });
    await etat('a_verifier');
    expect((await dire(true)).json()).toMatchObject({ etat: 'envoye', erreur: null });
  });

  it('joint et retire des pièces, sans dépasser la limite', async () => {
    const r = await creer();
    const avec = await joindre(r.id, Buffer.from('un plan'), 'Plan été.pdf');
    expect(avec.statusCode).toBe(200);
    const [piece] = avec.json<RedactionVue>().pieces;
    expect(piece).toMatchObject({ nom: 'Plan été.pdf', type: 'application/pdf', taille: 7 });
    expect((await joindre(r.id, Buffer.alloc(MAX_PIECES))).statusCode).toBe(413);
    expect((await joindre(r.id, Buffer.alloc(0))).statusCode).toBe(400);
    expect((await joindre(r.id, Buffer.from('x'), ' ')).statusCode).toBe(400);
    const sans = await appeler('DELETE', `redactions/${r.id}/pieces/${piece!.id}`);
    expect(sans.json()).toMatchObject({ pieces: [] });
    await etat('envoi');
    expect((await joindre(r.id, Buffer.from('x'))).statusCode).toBe(409);
  });

  it('montre dans la conversation la réponse en cours, et la compte dans Brouillons', async () => {
    await recevoir(messageFictif('m1'));
    const { id, conversation_id } = await messageDe('m1');
    const r = await creer({ mode: 'repondre', messageId: id });
    const vue = await appeler('GET', `conversations/${conversation_id}`);
    expect(vue.json<ConversationVue>().redactions.map((x) => x.id)).toEqual([r.id]);
    expect((await appeler('GET', 'colonne')).json<Colonne>()).toMatchObject({
      brouillons: 1,
      programmes: 0,
    });
  });

  it('retrouve une personne par son nom ou son adresse : d’abord la base, puis les mails', async () => {
    await t.owner.pool.query(
      `with e as (insert into entreprises (instance_id, nom) values ($1, 'Acme') returning id),
            c as (insert into contacts (instance_id, nom, entreprise_id) select $1, 'Zoé Témoin', id from e returning id)
       insert into contact_emails (instance_id, contact_id, email, principal)
       select $1, id, 'zoe@acme.example', true from c`,
      [siege.id],
    );
    await recevoir(messageFictif('m1'));
    await recevoir(messageFictif('m2', { de: { nom: 'Z. T.', adresse: 'zoe@acme.example' } }));
    const chercher = async (q: string, slug = 'siege') =>
      (await appeler('GET', `personnes?q=${encodeURIComponent(q)}`, undefined, slug)).json<
        object[]
      >();
    expect(await chercher('zoe tem')).toEqual([
      { nom: 'Zoé Témoin', adresse: 'zoe@acme.example', entreprise: 'Acme' },
    ]);
    expect(await chercher('ACME')).toEqual([
      { nom: 'Zoé Témoin', adresse: 'zoe@acme.example', entreprise: 'Acme' },
      { ...paul, entreprise: null },
    ]);
    expect(await chercher('%')).toEqual([]);
    expect(await chercher(' ')).toEqual([]);
    expect(await chercher('acme', 'autre')).toEqual([]);
  });
});
