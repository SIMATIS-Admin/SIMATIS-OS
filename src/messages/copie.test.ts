import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { messageFictif } from '../../test/message-fictif.js';
import { fabrique } from '../../test/transfert.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { createInstance } from '../instances/service.js';
import { enTexte } from '../mail/en-texte.js';
import {
  chercher,
  normaliser,
  rangerEtats,
  rangerLibelles,
  rangerMessages,
  recalculer,
  retirerMessages,
} from './copie.js';
import {
  mailBoites,
  mailConversations,
  mailLibelles,
  mailMessageLibelles,
  mailMessages,
  type Boite,
} from './schema.js';
import type { MessageLu } from './types.js';

const MOI = 'moi@exemple.example';
const paul = { nom: 'Paul Fictif', adresse: 'paul@acme.example' };
const lea = { nom: 'Léa Fictive', adresse: 'lea@acme.example' };
const moi = { nom: 'Moi', adresse: MOI };
const jour = (n: number) => new Date(Date.UTC(2026, 11, n, 9));

const message = (cle: string, plus: Partial<MessageLu> = {}) =>
  messageFictif(cle, { cleFil: 'fil-1', ...plus });

describe('Copie de la boîte mail', () => {
  let t: TestApp;
  let siege: Instance;
  let autre: Instance;
  let boite: Boite;
  let boiteAutre: Boite;

  const dans = <T>(i: Instance, fn: Parameters<typeof withInstance<T>>[2]) =>
    withInstance(t.app.db, i.id, fn);
  const creerBoite = (i: Instance, adresse: string) =>
    dans(i, async (tx) => {
      const [b] = await tx
        .insert(mailBoites)
        .values({ instanceId: i.id, adresse, alias: ['contact@exemple.example'] })
        .returning();
      return b!;
    });
  const ranger = (lus: MessageLu[], b = boite, i = siege) =>
    dans(i, async (tx) => {
      const touchees = await rangerMessages(tx, b, lus, new Date());
      await recalculer(tx, b, touchees);
    });
  const retirer = (cles: string[]) =>
    dans(siege, async (tx) => recalculer(tx, boite, await retirerMessages(tx, boite, cles)));
  const conversations = (i = siege) =>
    dans(i, (tx) => tx.select().from(mailConversations).orderBy(mailConversations.cleFil));
  const seule = async () => {
    const liste = await conversations();
    expect(liste).toHaveLength(1);
    return liste[0]!;
  };

  beforeAll(async () => {
    t = await setupTestApp();
    siege = await createInstance(t.owner.db, { slug: 'siege', nom: 'Siège', type: 'propre' });
    autre = await createInstance(t.owner.db, { slug: 'autre', nom: 'Autre', type: 'mandat' });
  });
  beforeEach(async () => {
    await t.owner.pool.query('delete from mail_boites');
    boite = await creerBoite(siege, MOI);
    boiteAutre = await creerBoite(autre, 'autre@exemple.example');
  });
  afterAll(() => t.drop());

  it('regroupe par fil et compte les non lus', async () => {
    await ranger([
      message('a', { recuLe: jour(1), lu: true }),
      message('b', { recuLe: jour(2), de: lea, objet: 'Re: Étude du site' }),
      message('c', { cleFil: 'fil-2', recuLe: jour(3) }),
    ]);
    const [un, deux] = await conversations();
    expect(un).toMatchObject({
      nbMessages: 2,
      nonLus: 1,
      objet: 'Étude du site',
      extrait: 'Extrait b',
      dernierAt: jour(2),
      enBoite: true,
      interlocuteurs: [paul, lea],
      moi: false,
      dernierDeMoi: false,
    });
    expect(deux).toMatchObject({ nbMessages: 1, nonLus: 1 });
  });

  it('ne double pas un message relu, et suit son changement d’état', async () => {
    const piece = { cle: '1', nom: 'a.pdf', type: 'application/pdf', taille: 3, cid: null };
    await ranger([message('a', { pieces: [piece] })]);
    await ranger([message('a', { pieces: [piece], lu: true, emplacements: [], suivi: true })]);
    expect(await seule()).toMatchObject({
      nbMessages: 1,
      nonLus: 0,
      enBoite: false,
      suivi: true,
      pieces: true,
    });
    const { rows } = await t.owner.pool.query('select count(*)::int as n from mail_pieces');
    expect(rows[0]).toEqual({ n: 1 });
  });

  it('suit un message que le fournisseur change de fil', async () => {
    await ranger([message('a'), message('b', { cleFil: 'fil-2' })]);
    await ranger([message('b')]);
    expect(await seule()).toMatchObject({ cleFil: 'fil-1', nbMessages: 2 });
  });

  it('garde plusieurs libellés par message et ignore un libellé inconnu', async () => {
    await dans(siege, (tx) =>
      rangerLibelles(tx, boite, [
        { cle: 'L1', nom: 'Clients/Acme', fond: '#16a765', encre: '#ffffff' },
        { cle: 'L2', nom: 'Divers', fond: null, encre: null },
      ]),
    );
    await ranger([message('a', { libelles: ['L1', 'L2', 'inconnu'] })]);
    await ranger([message('a', { libelles: ['L1', 'L2'] })]);
    const lister = async () =>
      (
        await t.owner.pool.query<{ nom: string }>(
          `select l.nom from mail_message_libelles x join mail_libelles l on l.id = x.libelle_id order by 1`,
        )
      ).rows.map((r) => r.nom);
    expect(await lister()).toEqual(['Clients/Acme', 'Divers']);
    // Renommé chez le fournisseur, puis supprimé.
    await dans(siege, (tx) =>
      rangerLibelles(tx, boite, [{ cle: 'L1', nom: 'Clients/Acme SA', fond: null, encre: null }]),
    );
    expect(await lister()).toEqual(['Clients/Acme SA']);
  });

  it('dit si la conversation attend une réponse', async () => {
    const cas: [string, Partial<MessageLu>[], boolean][] = [
      ['une personne m’écrit', [{}], true],
      ['à un de mes alias', [{ a: [{ nom: null, adresse: 'contact@exemple.example' }] }], true],
      ['je suis en copie', [{ a: [lea], cc: [moi] }], false],
      ['envoi automatique', [{ automatique: true }], false],
      ['j’ai répondu', [{}, { de: moi, a: [paul], emplacements: ['envoyes'] }], false],
      [
        'j’ai commencé un brouillon',
        [{}, { de: moi, a: [paul], emplacements: ['brouillons'] }],
        true,
      ],
      ['je m’écris à moi-même', [{ de: moi, emplacements: ['boite', 'envoyes'] }], false],
    ];
    for (const [i, [, messages]] of cas.entries())
      await ranger(
        messages.map((m, n) =>
          message(`c${i}-${n}`, { cleFil: `fil-${i}`, recuLe: jour(n + 1), ...m }),
        ),
      );
    const obtenu = await conversations();
    for (const [i, [nom, , attendu]] of cas.entries())
      expect([nom, obtenu.find((c) => c.cleFil === `fil-${i}`)?.attendReponse]).toEqual([
        nom,
        attendu,
      ]);
  });

  it('ne met pas en avant un brouillon quand il existe un autre message', async () => {
    await ranger([
      message('a', { recuLe: jour(1) }),
      message('b', {
        recuLe: jour(2),
        de: moi,
        a: [paul],
        extrait: 'Brouillon',
        lu: true,
        emplacements: ['brouillons'],
      }),
    ]);
    expect(await seule()).toMatchObject({
      dernierAt: jour(1),
      extrait: 'Extrait a',
      brouillon: true,
      nbMessages: 2,
    });
  });

  it('nomme les destinataires quand je suis seul à écrire', async () => {
    await ranger([message('a', { de: moi, a: [paul, lea], emplacements: ['envoyes'], lu: true })]);
    expect(await seule()).toMatchObject({
      interlocuteurs: [paul, lea],
      moi: true,
      dernierDeMoi: true,
      envoye: true,
    });
  });

  it('ne range en indésirable ou en corbeille que si tous les messages y sont', async () => {
    await ranger([
      message('a', { emplacements: ['corbeille'] }),
      message('b', { recuLe: jour(2) }),
      message('c', { cleFil: 'fil-2', emplacements: ['spam'] }),
    ]);
    const [un, deux] = await conversations();
    expect(un).toMatchObject({ corbeille: false, spam: false });
    expect(deux).toMatchObject({ spam: true, corbeille: false, enBoite: false });
  });

  it('supprime la conversation vidée de ses messages', async () => {
    await ranger([message('a'), message('b', { recuLe: jour(2) })]);
    await retirer(['b', 'jamais vu']);
    expect(await seule()).toMatchObject({ nbMessages: 1, extrait: 'Extrait a' });
    await retirer(['a']);
    expect(await conversations()).toEqual([]);
  });

  it('ne touche ni au contact choisi à la main ni à « pas de réponse à faire »', async () => {
    const contactId = await fabrique(t).contact(siege, 'Paul Fictif');
    await ranger([message('a')]);
    await dans(siege, (tx) =>
      tx.update(mailConversations).set({ contactId, sansReponseAt: jour(5) }),
    );
    await ranger([message('b', { recuLe: jour(2) })]);
    expect(await seule()).toMatchObject({ contactId, sansReponseAt: jour(5), nbMessages: 2 });
  });

  it('range un mail au caractère nul et aux en-têtes démesurés', async () => {
    await ranger([
      message('a', {
        objet: 'Ob\u0000jet',
        texte: 'a\u0000b',
        html: 'x'.repeat(1_200_000),
        messageId: `<${'é'.repeat(10_000)}@acme.example>`,
        de: { nom: 'N'.repeat(10_000), adresse: 'paul@acme.example' },
      }),
    ]);
    const [m] = await dans(siege, (tx) =>
      tx
        .select({
          objet: mailMessages.objet,
          texte: mailMessages.texte,
          html: mailMessages.html,
          tronque: mailMessages.tronque,
          messageId: mailMessages.messageId,
        })
        .from(mailMessages),
    );
    expect(m).toMatchObject({ objet: 'Objet', texte: 'ab', tronque: true });
    expect(m?.html).toHaveLength(1_000_000);
    expect(m?.messageId?.length).toBeLessThanOrEqual(1000);
  });

  it('ne coupe pas un emoji en deux, ce que la base refuse', async () => {
    const nom = `${'a'.repeat(799)}😀`;
    await ranger([message('a', { de: { nom, adresse: 'paul@acme.example' }, objet: nom })]);
    expect((await seule()).objet).toMatch(/^a{799}/);
  });

  it.each([
    ['<p>Bon<b>jour</b></p><p>Paul &nbsp;Fictif</p>', ' Bonjour  Paul  Fictif '],
    ['<style>p { color: red }</style>Texte<SCRIPT>x > 1</SCRIPT >fin', ' Texte fin'],
    ['avant<style>jamais fermé', 'avant '],
    ['reste < à lire', 'reste < à lire'],
  ])('tire le texte de %s', (html, texte) => {
    expect(enTexte(html)).toBe(texte);
  });

  it.each([['<'], ['<img '], ['<style>'], ['<!--'], ['&nbsp']])(
    'lit sans s’éterniser un mail fabriqué avec %s',
    (motif) => {
      const debut = performance.now();
      enTexte(motif.repeat(Math.ceil(1_000_000 / motif.length)));
      expect(performance.now() - debut).toBeLessThan(1000);
    },
  );

  it('retrouve un mail par ses mots, sans accents ni ponctuation', async () => {
    expect(normaliser('Étude d’été, paul@acme.example — Cœur')).toBe(
      'etude d ete paul acme example coeur',
    );
    await ranger([
      message('a', { recuLe: jour(1) }),
      message('b', { cleFil: 'fil-2', recuLe: jour(3), texte: null, html: '<b>Réu</b>nion' }),
      message('c', { cleFil: 'fil-3', recuLe: jour(4), emplacements: ['corbeille'] }),
      message('d', {
        cleFil: 'fil-4',
        recuLe: new Date(Date.UTC(2026, 10, 15)),
        objet: 'Sans rapport',
        de: { nom: null, adresse: 'x@autre.example' },
        pieces: [
          { cle: '1', nom: 'Devis_étude.pdf', type: 'application/pdf', taille: 1, cid: null },
        ],
      }),
    ]);
    const fils = async (saisie: string) => {
      const ids = await dans(siege, (tx) => chercher(tx, saisie));
      const liste = await conversations();
      return ids.map((id) => liste.find((c) => c.id === id)?.cleFil);
    };
    expect(await fils('etude acme')).toEqual(['fil-2', 'fil-1']);
    expect(await fils('ÉTU')).toEqual(['fil-2', 'fil-1', 'fil-4']);
    expect(await fils('devis')).toEqual(['fil-4']);
    expect(await fils('introuvable')).toEqual([]);
    expect(await fils(" a' & ! ( :* ")).toEqual(expect.any(Array));
    expect(await fils('  ')).toEqual([]);
  });

  it('isole deux instances, recherche comprise', async () => {
    await ranger([message('a')]);
    await ranger([message('a', { objet: 'Étude voisine' })], boiteAutre, autre);
    expect(await conversations(autre)).toHaveLength(1);
    expect(await dans(autre, (tx) => chercher(tx, 'voisine'))).toHaveLength(1);
    expect(await dans(siege, (tx) => chercher(tx, 'voisine'))).toEqual([]);
    const { rows } = await t.app.pool.query(
      "select mail_chercher(to_tsquery('simple', 'etude:*'))",
    );
    expect(rows).toEqual([]);
    expect(
      await dans(siege, (tx) =>
        tx
          .select({ id: mailMessages.id })
          .from(mailMessages)
          .where(and(eq(mailMessages.boiteId, boiteAutre.id))),
      ),
    ).toEqual([]);
  });

  it('ferme les mails au rôle de lecture des outils MCP', async () => {
    const client = await t.app.pool.connect();
    try {
      for (const requete of [
        "select mail_chercher(to_tsquery('simple', 'etude:*'))",
        'select 1 from mail_messages',
        'select 1 from mail_conversations',
      ]) {
        await client.query('begin');
        await client.query(`set local role ${t.lectureRole}`);
        await expect(client.query(requete)).rejects.toThrow(/permission denied/);
        await client.query('rollback');
      }
    } finally {
      client.release();
    }
    const { rows } = await t.owner.pool.query(
      `select viewname from pg_views where schemaname = 'public' and definition like '%mail\\_%'`,
    );
    expect(rows).toEqual([]);
  });

  describe('chez un fournisseur sans conversations ni libellés', () => {
    const id = (cle: string) => `<${cle}@acme.example>`;
    const nu = (cle: string, plus: Partial<MessageLu> = {}) =>
      message(cle, { cleFil: null, libellesQuittes: [], ...plus });
    const fils = async () => {
      const lignes = await dans(siege, (tx) =>
        tx
          .select({ cle: mailMessages.cle, fil: mailMessages.conversationId })
          .from(mailMessages)
          .orderBy(mailMessages.cle),
      );
      const noms = [...new Set(lignes.map((l) => l.fil))];
      return Object.fromEntries(lignes.map((l) => [l.cle, noms.indexOf(l.fil)]));
    };
    const libellesDe = async (cle: string) =>
      (
        await dans(siege, (tx) =>
          tx
            .select({ nom: mailLibelles.nom })
            .from(mailMessageLibelles)
            .innerJoin(mailLibelles, eq(mailLibelles.id, mailMessageLibelles.libelleId))
            .innerJoin(mailMessages, eq(mailMessages.id, mailMessageLibelles.messageId))
            .where(eq(mailMessages.cle, cle))
            .orderBy(mailLibelles.nom),
        )
      ).map((l) => l.nom);

    it('retrouve la conversation d’une réponse par ce qu’elle cite', async () => {
      await ranger([nu('a'), nu('b', { enReponseA: id('a') })]);
      await ranger([nu('c', { references: [id('a'), id('b')] }), nu('z')]);
      expect(await fils()).toEqual({ a: 0, b: 0, c: 0, z: 1 });
    });

    it('rassemble des réponses arrivées avant le mail auquel elles répondent', async () => {
      await ranger([nu('d', { enReponseA: id('b') }), nu('c', { enReponseA: id('a') })]);
      expect(await fils()).toEqual({ c: 0, d: 1 });
      await dans(siege, (tx) =>
        tx
          .update(mailConversations)
          .set({ sansReponseAt: jour(5) })
          .where(eq(mailConversations.cleFil, 'd')),
      );
      await ranger([nu('b', { enReponseA: id('a') })]);
      expect(await fils()).toEqual({ b: 0, c: 0, d: 0 });
      // Le choix fait sur une des deux conversations reste.
      expect((await seule()).sansReponseAt).toEqual(jour(5));
      await ranger([nu('a')]);
      expect(await fils()).toEqual({ a: 0, b: 0, c: 0, d: 0 });
      expect(await seule()).toMatchObject({ nbMessages: 4 });
    });

    it('ne change pas de conversation quand un mail est relu', async () => {
      await ranger([nu('a'), nu('b', { enReponseA: id('a') })]);
      const [avant] = await conversations();
      await ranger([nu('a', { lu: true }), nu('b', { enReponseA: id('a'), lu: true })]);
      expect(await seule()).toMatchObject({ id: avant!.id, nonLus: 0 });
    });

    it('rejoint une conversation copiée de Gmail', async () => {
      await ranger([message('g1', { cleFil: 'fil-gmail', messageId: id('g1') })]);
      await ranger([nu('n1', { enReponseA: id('g1') })]);
      expect(await seule()).toMatchObject({ cleFil: 'fil-gmail', nbMessages: 2 });
    });

    it('ajoute et retire les libellés des dossiers sans toucher aux autres', async () => {
      const [acme, perso] = await dans(siege, (tx) =>
        tx
          .insert(mailLibelles)
          .values(
            ['Acme', 'Perso'].map((nom) => ({
              instanceId: siege.id,
              boiteId: boite.id,
              cle: nom,
              nom,
            })),
          )
          .returning(),
      );
      await ranger([nu('a', { libelles: ['Acme'] })]);
      await dans(siege, async (tx) => {
        const [m] = await tx.select().from(mailMessages);
        await tx
          .insert(mailMessageLibelles)
          .values({ instanceId: siege.id, messageId: m!.id, libelleId: perso!.id });
      });
      await ranger([nu('a', { libelles: ['Acme'] })]);
      expect(await libellesDe('a')).toEqual(['Acme', 'Perso']);
      await dans(siege, async (tx) => {
        const touchees = await rangerEtats(
          tx,
          boite,
          [
            {
              cle: 'a',
              lu: true,
              suivi: true,
              emplacements: ['corbeille'],
              libelles: [],
              libellesQuittes: ['Acme'],
            },
          ],
          jour(9),
        );
        await recalculer(tx, boite, touchees);
      });
      expect(await libellesDe('a')).toEqual(['Perso']);
      expect(await seule()).toMatchObject({
        corbeille: true,
        suivi: true,
        nonLus: 0,
        enBoite: false,
      });
      expect(acme!.nom).toBe('Acme');
    });

    it('laisse l’OS avoir raison tant que son classement n’est pas chez le fournisseur', async () => {
      await ranger([nu('a')]);
      await dans(siege, (tx) =>
        tx
          .update(mailMessages)
          .set({ emplacements: [], lu: true, aPousserAt: jour(3), aDeplacer: true }),
      );
      await ranger([nu('a', { extrait: 'relu', lu: false })]);
      const etat = {
        cle: 'a',
        lu: false,
        suivi: true,
        emplacements: ['boite' as const],
        libelles: [],
        libellesQuittes: [],
      };
      await dans(siege, (tx) => rangerEtats(tx, boite, [etat], jour(9)));
      const [m] = await dans(siege, (tx) => tx.select().from(mailMessages));
      expect(m).toMatchObject({ extrait: 'relu', emplacements: [], lu: true, suivi: false });
    });

    it('garde les libellés que le fournisseur n’a pas, avec leur couleur', async () => {
      const lire = () =>
        dans(siege, (tx) => tx.select().from(mailLibelles).orderBy(mailLibelles.nom));
      const lui = { ...boite, fournisseur: 'infomaniak' as const };
      await dans(siege, (tx) =>
        rangerLibelles(tx, lui, [{ cle: 'Acme', nom: 'Acme', fond: '#16a765', encre: '#ffffff' }]),
      );
      await dans(siege, (tx) =>
        rangerLibelles(tx, lui, [
          { cle: 'Acme', nom: 'Acme', fond: null, encre: null },
          { cle: 'Neuf', nom: 'Neuf', fond: null, encre: null },
        ]),
      );
      await dans(siege, (tx) => rangerLibelles(tx, lui, []));
      expect((await lire()).map((l) => [l.nom, l.fond])).toEqual([
        ['Acme', '#16a765'],
        ['Neuf', null],
      ]);
    });
  });
});
