import Fastify, { type FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { FausseBoite } from '../../test/fausse-boite.js';
import { messageFictif } from '../../test/message-fictif.js';
import { fabrique } from '../../test/transfert.js';
import { fusionnerFiches } from '../crm/fusion.js';
import { supprimerFiche } from '../crm/suppression.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { createInstance } from '../instances/service.js';
import { rangerMessages, recalculer } from './copie.js';
import { conversation, type ConversationVue } from './lecture.js';
import { boiteDe, creerBoite } from './passage.js';
import { registerMessagesRoutes } from './routes.js';
import type { MessageLu } from './types.js';

const MOI = 'moi@exemple.example';
const moi = { nom: 'Moi', adresse: MOI };
const paul = { nom: 'Paul Fictif', adresse: 'paul@acme.example' };
const MAINTENANT = new Date(Date.UTC(2026, 11, 28, 9));
const jour = (n: number) => new Date(Date.UTC(2026, 11, n, 9));
const deps = { secretsDir: '/nonexistent', realWrites: false };

describe('Contact d’une conversation', () => {
  let t: TestApp;
  let siege: Instance;
  let autre: Instance;
  let app: FastifyInstance;

  const ranger = (...lus: MessageLu[]) =>
    withInstance(t.app.db, siege.id, async (tx) => {
      const boite = (await boiteDe(tx))!;
      await recalculer(tx, boite, await rangerMessages(tx, boite, lus, MAINTENANT));
    });
  const idDe = async (objet: string) => {
    const { rows } = await t.owner.pool.query<{ id: string }>(
      'select id from mail_conversations where objet = $1',
      [objet],
    );
    return rows[0]!.id;
  };
  const lire = async (objet = 'Étude du site'): Promise<ConversationVue> => {
    const id = await idDe(objet);
    return (await withInstance(t.app.db, siege.id, (tx) => conversation(tx, id, MAINTENANT)))!;
  };
  const contact = async (nom: string, adresses: string[], instance = siege) => {
    const id = await fabrique(t).contact(instance, nom);
    for (const [i, email] of adresses.entries())
      await fabrique(t).insere(instance, 'contact_emails', 'contact_id, email, principal', [
        id,
        email,
        i === 0,
      ]);
    return id;
  };
  const choisir = async (contactId: string | null, objet = 'Étude du site', slug = 'siege') =>
    (
      await app.inject({
        method: 'PUT',
        url: `/api/i/${slug}/mails/conversations/${await idDe(objet)}/contact`,
        payload: { contactId },
      })
    ).statusCode;

  beforeAll(async () => {
    t = await setupTestApp();
    siege = await createInstance(t.owner.db, { slug: 'siege', nom: 'Siège', type: 'propre' });
    autre = await createInstance(t.owner.db, { slug: 'autre', nom: 'Autre', type: 'mandat' });
    app = Fastify();
    registerMessagesRoutes(app, {
      db: t.app.db,
      ouvrir: () => Promise.resolve(new FausseBoite()),
      realWrites: true,
    });
  });
  beforeEach(async () => {
    await t.owner.pool.query('delete from mail_boites');
    await t.owner.pool.query('delete from contacts');
    await t.owner.pool.query('delete from entreprises');
    await creerBoite(t.app.db, siege, MOI);
  });
  afterAll(async () => {
    await app.close();
    await t.drop();
  });

  it('reconnaît le contact par une adresse secondaire', async () => {
    const id = await contact('Paul Fictif', ['paul@ancien.example', paul.adresse]);
    await ranger(messageFictif('1'));
    expect((await lire()).contact).toEqual({
      etat: 'connu',
      id,
      nom: 'Paul Fictif',
      choisi: false,
    });
  });

  it('relie les anciens mails dès que l’adresse arrive sur une fiche', async () => {
    await ranger(messageFictif('1'));
    expect((await lire()).contact.etat).toBe('inconnu');
    const id = await contact('Paul Fictif', [paul.adresse]);
    expect((await lire()).contact).toMatchObject({ etat: 'connu', id });
  });

  it('prend la dernière personne extérieure, même quand le pilote a écrit en dernier', async () => {
    const claire = { nom: 'Claire Inventée', adresse: 'claire@acme.example' };
    await contact('Paul Fictif', [paul.adresse]);
    const id = await contact('Claire Inventée', [claire.adresse]);
    await ranger(
      messageFictif('1', { cleFil: 'fil', recuLe: jour(1) }),
      messageFictif('2', {
        cleFil: 'fil',
        recuLe: jour(2),
        de: moi,
        a: [moi, claire],
        emplacements: ['envoyes'],
      }),
      // Une réponse automatique d’absence ne change pas la personne.
      messageFictif('3', {
        cleFil: 'fil',
        recuLe: jour(3),
        de: { nom: null, adresse: 'robot@acme.example' },
        automatique: true,
      }),
    );
    expect((await lire()).contact).toMatchObject({ etat: 'connu', id });
  });

  it('ne choisit jamais entre deux fiches qui partagent une adresse', async () => {
    const entreprise = await fabrique(t).entreprise(siege, 'Acme');
    const a = await contact('Alice Fictive', [paul.adresse]);
    const b = await contact('Bruno Fictif', [paul.adresse]);
    await t.owner.pool.query('update contacts set entreprise_id = $1 where id = $2', [
      entreprise,
      b,
    ]);
    await ranger(messageFictif('1'));
    expect((await lire()).contact).toEqual({
      etat: 'plusieurs',
      candidats: [
        { id: a, nom: 'Alice Fictive', entreprise: null },
        { id: b, nom: 'Bruno Fictif', entreprise: 'Acme' },
      ],
    });
  });

  it.each([
    [{ nom: 'Paul Fictif', adresse: 'paul@acme.example' }, 'Paul', 'Fictif'],
    [{ nom: 'FICTIF Paul', adresse: 'paul@acme.example' }, 'Paul', 'FICTIF'],
    [{ nom: 'Service Achats Acme', adresse: 'achats@acme.example' }, '', 'Service Achats Acme'],
    [{ nom: null, adresse: 'paul@acme.example' }, '', ''],
  ])('prépare la fiche d’un inconnu : %o', async (de, prenom, nomFamille) => {
    await ranger(messageFictif('1', { de }));
    expect((await lire()).contact).toEqual({ etat: 'inconnu', ...de, prenom, nomFamille });
  });

  it('ne propose personne pour un mail automatique ou envoyé à soi-même', async () => {
    await ranger(
      messageFictif('1', { objet: 'robot', automatique: true }),
      messageFictif('2', { objet: 'pense-bête', de: moi, emplacements: ['envoyes', 'boite'] }),
    );
    expect((await lire('robot')).contact).toEqual({ etat: 'aucun' });
    expect((await lire('pense-bête')).contact).toEqual({ etat: 'aucun' });
  });

  it('garde le choix du pilote quand un mail arrive, et revient au choix automatique', async () => {
    const auto = await contact('Paul Fictif', [paul.adresse]);
    const id = await contact('Claire Inventée', []);
    await ranger(messageFictif('1', { cleFil: 'fil' }));
    expect(await choisir(id)).toBe(204);
    await ranger(messageFictif('2', { cleFil: 'fil', recuLe: jour(5) }));
    expect((await lire()).contact).toEqual({
      etat: 'connu',
      id,
      nom: 'Claire Inventée',
      choisi: true,
    });
    expect(await choisir(null)).toBe(204);
    expect((await lire()).contact).toMatchObject({ id: auto, choisi: false });
  });

  it('suit la fiche gardée après une fusion, et oublie une fiche supprimée', async () => {
    const garde = await contact('Claire Inventée', ['claire@acme.example']);
    const absorbe = await contact('Claire I.', []);
    await ranger(messageFictif('1'));
    await choisir(absorbe);
    await fusionnerFiches(t.app.db, siege, 'contact', garde, absorbe, deps);
    expect((await lire()).contact).toMatchObject({ id: garde, choisi: true });
    await supprimerFiche(t.app.db, siege, { kind: 'contact', id: garde }, deps);
    expect((await lire()).contact.etat).toBe('inconnu');
  });

  it('refuse le contact d’un autre espace, et ignore un contact choisi qui y est parti', async () => {
    const ailleurs = await contact('Zoé Ailleurs', [], autre);
    const id = await contact('Claire Inventée', []);
    await ranger(messageFictif('1'));
    expect(await choisir(ailleurs)).toBe(404);
    expect(await choisir(id, 'Étude du site', 'autre')).toBe(404);
    expect(await choisir('pas un identifiant')).toBe(400);
    expect(await choisir(id)).toBe(204);
    await t.owner.pool.query('update contacts set instance_id = $1 where id = $2', [autre.id, id]);
    expect((await lire()).contact.etat).toBe('inconnu');
  });

  it('donne les trois derniers autres mails du contact, et eux seuls', async () => {
    const id = await contact('Paul Fictif', [paul.adresse, 'paul@perso.example']);
    const mail = (objet: string, n: number, plus: Partial<MessageLu> = {}) =>
      messageFictif(objet, { objet, recuLe: jour(n), ...plus });
    await ranger(
      mail('ouvert', 20),
      mail('trop vieux', 1),
      mail('reçu', 5),
      mail('écrit', 6, { de: moi, a: [paul], emplacements: ['envoyes'] }),
      mail('perso', 7, { de: { nom: 'Paul', adresse: 'paul@perso.example' } }),
      // Le cite seulement, ou lui ressemble.
      mail('cité', 8, { de: { nom: 'X', adresse: 'x@y.example' }, texte: paul.adresse }),
      mail('jumeau', 9, { de: { nom: 'P', adresse: 'jean.paul@acme.example' } }),
      mail('autre fiche', 10),
      mail('jeté', 11, { emplacements: ['corbeille'] }),
    );
    await choisir(await contact('Claire Inventée', []), 'autre fiche');
    const { contact: trouve, autres } = await lire('ouvert');
    expect(trouve).toMatchObject({ id });
    expect(autres.map((l) => l.objet)).toEqual(['perso', 'écrit', 'reçu']);
    // Une conversation reliée à la main compte aussi.
    await choisir(id, 'jumeau');
    expect((await lire('ouvert')).autres[0]?.objet).toBe('jumeau');
  });
});
