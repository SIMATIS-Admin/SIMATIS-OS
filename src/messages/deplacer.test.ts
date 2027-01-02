import Fastify, { type FastifyInstance } from 'fastify';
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
  creerRedaction,
  demanderEnvoi,
  listerRedactions,
  modifierRedaction,
  type RedactionVue,
} from './redaction.js';
import { registerRedactionRoutes } from './redaction.routes.js';

const PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const paul = { nom: 'Paul Fictif', adresse: 'paul@client.example' };
const lea = { nom: 'Léa Fictive', adresse: 'lea@client.example' };

describe('Changer la boîte d’envoi d’un nouveau mail', () => {
  let t: TestApp;
  let app: FastifyInstance;
  let siege: Instance;
  let acme: Instance;

  const dans = <T>(i: Instance, fn: Parameters<typeof withInstance<T>>[2]) =>
    withInstance(t.app.db, i.id, fn);
  const signature = (i: Instance, nom: string) =>
    dans(i, async (tx) => {
      const s = await ajouterSignature(tx, { nom, typeMime: 'image/png', imageBase64: PNG });
      await definirDefaut(tx, s.id);
      return s.id;
    });
  const ecrire = async (i = siege): Promise<RedactionVue> => {
    const r = (await dans(i, (tx) => creerRedaction(tx, { mode: 'nouveau' })))!;
    return (await dans(i, (tx) =>
      modifierRedaction(tx, r.id, {
        a: [paul],
        cc: [lea],
        objet: 'Point du mois',
        corps: '<p>Bonjour Paul</p>',
      }),
    )) as RedactionVue;
  };
  const deplacer = (
    id: string,
    [de, vers]: [string, string],
    { depuis = 'siege', headers = {} }: { depuis?: string; headers?: Record<string, string> } = {},
  ) =>
    app.inject({
      method: 'POST',
      url: `/api/i/${depuis}/mails/redactions/${id}/boite`,
      payload: { de, vers },
      headers,
    });
  const brouillons = (i: Instance) => dans(i, (tx) => listerRedactions(tx));

  beforeAll(async () => {
    t = await setupTestApp();
    siege = await createInstance(t.owner.db, { slug: 'siege', nom: 'Siège', type: 'propre' });
    acme = await createInstance(t.owner.db, { slug: 'acme', nom: 'Acme', type: 'mandat' });
    await createInstance(t.owner.db, { slug: 'borea', nom: 'Boréa', type: 'mandat' });
    await createInstance(t.owner.db, { slug: 'demo', nom: 'Démo', type: 'prospect' });
    app = Fastify();
    registerRedactionRoutes(app, { db: t.app.db });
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

  it('le mail passe entier dans l’autre boîte, avec la signature de celle-ci', async () => {
    await signature(siege, 'Siège');
    const celleDAcme = await signature(acme, 'Acme');
    const r = await ecrire();
    for (const nom of ['devis.pdf', 'annexe.pdf'])
      await dans(siege, (tx) =>
        ajouterPiece(tx, r.id, { nom, type: 'application/pdf', contenu: Buffer.from(nom) }),
      );
    const rendu = await deplacer(r.id, ['siege', 'acme']);
    expect(rendu.statusCode).toBe(200);
    const passe = rendu.json<RedactionVue>();
    expect(passe).toMatchObject({
      mode: 'nouveau',
      etat: 'brouillon',
      a: [paul],
      cc: [lea],
      objet: 'Point du mois',
      corps: '<p>Bonjour Paul</p>',
      signature: celleDAcme,
    });
    expect(passe.pieces.map((p) => p.nom)).toEqual(['devis.pdf', 'annexe.pdf']);
    const { rows } = await t.owner.pool.query<{ contenu: Buffer; instance_id: string }>(
      'select contenu, instance_id from mail_redaction_pieces order by nom',
    );
    expect(rows.map((p) => p.contenu.toString())).toEqual(['annexe.pdf', 'devis.pdf']);
    expect(rows.every((p) => p.instance_id === acme.id)).toBe(true);
    expect(await brouillons(siege)).toEqual([]);
    expect((await brouillons(acme)).map((b) => b.id)).toEqual([passe.id]);
  });

  it('se fait aussi d’un client vers Mon activité, mais jamais depuis l’espace du client', async () => {
    const r = await ecrire(acme);
    for (const [de, vers] of [
      ['acme', 'siege'],
      ['siege', 'acme'],
    ] as [string, string][])
      expect((await deplacer(r.id, [de, vers], { depuis: 'acme' })).statusCode).toBe(404);
    expect((await deplacer(r.id, ['acme', 'demo'])).statusCode).toBe(404);
    expect((await brouillons(acme)).map((b) => b.id)).toEqual([r.id]);
    expect((await deplacer(r.id, ['acme', 'siege'])).statusCode).toBe(200);
    expect(await brouillons(acme)).toEqual([]);
  });

  it('refusé, le brouillon reste où il est', async () => {
    const r = await ecrire();
    const sansBoite = await deplacer(r.id, ['siege', 'borea']);
    expect([sansBoite.statusCode, sansBoite.json()]).toEqual([
      409,
      { error: 'Cet espace n’a pas de boîte copiée dans l’OS.' },
    ]);
    expect((await deplacer(r.id, ['siege', 'siege'])).statusCode).toBe(400);
    // Un autre écran y a écrit depuis.
    await dans(siege, (tx) =>
      modifierRedaction(tx, r.id, { objet: 'Changé' }, { id: 'telephone', vu: r.modifieLe }),
    );
    const ailleurs = await deplacer(r.id, ['siege', 'acme'], {
      headers: { 'x-ecran': 'bureau', 'x-vu': r.modifieLe },
    });
    expect([ailleurs.statusCode, ailleurs.json()]).toEqual([
      409,
      { error: 'Ce mail a été modifié sur un autre écran.', ailleurs: true },
    ]);
    await dans(siege, (tx) => demanderEnvoi(tx, r.id, {}));
    expect((await deplacer(r.id, ['siege', 'acme'])).statusCode).toBe(409);
    expect((await brouillons(siege)).map((b) => b.objet)).toEqual(['Changé']);
    expect(await brouillons(acme)).toEqual([]);
  });

  it('une invitation reste à l’agenda de son rendez-vous', async () => {
    const r = await ecrire();
    await dans(siege, (tx) =>
      ajouterPiece(tx, r.id, {
        nom: 'invitation.ics',
        type: 'text/calendar; charset=utf-8; method=REQUEST',
        contenu: Buffer.from('BEGIN:VCALENDAR'),
      }),
    );
    const rendu = await deplacer(r.id, ['siege', 'acme']);
    expect([rendu.statusCode, rendu.json()]).toEqual([
      409,
      { error: 'Cette invitation part de la boîte dont l’agenda a le rendez-vous.' },
    ]);
    expect(await brouillons(siege)).toHaveLength(1);
    expect(await brouillons(acme)).toEqual([]);
  });

  it('une réponse part toujours de la boîte qui a reçu le mail', async () => {
    await dans(siege, async (tx) => {
      const boite = (await boiteDe(tx))!;
      const recu = messageFictif('m1', { de: paul });
      await recalculer(tx, boite, await rangerMessages(tx, boite, [recu], new Date()));
    });
    const { rows } = await t.owner.pool.query<{ id: string }>('select id from mail_messages');
    for (const mode of ['repondre', 'transferer'] as const) {
      const r = (await dans(siege, (tx) => creerRedaction(tx, { mode, messageId: rows[0]!.id })))!;
      const rendu = await deplacer(r.id, ['siege', 'acme']);
      expect([rendu.statusCode, rendu.json()]).toEqual([
        409,
        { error: 'Ce mail reprend un mail reçu : il part de la boîte qui l’a reçu.' },
      ]);
    }
    expect(await brouillons(siege)).toHaveLength(2);
    expect(await brouillons(acme)).toEqual([]);
  });
});
