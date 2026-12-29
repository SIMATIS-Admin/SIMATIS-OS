import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { messageFictif } from '../../test/message-fictif.js';
import { configureConnexion } from '../connexions/service.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { createInstance } from '../instances/service.js';
import { rangerMessages, recalculer } from '../messages/copie.js';
import { boiteDe, creerBoite } from '../messages/passage.js';
import {
  creerRedaction,
  listerRedactions,
  modifierRedaction,
  supprimerRedaction,
} from '../messages/redaction.js';
import type { MessageLu } from '../messages/types.js';
import { prospectionOccurrences } from '../prospection/schema.js';
import { deposerMail } from './dans-mails.js';
import { deposerSujet } from './depot.js';
import { preparerReponse } from './reponse-preparee.js';
import { marquerTraite } from './service.js';

const HEURE = 3_600_000;
const CLE = 'gmail:fil-fictif-1';

describe('Inbox : un mail à répondre se traite dans Mails', () => {
  let t: TestApp;
  let siege: Instance;

  const dans = <T>(fn: Parameters<typeof withInstance<T>>[2]) =>
    withInstance(t.app.db, siege.id, fn);
  const ilYA = (heures: number) => new Date(Date.now() - heures * HEURE);
  const recevoir = (cle: string, plus: Partial<MessageLu> = {}) =>
    dans(async (tx) => {
      const boite = (await boiteDe(tx))!;
      const m = messageFictif(cle, { cleFil: 'fil-fictif-1', recuLe: ilYA(30), ...plus });
      await recalculer(tx, boite, await rangerMessages(tx, boite, [m], new Date()));
    });
  const deposer = (cle = CLE) => dans((tx) => deposerMail(tx, cle));
  const preparer = (texte: string) => dans((tx) => preparerReponse(tx, CLE, { texte }));
  const redactions = () => dans(listerRedactions);
  const entree = () =>
    dans((tx) =>
      deposerSujet(tx, {
        type: 'mail_a_repondre',
        titre: 'Répondre à Paul',
        origine: 'messagerie',
        source: 'routine',
        sourceId: CLE,
      }),
    );
  const premierMail = async () =>
    (await t.owner.pool.query<{ id: string }>("select id from mail_messages where cle = 'm1'"))
      .rows[0]!.id;

  beforeAll(async () => {
    t = await setupTestApp();
    siege = await createInstance(t.owner.db, { slug: 'siege', nom: 'Siège', type: 'propre' });
  });
  afterAll(() => t.drop());
  beforeEach(async () => {
    for (const table of ['sujets', 'mail_boites', 'prospection_occurrences'])
      await t.owner.pool.query(`delete from ${table}`);
    await dans((tx) => configureConnexion(tx, { kind: 'messagerie', fournisseur: 'gmail' }));
    await creerBoite(t.app.db, siege, 'moi@exemple.example');
    await t.owner.pool.query('update mail_boites set copie_finie_at = now(), releve_at = now()');
    await recevoir('m1');
  });

  it('n’ouvre pas d’entrée, et la réponse préparée attend dans la conversation', async () => {
    expect(await deposer()).toBe('cree');
    expect(await preparer('Bonjour Paul,\n\nMardi me convient.')).toEqual({
      statut: 'enregistree',
    });
    expect(await redactions()).toMatchObject([
      { corps: '<p>Bonjour Paul,</p><p>Mardi me convient.</p>', claude: true, mode: 'repondre' },
    ]);
    expect(await deposer()).toBe('existant');
    const { rows } = await t.owner.pool.query('select id from sujets');
    expect(rows).toEqual([]);
  });

  it('ne refait pas une réponse que Marc a jetée, jusqu’au prochain mail reçu', async () => {
    await deposer();
    await preparer('Première réponse.');
    await dans(async (tx) => supprimerRedaction(tx, (await listerRedactions(tx))[0]!.id));
    expect(await deposer()).toBe('existant');
    // La routine insiste : rien ne revient.
    await preparer('Encore.');
    expect(await redactions()).toEqual([]);
    await recevoir('m2', { recuLe: new Date(Date.now() + 1000) });
    expect(await deposer()).toBe('cree');
  });

  it('remplace une réponse de Claude dépassée par un nouveau mail, et répond à ce mail', async () => {
    await deposer();
    await preparer('Réponse au premier mail.');
    await recevoir('m2', { recuLe: new Date(Date.now() + 1000) });
    expect(await deposer()).toBe('cree');
    await preparer('Réponse au second mail.');
    const [r, ...autres] = await redactions();
    expect(autres).toEqual([]);
    expect(r).toMatchObject({ corps: '<p>Réponse au second mail.</p>', claude: true });
    expect(r!.source).not.toBe(await premierMail());
  });

  it('laisse la réponse que Marc a commencée', async () => {
    await dans(async (tx) => {
      const r = (await creerRedaction(tx, { mode: 'repondre', messageId: await premierMail() }))!;
      await modifierRedaction(tx, r.id, { corps: '<p>Écrit par Marc.</p>' });
    });
    expect(await deposer()).toBe('existant');
    await preparer('Écrit par la routine.');
    expect(await redactions()).toMatchObject([{ corps: '<p>Écrit par Marc.</p>', claude: false }]);
  });

  it('ne prépare rien pour un mail déjà réglé dans l’Inbox', async () => {
    const { id } = await entree();
    await marquerTraite(t.app.db, siege, id);
    expect(await deposer()).toBe('existant');
  });

  it('garde l’entrée encore ouverte', async () => {
    await entree();
    expect(await deposer()).toBeNull();
  });

  it.each<[string, () => Promise<unknown>]>([
    ['archivée', () => t.owner.pool.query('update mail_conversations set en_boite = false')],
    ['en spam', () => t.owner.pool.query('update mail_conversations set spam = true')],
    [
      'sans réponse attendue',
      () => t.owner.pool.query('update mail_conversations set attend_reponse = false'),
    ],
    [
      'dont la copie s’est arrêtée',
      () => t.owner.pool.query("update mail_boites set releve_at = now() - interval '2 days'"),
    ],
    [
      'dont la copie n’est pas finie',
      () => t.owner.pool.query('update mail_boites set copie_finie_at = null'),
    ],
    [
      'copiée d’une autre messagerie que celle branchée',
      () => dans((tx) => configureConnexion(tx, { kind: 'messagerie', fournisseur: 'infomaniak' })),
    ],
    [
      'qui répond à une campagne',
      () =>
        t.owner.db.insert(prospectionOccurrences).values({
          instanceId: siege.id,
          mode: 'relance',
          contactNom: 'Paul Fictif',
          theme: 'Test fictif',
          touche: 1,
          etat: 'envoye',
          threadId: 'fil-fictif-1',
        }),
    ],
  ])('laisse à l’Inbox une conversation %s', async (_cas, preparerCas) => {
    await preparerCas();
    expect(await deposer()).toBeNull();
  });

  it('ne regarde que les mails', async () => {
    expect(await deposer('agenda:fil-fictif-1')).toBeNull();
    expect(await deposer('gmail:inconnu')).toBeNull();
  });
});
