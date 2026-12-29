import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { messageFictif } from '../../test/message-fictif.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { createInstance } from '../instances/service.js';
import { rangerLibelles, rangerMessages, recalculer } from './copie.js';
import { notificationsLinkedin } from './linkedin.js';
import { boiteDe, creerBoite } from './passage.js';
import type { MessageLu } from './types.js';

const LINKEDIN = { nom: 'LinkedIn', adresse: 'messaging-digest-noreply@linkedin.com' };
const ilYA = (jours: number) => new Date(Date.now() - jours * 86_400_000);

describe('Notifications LinkedIn lues dans la copie', () => {
  let t: TestApp;
  let siege: Instance;

  const ranger = (mails: MessageLu[]) =>
    withInstance(t.app.db, siege.id, async (tx) => {
      const boite = (await boiteDe(tx))!;
      await recalculer(tx, boite, await rangerMessages(tx, boite, mails, new Date()));
    });
  const lire = () => withInstance(t.app.db, siege.id, (tx) => notificationsLinkedin(tx, 14));

  beforeAll(async () => {
    t = await setupTestApp();
    siege = await createInstance(t.owner.db, { slug: 'lk-copie', nom: 'Siège', type: 'propre' });
  });
  afterAll(() => t.drop());
  beforeEach(async () => {
    await t.owner.pool.query('delete from mail_boites');
    await creerBoite(t.app.db, siege, 'moi@exemple.example');
    await withInstance(t.app.db, siege.id, async (tx) =>
      rangerLibelles(tx, (await boiteDe(tx))!, [
        { cle: 'L1', nom: 'Messages Linkedin', fond: null, encre: null },
      ]),
    );
  });

  it('retient le libellé, l’expéditeur, et une seule fois les deux', async () => {
    await ranger([
      messageFictif('libelle', { recuLe: ilYA(1), libelles: ['L1'], emplacements: [] }),
      messageFictif('expediteur', { recuLe: ilYA(2), de: LINKEDIN }),
      messageFictif('deux', { recuLe: ilYA(3), de: LINKEDIN, libelles: ['L1'] }),
      messageFictif('autre', { recuLe: ilYA(1) }),
    ]);
    expect((await lire()).map((n) => n.messageId)).toEqual(['libelle', 'expediteur', 'deux']);
  });

  it('rend l’objet, l’aperçu et l’heure du mail', async () => {
    const recuLe = ilYA(1);
    await ranger([
      messageFictif('m', { recuLe, de: LINKEDIN, objet: 'Paul Fictif vous a envoyé un message' }),
    ]);
    expect(await lire()).toEqual([
      {
        messageId: 'm',
        threadId: 'fil-m',
        de: 'LinkedIn <messaging-digest-noreply@linkedin.com>',
        objet: 'Paul Fictif vous a envoyé un message',
        date: recuLe.toISOString(),
        extrait: 'Extrait m',
      },
    ]);
  });

  it('laisse les mails trop anciens, à la corbeille ou dans les indésirables', async () => {
    await ranger([
      messageFictif('ancien', { recuLe: ilYA(15), de: LINKEDIN }),
      messageFictif('jete', { recuLe: ilYA(1), de: LINKEDIN, emplacements: ['corbeille'] }),
      messageFictif('spam', { recuLe: ilYA(1), de: LINKEDIN, emplacements: ['spam'] }),
    ]);
    expect(await lire()).toEqual([]);
  });

  it('garde la clé d’avant la bascule : rien n’est déposé deux fois', async () => {
    await ranger([messageFictif('nouvelle', { recuLe: ilYA(1), de: LINKEDIN })]);
    await t.owner.pool.query("update mail_messages set source_id = 'gmail-1'");
    expect((await lire()).map((n) => n.messageId)).toEqual(['gmail-1']);
  });
});
