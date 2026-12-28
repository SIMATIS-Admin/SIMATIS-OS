import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { messageFictif } from '../../test/message-fictif.js';
import { withInstance } from '../db/context.js';
import { deposerSujet } from '../inbox/depot.js';
import { preparerReponse } from '../inbox/reponse-preparee.js';
import { corrigerSujet } from '../inbox/corriger.js';
import { listInbox, marquerTraite } from '../inbox/service.js';
import type { Instance } from '../instances/schema.js';
import { createInstance } from '../instances/service.js';
import {
  classerSujets,
  demandesAClaude,
  demanderAClaude,
  fermerClaude,
  poserReponses,
  recevoirDeClaude,
  revenirAvantClaude,
} from './claude.js';
import { rangerMessages, recalculer } from './copie.js';
import { conversation } from './lecture.js';
import { boiteDe, creerBoite, effacerBoite } from './passage.js';
import {
  compterRedactions,
  creerRedaction,
  demanderEnvoi,
  listerRedactions,
  modifierRedaction,
  retirerSiVide,
  supprimerRedaction,
} from './redaction.js';
import type { MessageLu } from './types.js';

const MOI = 'moi@exemple.example';
const TEXTE = 'Bonjour Paul,\n\nMardi me convient.\nÀ 10 h ?\n\nMarc';
const HTML = '<p>Bonjour Paul,</p><p>Mardi me convient.<br>À 10 h ?</p><p>Marc</p>';

