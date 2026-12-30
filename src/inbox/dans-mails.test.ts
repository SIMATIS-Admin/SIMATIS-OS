import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { messageFictif } from '../../test/message-fictif.js';
import { configureConnexion } from '../connexions/service.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { createInstance } from '../instances/service.js';
import { demanderAClaude, poserReponses, recevoirDeClaude } from '../messages/claude.js';
import { rangerMessages, recalculer } from '../messages/copie.js';
import { boiteDe, creerBoite, effacerBoite } from '../messages/passage.js';
import {
  creerRedaction,
  listerRedactions,
  modifierRedaction,
  supprimerRedaction,
} from '../messages/redaction.js';
import type { MessageLu } from '../messages/types.js';
import { prospectionOccurrences } from '../prospection/schema.js';
import { deposerMail, filsDecides, rejoindreMails, rouvrirSortie } from './dans-mails.js';
import { deposerSujet } from './depot.js';
import { preparerReponse } from './reponse-preparee.js';
import { sujetsTraites } from './report.js';
import { listInbox, marquerTraite, remettreATraiter } from './service.js';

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

  describe('ce que Marc a décidé dans Mails', () => {
    it.each([
      ['« Pas de réponse à faire »', 'sans_reponse_at = now()'],
      ['mis en attente', "attente_at = dernier_at, attente_jusqua = now() + interval '3 days'"],
    ])('%s : la routine ne le redemande pas', async (_cas, valeurs) => {
      await deposer();
      await t.owner.pool.query(`update mail_conversations set ${valeurs}`);
      expect(await deposer()).toBe('existant');
      expect(await dans(filsDecides)).toEqual(new Set(['fil-fictif-1']));
    });

    it('vaut jusqu’au prochain mail reçu', async () => {
      await t.owner.pool.query('update mail_conversations set sans_reponse_at = now()');
      await recevoir('m2', { recuLe: new Date(Date.now() + 1000) });
      expect(await deposer()).toBe('cree');
      expect(await dans(filsDecides)).toEqual(new Set());
    });
  });

  describe('après trente jours sans réponse', () => {
    const vieillir = () =>
      t.owner.pool.query("update mail_conversations set dernier_at = now() - interval '40 days'");

    it('un mail signalé par la routine reste dans « À répondre »', async () => {
      await deposer();
      await vieillir();
      expect(await deposer()).toBe('cree');
    });

    it('celui dont l’entrée a quitté l’Inbox aussi', async () => {
      await entree();
      expect(await dans(rejoindreMails)).toBe(1);
      await vieillir();
      expect(await deposer()).toBe('cree');
    });

    it('un ancien mail jamais signalé n’y est pas : l’Inbox le prend', async () => {
      await vieillir();
      expect(await deposer()).toBeNull();
    });
  });

  it('laisse la réponse que Marc vient de demander à Claude, prête ou attendue', async () => {
    await deposer();
    const { rows } = await t.owner.pool.query<{ id: string }>('select id from mail_conversations');
    const conversation = rows[0]!.id;
    await dans((tx) => demanderAClaude(tx, conversation, 'Dis-lui non, propose mars.'));
    expect(await preparer('Oui, mardi.')).toEqual({ statut: 'introuvable' });
    const demande = await t.owner.pool.query<{ le: Date }>(
      'select demande_at as le from mail_demandes',
    );
    await dans((tx) =>
      recevoirDeClaude(tx, conversation, demande.rows[0]!.le.toISOString(), {
        mot: null,
        reponse: 'Non, plutôt en mars.',
      }),
    );
    expect(await preparer('Oui, mardi.')).toEqual({ statut: 'introuvable' });
    expect(await redactions()).toMatchObject([{ corps: '<p>Non, plutôt en mars.</p>' }]);
  });

  it('jetée après un nouveau mail, une réponse de Claude ne revient pas non plus', async () => {
    await deposer();
    await preparer('Réponse au premier mail.');
    await recevoir('m2', { recuLe: new Date() });
    await dans(async (tx) => supprimerRedaction(tx, (await listerRedactions(tx))[0]!.id));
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

  describe('Entrées déjà ouvertes', () => {
    const rejoindre = () => dans(rejoindreMails);
    const poser = () => dans(poserReponses);
    const lue = async (id: string) =>
      (
        await t.owner.pool.query<{ statut: string; issue: string | null; par: string | null }>(
          'select statut, issue, traite_par as par from sujets where id = $1',
          [id],
        )
      ).rows[0]!;

    it('quittent l’Inbox en laissant leur réponse dans la conversation', async () => {
      const { id } = await entree();
      await preparer('Bonjour Paul.');
      expect(await rejoindre()).toBe(1);
      expect(await lue(id)).toEqual({ statut: 'sans_suite', issue: 'dans_mails', par: 'os' });
      expect(await listInbox(t.app.db, siege, 'ouvertes')).toEqual([]);
      // Le passage suivant efface les réponses des entrées closes : pas celle-ci.
      await poser();
      expect(await redactions()).toMatchObject([{ corps: '<p>Bonjour Paul.</p>', claude: true }]);
      expect(await rejoindre()).toBe(0);
      expect(await deposer()).toBe('existant');
      // Rien à reporter dans le second cerveau : le mail n'est pas traité.
      expect(await dans(sujetsTraites)).toEqual([]);
    });

    it('partent sans réponse préparée : la routine peut encore l’écrire', async () => {
      await entree();
      expect(await rejoindre()).toBe(1);
      expect(await deposer()).toBe('cree');
      await preparer('Écrite après coup.');
      expect(await redactions()).toMatchObject([{ corps: '<p>Écrite après coup.</p>' }]);
    });

    it('ne ramènent pas une réponse que Marc avait jetée', async () => {
      await entree();
      await preparer('Bonjour Paul.');
      await dans(async (tx) => supprimerRedaction(tx, (await listerRedactions(tx))[0]!.id));
      expect(await rejoindre()).toBe(1);
      expect(await deposer()).toBe('existant');
      await preparer('Encore.');
      expect(await redactions()).toEqual([]);
    });

    it('restent quand Marc les a remises à traiter', async () => {
      const { id } = await entree();
      await rejoindre();
      await remettreATraiter(t.app.db, siege, id);
      expect(await rejoindre()).toBe(0);
      expect((await lue(id)).statut).toBe('a_traiter');
    });

    it.each<[string, string]>([
      ['où Marc a écrit', "brouillon = 'Mes notes'"],
      ['suivie', 'suivi = true'],
      ['mise en attente', "revient_le = now() + interval '1 day'"],
      ['que Marc a modifiée', `tri = '{"etat":"ecarte","le":"2026-12-29"}'`],
      ['à laquelle Claude propose autre chose', `tri = '{"etat":"propose","decision":"tache"}'`],
      ['déposée par autre chose que la routine', "source = 'manuel'"],
      ['qui n’est pas un mail à répondre', "type = 'devis'"],
    ])('garde une entrée %s', async (_cas, valeurs) => {
      const { id } = await entree();
      await t.owner.pool.query(`update sujets set ${valeurs}`);
      expect(await rejoindre()).toBe(0);
      expect((await lue(id)).statut).toBe('a_traiter');
    });

    it('gardent leur place quand Mails ne montre pas la conversation', async () => {
      const { id } = await entree();
      await t.owner.pool.query('update mail_conversations set en_boite = false');
      expect(await rejoindre()).toBe(0);
      expect((await lue(id)).statut).toBe('a_traiter');
    });

    it('gardent leur place tant que leur réponse n’a pas pu être posée', async () => {
      const { id } = await entree();
      await t.owner.pool.query(
        `update sujets set reponse_preparee = '{"texte":"Prête","prepareeLe":"2026-12-29T08:00:00Z"}'`,
      );
      expect(await rejoindre()).toBe(0);
      expect((await lue(id)).statut).toBe('a_traiter');
    });
  });

  describe('Une entrée partie dans Mails revient quand Mails ne montre plus le mail', () => {
    const etat = async () =>
      (
        await t.owner.pool.query<{ statut: string; issue: string | null }>(
          'select statut, issue from sujets',
        )
      ).rows;
    const partie = async () => {
      const { id } = await entree();
      await preparer('Bonjour Paul.');
      expect(await dans(rejoindreMails)).toBe(1);
      return id;
    };

    it('la routine la rouvre, une seule fois', async () => {
      const id = await partie();
      await t.owner.pool.query("update mail_boites set releve_at = now() - interval '2 days'");
      expect(await deposer()).toBeNull();
      expect(await dans((tx) => rouvrirSortie(tx, CLE))).toBe(id);
      expect(await etat()).toEqual([{ statut: 'a_traiter', issue: null }]);
      expect(await dans((tx) => rouvrirSortie(tx, CLE))).toBeNull();
      // La copie reprend : le mail se revoit dans Mails, l'entrée repart.
      await t.owner.pool.query('update mail_boites set releve_at = now()');
      expect(await dans(rejoindreMails)).toBe(1);
    });

    it('pas celle que Marc a traitée', async () => {
      const { id } = await entree();
      await marquerTraite(t.app.db, siege, id);
      expect(await dans((tx) => rouvrirSortie(tx, CLE))).toBeNull();
    });

    it('effacer la copie des mails les rend toutes à l’Inbox', async () => {
      await partie();
      await effacerBoite(t.app.db, siege);
      expect(await etat()).toEqual([{ statut: 'a_traiter', issue: null }]);
    });

    it('sauf celles que Marc a réglées dans Mails', async () => {
      await partie();
      await t.owner.pool.query('update mail_conversations set sans_reponse_at = now()');
      await effacerBoite(t.app.db, siege);
      expect(await etat()).toEqual([{ statut: 'sans_suite', issue: 'dans_mails' }]);
    });
  });

  it('ne regarde que les mails', async () => {
    expect(await deposer('agenda:fil-fictif-1')).toBeNull();
    expect(await deposer('gmail:inconnu')).toBeNull();
  });
});