describe('Claude dans les mails', () => {
  let t: TestApp;
  let siege: Instance;

  const dans = <T>(fn: Parameters<typeof withInstance<T>>[2]) =>
    withInstance(t.app.db, siege.id, fn);
  const recevoir = (cle: string, plus: Partial<MessageLu> = {}) =>
    dans(async (tx) => {
      const boite = (await boiteDe(tx))!;
      const m = messageFictif(cle, { cleFil: 'fil-1', ...plus });
      await recalculer(tx, boite, await rangerMessages(tx, boite, [m], new Date()));
    });
  const fil = async () => {
    const { rows } = await t.owner.pool.query<{ id: string }>(
      "select id from mail_conversations where cle_fil = 'fil-1'",
    );
    return rows[0]!.id;
  };
  const deposer = () =>
    dans((tx) =>
      deposerSujet(tx, {
        type: 'mail_a_repondre',
        titre: 'Répondre à Paul',
        origine: 'messagerie',
        source: 'routine',
        sourceId: 'gmail:fil-1',
      }),
    );
  const preparer = (texte = TEXTE) => dans((tx) => preparerReponse(tx, 'gmail:fil-1', { texte }));
  const poser = () => dans(poserReponses);
  const redactions = () => dans(listerRedactions);
  const sujet = async () => (await listInbox(t.app.db, siege, 'tout'))[0]!;
  const lue = async () => (await dans(async (tx) => conversation(tx, await fil())))!;

  beforeAll(async () => {
    t = await setupTestApp();
    siege = await createInstance(t.owner.db, { slug: 'siege', nom: 'Siège', type: 'propre' });
  });
  afterAll(() => t.drop());
  beforeEach(async () => {
    await t.owner.pool.query('delete from sujets');
    await t.owner.pool.query('delete from mail_boites');
    await creerBoite(t.app.db, siege, MOI);
    await recevoir('m1');
  });

  describe('Réponse préparée par une routine', () => {
    it('se pose dans la conversation, prête à relire', async () => {
      await deposer();
      await preparer();
      const [r, ...autres] = await redactions();
      expect(autres).toEqual([]);
      expect(r).toMatchObject({
        mode: 'repondre',
        conversation: await fil(),
        a: [{ adresse: 'paul@acme.example' }],
        objet: 'Re: Étude du site',
        corps: HTML,
        etat: 'brouillon',
        claude: true,
      });
      // Rien n'attend que le pilote l'ait écrite : elle ne compte pas dans ses brouillons.
      expect(await dans(compterRedactions)).toBe(0);
      await poser();
      expect(await redactions()).toHaveLength(1);
    });

    it('attend que la conversation soit copiée', async () => {
      await t.owner.pool.query('delete from mail_conversations');
      await deposer();
      await preparer();
      expect(await redactions()).toEqual([]);
      await recevoir('m1');
      await poser();
      expect(await redactions()).toHaveLength(1);
    });

    it('traite le texte comme du texte : une balise n’en devient pas une', async () => {
      await deposer();
      await preparer('Prix < 100 & <script>');
      expect((await redactions())[0]!.corps).toBe('<p>Prix &lt; 100 &amp; &lt;script&gt;</p>');
    });

    it('suit la dernière version tant que le pilote n’y a pas touché', async () => {
      await deposer();
      await preparer();
      await preparer('Plus court.');
      expect(await redactions()).toMatchObject([{ corps: '<p>Plus court.</p>', claude: true }]);
      const s = await sujet();
      await corrigerSujet(t.app.db, siege, s.id, { brouillon: 'Repris dans l’Inbox.' });
      await poser();
      expect(await redactions()).toMatchObject([{ corps: '<p>Repris dans l’Inbox.</p>' }]);
    });

    it.each(['a_envoyer', 'a_verifier', 'echec'])(
      'relue et envoyée (%s), elle n’est plus à Claude',
      async (etat) => {
        await deposer();
        await preparer();
        const [r] = await redactions();
        const le = new Date(Date.now() + 86_400_000);
        await dans((tx) => demanderEnvoi(tx, r!.id, { le }));
        await t.owner.pool.query('update mail_redactions set etat = $1', [etat]);
        // Ni reprise par une version plus récente, ni effacée avec l'entrée, ni oubliée à l'écran.
        await preparer('Version deux.');
        await marquerTraite(t.app.db, siege, (await sujet()).id);
        await poser();
        expect(await redactions()).toMatchObject([{ etat, corps: HTML }]);
        expect(await dans(compterRedactions)).toBe(1);
        await expect(effacerBoite(t.app.db, siege)).rejects.toThrow('pas encore parti');
      },
    );

    it('laisse le texte du pilote', async () => {
      await deposer();
      await preparer();
      const [r] = await redactions();
      const touchee = await dans((tx) => modifierRedaction(tx, r!.id, { corps: '<p>À moi</p>' }));
      expect(touchee).toMatchObject({ claude: false });
      expect(await dans(compterRedactions)).toBe(1);
      await preparer('Autre chose.');
      await poser();
      expect(await redactions()).toMatchObject([{ corps: '<p>À moi</p>', claude: false }]);
    });

    it('changer un destinataire ne vaut pas relecture', async () => {
      await deposer();
      await preparer();
      const [r] = await redactions();
      expect(await dans((tx) => modifierRedaction(tx, r!.id, { cc: [] }))).toMatchObject({
        claude: true,
      });
    });

    it('ne s’ajoute pas à une réponse déjà commencée', async () => {
      const { messages } = await lue();
      const mienne = (await dans((tx) =>
        creerRedaction(tx, { mode: 'repondre', messageId: messages[0]!.id }),
      ))!;
      await dans((tx) => modifierRedaction(tx, mienne.id, { corps: '<p>À moi</p>' }));
      await deposer();
      await preparer();
      expect(await redactions()).toMatchObject([{ id: mienne.id, corps: '<p>À moi</p>' }]);
    });

    it('jetée, elle ne revient pas', async () => {
      await deposer();
      await preparer();
      const [r] = await redactions();
      await dans((tx) => supprimerRedaction(tx, r!.id));
      await poser();
      expect(await redactions()).toEqual([]);
      expect(await sujet()).toMatchObject({ statut: 'a_traiter', reponsePreparee: null });
    });

    it('disparaît quand le pilote a répondu d’ailleurs, ou classé l’entrée', async () => {
      await deposer();
      await preparer();
      await recevoir('m2', {
        de: { nom: 'Moi', adresse: MOI },
        emplacements: ['envoyes'],
        recuLe: new Date(Date.now() + 60_000),
      });
      await poser();
      expect(await redactions()).toEqual([]);

      await t.owner.pool.query("delete from mail_messages where cle = 'm2'");
      await poser();
      expect(await redactions()).toHaveLength(1);
      await marquerTraite(t.app.db, siege, (await sujet()).id);
      await poser();
      expect(await redactions()).toEqual([]);
    });

    it('laisse de côté ce qui est à la corbeille ou aux indésirables', async () => {
      await recevoir('m1', { emplacements: ['corbeille'] });
      await deposer();
      await preparer();
      expect(await redactions()).toEqual([]);
    });
  });

  it('une réponse partie classe l’entrée de l’Inbox, avec le texte envoyé', async () => {
    await deposer();
    await preparer();
    await dans(async (tx) => classerSujets(tx, await fil(), '<p>Bonjour Paul,</p><p>Oui.</p>'));
    expect((await listInbox(t.app.db, siege, 'traites'))[0]).toMatchObject({
      statut: 'traite',
      issue: 'reponse',
      brouillon: 'Bonjour Paul,\n\nOui.',
    });
  });

  it('prévient d’un passage resté entre crochets', async () => {
    await deposer();
    await preparer('Rendez-vous le [date à confirmer].');
    const [r] = await redactions();
    expect(await dans((tx) => demanderEnvoi(tx, r!.id, {}))).toEqual({
      aConfirmer: ['Il reste un passage à compléter : [date à confirmer].'],
    });
  });

  describe('Demander à Claude', () => {
    const demander = async (consigne = 'Dis oui') =>
      dans(async (tx) => demanderAClaude(tx, await fil(), consigne));
    const enAttente = () => dans((tx) => demandesAClaude(tx, siege));
    const rendre = async (rendu: Parameters<typeof recevoirDeClaude>[3], demandeLe?: string) => {
      const le = demandeLe ?? (await enAttente())[0]!.demandeLe;
      return dans(async (tx) => recevoirDeClaude(tx, await fil(), le, rendu));
    };

    it('donne à lire la conversation, la personne et la consigne', async () => {
      await recevoir('m2', {
        de: { nom: 'Moi', adresse: MOI },
        emplacements: ['envoyes'],
        texte: 'Je regarde.',
        recuLe: new Date(Date.UTC(2026, 11, 2, 9)),
      });
      await recevoir('m3', {
        texte: null,
        html: '<p>Alors ?</p>',
        recuLe: new Date(Date.UTC(2026, 11, 3, 9)),
      });
      expect(await demander()).toBe('demandee');
      expect(await enAttente()).toMatchObject([
        {
          instance: 'siege',
          conversation: await fil(),
          consigne: 'Dis oui',
          objet: 'Étude du site',
          personne: 'Paul Fictif <paul@acme.example>',
          texte: null,
          messages: [
            { de: 'Paul Fictif', deMoi: false, texte: 'Texte m1' },
            { deMoi: true, texte: 'Je regarde.' },
            { de: 'Paul Fictif', deMoi: false, texte: 'Alors ?' },
          ],
        },
      ]);
      expect((await lue()).claude).toMatchObject({ enCours: true, consigne: 'Dis oui' });
    });

    it('pose la réponse en brouillon, jamais plus', async () => {
      await demander();
      expect(await rendre({ mot: 'Voilà.', reponse: TEXTE })).toBe(true);
      expect(await redactions()).toMatchObject([{ corps: HTML, etat: 'brouillon', claude: true }]);
      expect((await lue()).claude).toMatchObject({
        enCours: false,
        mot: 'Voilà.',
        erreur: null,
        avant: null,
      });
      expect(await enAttente()).toEqual([]);
    });

    it('réécrit la réponse commencée, et sait revenir au texte d’avant', async () => {
      const { messages } = await lue();
      const r = (await dans((tx) =>
        creerRedaction(tx, { mode: 'tous', messageId: messages[0]!.id }),
      ))!;
      await dans((tx) => modifierRedaction(tx, r.id, { corps: '<p>Bonjour, <b>oui</b>.</p>' }));
      await demander('Plus long');
      expect(await enAttente()).toMatchObject([{ texte: 'Bonjour, oui.' }]);
      await rendre({ mot: 'Voilà.', reponse: TEXTE });
      expect(await redactions()).toMatchObject([
        { id: r.id, mode: 'tous', corps: HTML, claude: true },
      ]);
      expect((await lue()).claude).toMatchObject({ avant: '<p>Bonjour, <b>oui</b>.</p>' });
      await dans(async (tx) => revenirAvantClaude(tx, await fil()));
      expect(await redactions()).toMatchObject([
        { id: r.id, corps: '<p>Bonjour, <b>oui</b>.</p>', claude: false },
      ]);
      expect((await lue()).claude).toBeNull();
    });

    it('n’écrase pas un texte changé pendant qu’il écrivait', async () => {
      const { messages } = await lue();
      const r = (await dans((tx) =>
        creerRedaction(tx, { mode: 'repondre', messageId: messages[0]!.id }),
      ))!;
      await dans((tx) => modifierRedaction(tx, r.id, { corps: '<p>Un</p>' }));
      await demander();
      await dans((tx) => modifierRedaction(tx, r.id, { corps: '<p>Deux</p>' }));
      await rendre({ mot: 'Voilà.', reponse: TEXTE });
      expect(await redactions()).toMatchObject([{ corps: '<p>Deux</p>', claude: false }]);
      expect((await lue()).claude?.erreur).toMatch(/a changé/);
    });

    it('n’écrit pas par-dessus une réponse en train de partir', async () => {
      const { messages } = await lue();
      const r = (await dans((tx) =>
        creerRedaction(tx, { mode: 'repondre', messageId: messages[0]!.id }),
      ))!;
      await dans((tx) => modifierRedaction(tx, r.id, { corps: '<p>Un</p>' }));
      await demander();
      const [d] = await enAttente();
      await dans((tx) => demanderEnvoi(tx, r.id, {}));
      expect(await rendre({ mot: 'Voilà.', reponse: TEXTE }, d!.demandeLe)).toBe(false);
      expect(await redactions()).toMatchObject([{ id: r.id, corps: '<p>Un</p>' }]);
    });

    it('une fois la réponse partie, l’échange avec Claude se ferme', async () => {
      await demander();
      await rendre({ mot: 'Voilà.', reponse: TEXTE });
      const [r] = await redactions();
      await dans((tx) => demanderEnvoi(tx, r!.id, {}));
      expect((await lue()).claude).toBeNull();
    });

    it('une réponse ouverte sans rien écrire, puis refermée, ne compte pas pour un changement', async () => {
      const { messages } = await lue();
      const r = (await dans((tx) =>
        creerRedaction(tx, { mode: 'repondre', messageId: messages[0]!.id }),
      ))!;
      await demander();
      await dans((tx) => retirerSiVide(tx, r.id));
      await rendre({ mot: 'Voilà.', reponse: TEXTE });
      expect(await redactions()).toMatchObject([{ corps: HTML, claude: true }]);
      expect((await lue()).claude?.erreur).toBeNull();
    });

    it('le lendemain, l’échange ne se montre plus', async () => {
      await demander('Résume ce mail');
      await rendre({ mot: 'Paul demande une date.', reponse: null });
      await t.owner.pool.query(
        "update mail_demandes set demande_at = demande_at - interval '25 hours'",
      );
      expect((await lue()).claude).toBeNull();
    });

    it('répond aussi sans rien rédiger', async () => {
      await demander('Résume ce mail');
      await rendre({ mot: 'Paul demande une date.', reponse: null });
      expect(await redactions()).toEqual([]);
      expect((await lue()).claude).toMatchObject({ mot: 'Paul demande une date.' });
      await dans(async (tx) => fermerClaude(tx, await fil()));
      expect((await lue()).claude).toBeNull();
    });

    it('une demande à la fois ; abandonnée, sa réponse est ignorée', async () => {
      await demander();
      expect(await demander('Autre')).toBe('occupe');
      const [d] = await enAttente();
      await dans(async (tx) => fermerClaude(tx, await fil()));
      expect(await rendre({ mot: 'Voilà.', reponse: TEXTE }, d!.demandeLe)).toBe(false);
      expect(await redactions()).toEqual([]);
      expect(await demander('Autre')).toBe('demandee');
      expect(await rendre({ mot: 'Voilà.', reponse: TEXTE }, d!.demandeLe)).toBe(false);
    });

    it('dit ce qui a manqué, et n’attend pas sans fin', async () => {
      await demander();
      await rendre({ erreur: 'Claude n’a pas pu répondre.' });
      expect((await lue()).claude).toMatchObject({
        enCours: false,
        consigne: 'Dis oui',
        erreur: 'Claude n’a pas pu répondre.',
      });
      await demander('Encore');
      await t.owner.pool.query(
        "update mail_demandes set demande_at = demande_at - interval '16 minutes'",
      );
      expect((await lue()).claude).toMatchObject({ enCours: false });
      expect((await lue()).claude?.erreur).toMatch(/n’a pas répondu/);
      expect(await enAttente()).toEqual([]);
      expect(await demander()).toBe('demandee');
    });

    it('ne demande rien sur une conversation absente', async () => {
      expect(
        await dans((tx) => demanderAClaude(tx, '00000000-0000-4000-8000-000000000000', 'Oui')),
      ).toBe('absente');
    });
  });
});
