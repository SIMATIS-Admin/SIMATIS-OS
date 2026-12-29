import { asc, eq } from 'drizzle-orm';
import { ImapFlow } from 'imapflow';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { setupTestApp, type TestApp } from '../../../test/database.js';
import { BOITE, startImap, type TestImap } from '../../../test/imap.js';
import { withInstance } from '../../db/context.js';
import type { Instance } from '../../instances/schema.js';
import { createInstance } from '../../instances/service.js';
import { appliquer, type Geste } from '../gestes.js';
import { creerLibelle, modifierLibelle, supprimerLibelle } from '../libelles.js';
import { creerBoite, passer } from '../passage.js';
import {
  mailBoites,
  mailConversations,
  mailDossiers,
  mailExemplaires,
  mailLibelles,
  mailMessageLibelles,
  mailMessages,
  mailPieces,
} from '../schema.js';
import { piecesDeLOriginal } from '../original.js';
import { sourceInfomaniak } from './source.js';

const DOSSIERS = ['Trash', 'Junk', 'Archive', 'Clients', 'Clients.Acme', 'Perso'];
const jour = (n: number) => new Date(Date.UTC(2026, 11, n, 9));
const H = Date.UTC(2026, 11, 28, 8);

// Un mail écrit à la main, pour choisir jusqu'à son encodage.
const brut = (
  id: string,
  {
    entetes = [] as string[],
    corps = `Bonjour ${id}`,
    le = jour(1),
    type = 'text/plain; charset=utf-8',
  } = {},
) =>
  [
    'From: "Paul Fictif" <paul@acme.example>',
    `To: ${BOITE.user}`,
    ...(entetes.some((e) => /^subject:/i.test(e)) ? [] : [`Subject: Sujet ${id}`]),
    `Message-ID: <${id}@acme.example>`,
    `Date: ${le.toUTCString().replace('GMT', '+0000')}`,
    'MIME-Version: 1.0',
    ...entetes,
    ...(entetes.some((e) => /^content-type:/i.test(e)) ? [] : [`Content-Type: ${type}`]),
    '',
    corps,
  ].join('\n');

describe('La boîte Infomaniak dans la copie', () => {
  let imap: TestImap;
  let t: TestApp;
  let siege: Instance;
  let n: number;

  const secrets = () => ({
    IMAP_USER: BOITE.user,
    IMAP_PASSWORD: BOITE.password,
    IMAP_HOST: imap.serveur.host,
    IMAP_PORT: String(imap.serveur.port),
    IMAP_SECURE: 'non',
  });
  const dans = <T>(fn: Parameters<typeof withInstance<T>>[2]) =>
    withInstance(t.app.db, siege.id, fn);
  // Un passage de la minuterie, avec une source neuve comme en vrai.
  const passe = async (
    { minutes = 1, ...options }: { minutes?: number; maximum?: number; paquet?: number } = {},
    acces: Record<string, string> = {},
  ) => {
    n += minutes;
    const maintenant = new Date(H + n * 60_000);
    const source = sourceInfomaniak(
      { instance: siege, secrets: { ...secrets(), ...acces } },
      t.app.db,
      { ...options, maintenant: () => maintenant },
    );
    return passer(t.app.db, siege, source, maintenant, { toutDeSuite: true });
  };
  const mails = async () => {
    const lignes = await dans((tx) =>
      tx.select().from(mailMessages).orderBy(asc(mailMessages.messageId)),
    );
    const libelles = await dans((tx) =>
      tx
        .select({ messageId: mailMessageLibelles.messageId, nom: mailLibelles.nom })
        .from(mailMessageLibelles)
        .innerJoin(mailLibelles, eq(mailLibelles.id, mailMessageLibelles.libelleId))
        .orderBy(mailLibelles.nom),
    );
    return Object.fromEntries(
      lignes.map((l) => [
        /<(.*)@/.exec(l.messageId ?? '')?.[1] ?? '?',
        { ...l, libelles: libelles.filter((x) => x.messageId === l.id).map((x) => x.nom) },
      ]),
    );
  };
  const vue = async () =>
    Object.fromEntries(
      Object.entries(await mails()).map(([id, m]) => [
        id,
        [...m.emplacements, ...m.libelles.map((l) => `#${l}`), ...(m.lu ? ['lu'] : [])].join(' '),
      ]),
    );
  const boite = async () => (await dans((tx) => tx.select().from(mailBoites)))[0]!;
  const dansDossier = <T>(
    chemin: string,
    fn: (client: Parameters<Parameters<TestImap['avec']>[0]>[0]) => Promise<T>,
  ) =>
    imap.avec(async (client) => {
      const verrou = await client.getMailboxLock(chemin);
      try {
        return await fn(client);
      } finally {
        verrou.release();
      }
    });
  const uidDe = (id: string) => async (client: Parameters<Parameters<TestImap['avec']>[0]>[0]) => {
    const tous = await client.fetchAll('1:*', { uid: true, envelope: true });
    return String(tous.find((m) => m.envelope?.messageId === `<${id}@acme.example>`)!.uid);
  };
  const deplacer = (id: string, de: string, vers: string) =>
    dansDossier(de, async (c) => c.messageMove(await uidDe(id)(c), vers, { uid: true }));

  const vider = (chemin: string) =>
    dansDossier(chemin, async (client) => {
      const uids = await client.search({ all: true }, { uid: true });
      if (uids && uids.length > 0) await client.messageDelete(uids, { uid: true });
    });

  beforeAll(async () => {
    imap = await startImap();
    t = await setupTestApp();
    siege = await createInstance(t.owner.db, { slug: 'siege', nom: 'Siège', type: 'propre' });
  }, 120_000);
  beforeEach(async () => {
    n = 0;
    await t.owner.pool.query('delete from mail_boites');
    // Vidés, jamais supprimés : ce faux serveur coupe la connexion quand on supprime un dossier ouvert.
    await imap.avec(async (client) => {
      const la = (await client.list()).map((d) => d.path);
      for (const d of DOSSIERS) if (!la.includes(d)) await client.mailboxCreate(d);
    });
    for (const d of await imap.avec((client) => client.list())) await vider(d.path);
    await creerBoite(t.app.db, siege, BOITE.user, 'infomaniak');
  });
  afterAll(async () => {
    await t?.drop();
    await imap?.stop();
  });

  it('fait un seul mail de ses exemplaires dans plusieurs dossiers', async () => {
    const m = brut('un');
    await imap.deposer('INBOX', m, jour(1));
    await imap.deposer('Clients.Acme', m, jour(1));
    await imap.deposer('Perso', m, jour(1));
    await imap.deposer('Archive', brut('range'), jour(2), ['\\Seen', '\\Flagged']);
    await imap.deposer('Sent', brut('parti'), jour(3), ['\\Seen']);
    await imap.deposer('Junk', brut('douteux'), jour(4));
    await imap.deposer('Trash', brut('jete'), jour(5), ['\\Seen']);
    expect(await passe()).toBeNull();
    expect(await vue()).toEqual({
      un: 'boite #Clients/Acme #Perso',
      range: 'lu',
      parti: 'envoyes lu',
      douteux: 'spam',
      jete: 'corbeille lu',
    });
    expect((await mails()).range).toMatchObject({ suivi: true, recuLe: jour(2) });
    expect(await boite()).toMatchObject({ total: 5, erreur: null });
    expect((await boite()).copieFinieAt).not.toBeNull();
    const noms = (await dans((tx) => tx.select().from(mailLibelles))).map((l) => l.nom).sort();
    expect(noms).toEqual(expect.arrayContaining(['Clients', 'Clients/Acme', 'Perso']));
    expect(noms).not.toContain('Archive');
  });

  it('suit ce que Marc fait depuis son téléphone', async () => {
    for (const id of ['a', 'b', 'c', 'd']) await imap.deposer('INBOX', brut(id), jour(1));
    await passe();
    await deplacer('a', 'INBOX', 'Clients.Acme');
    await deplacer('b', 'INBOX', 'Trash');
    await dansDossier('INBOX', async (c) =>
      c.messageFlagsAdd(await uidDe('c')(c), ['\\Seen', '\\Flagged'], { uid: true }),
    );
    await passe();
    expect(await vue()).toEqual({ a: '#Clients/Acme', b: 'corbeille', c: 'boite lu', d: 'boite' });
    expect((await mails()).c!.suivi).toBe(true);
    await deplacer('a', 'Clients.Acme', 'Perso');
    await deplacer('b', 'Trash', 'INBOX');
    await dansDossier('INBOX', async (c) =>
      c.messageFlagsRemove(await uidDe('c')(c), ['\\Seen', '\\Flagged'], { uid: true }),
    );
    await passe();
    expect(await vue()).toEqual({ a: '#Perso', b: 'boite', c: 'boite', d: 'boite' });
    expect((await mails()).c!.suivi).toBe(false);
  });

  it('retire un mail effacé pour de bon, au passage d’après seulement', async () => {
    await imap.deposer('INBOX', brut('a'), jour(1));
    await imap.deposer('INBOX', brut('b'), jour(2));
    await passe();
    await dansDossier('INBOX', async (c) => c.messageDelete(await uidDe('a')(c), { uid: true }));
    await passe();
    expect(Object.keys(await mails())).toEqual(['a', 'b']);
    await passe();
    expect(Object.keys(await mails())).toEqual(['b']);
    await passe();
    expect(await dans((tx) => tx.select().from(mailExemplaires))).toHaveLength(1);
  });

  it('voit une étoile posée dans un dossier qui n’annonce rien, au bout d’un moment', async () => {
    await imap.deposer('Perso', brut('a'), jour(1));
    await passe();
    await dansDossier('Perso', async (c) =>
      c.messageFlagsAdd(await uidDe('a')(c), ['\\Flagged'], { uid: true }),
    );
    await passe();
    expect((await mails()).a!.suivi).toBe(false);
    await passe({ minutes: 16 });
    expect((await mails()).a!.suivi).toBe(true);
  });

  it('garde les choix de Marc quand le serveur renumérote un dossier', async () => {
    await imap.deposer('Perso', brut('a'), jour(1));
    await imap.deposer('Perso', brut('b'), jour(2));
    await passe();
    await dans((tx) => tx.update(mailConversations).set({ sansReponseAt: jour(9) }));
    const avant = await dans((tx) => tx.select().from(mailConversations));
    const [validite] = await dans((tx) =>
      tx.select().from(mailDossiers).where(eq(mailDossiers.chemin, 'Perso')),
    );
    await imap.avec((c) => c.mailboxRename('Perso', 'Ancien'));
    await vider('Ancien');
    // La numérotation de ce faux serveur dépend de l'heure, à la seconde.
    await new Promise((suite) => setTimeout(suite, 1100));
    await imap.avec((c) => c.mailboxCreate('Perso'));
    await imap.deposer('Perso', brut('c'), jour(3));
    await imap.deposer('Perso', brut('b'), jour(2));
    await passe();
    const [apres] = await dans((tx) =>
      tx.select().from(mailDossiers).where(eq(mailDossiers.chemin, 'Perso')),
    );
    expect(apres!.uidValidite).not.toBe(validite!.uidValidite);
    await passe();
    expect(Object.keys(await mails())).toEqual(['b', 'c']);
    const conv = await dans((tx) => tx.select().from(mailConversations));
    expect(conv.filter((c) => c.sansReponseAt)).toHaveLength(1);
    expect(avant.map((c) => c.id)).toContain(conv.find((c) => c.sansReponseAt)!.id);
  });

  it('reprend un premier relevé coupé en route, et ne copie qu’une fois tout connu', async () => {
    for (let i = 0; i < 7; i += 1) await imap.deposer('Archive', brut(`m${i}`), jour(i + 1));
    await imap.deposer('INBOX', brut('neuf'), jour(20));
    await passe({ maximum: 3, paquet: 2 });
    expect(await mails()).toEqual({});
    expect((await boite()).copieFinieAt).toBeNull();
    // Le serveur coupe : rien de ce qui est relevé n'est perdu.
    expect(await passe({}, { IMAP_PORT: '1' })).toBe('Infomaniak ne répond pas.');
    expect(await dans((tx) => tx.select().from(mailExemplaires))).toHaveLength(3);
    await passe({ maximum: 3, paquet: 2 });
    await passe({ maximum: 3, paquet: 2 });
    await passe({ maximum: 3, paquet: 2 });
    expect(Object.keys(await mails())).toHaveLength(8);
    expect((await boite()).copieFinieAt).not.toBeNull();
  });

  it('ne croit pas parti un mail que le serveur vient de renuméroter', async () => {
    await imap.deposer('Perso', brut('a'), jour(1));
    await passe();
    const { cle } = (await mails()).a!;
    await dans((tx) => tx.update(mailExemplaires).set({ uid: null }));
    const lu = await sourceInfomaniak({ instance: siege, secrets: secrets() }, t.app.db).lire([
      cle,
      'inconnue',
    ]);
    expect(lu).toEqual({ lus: [], illisibles: [cle], absents: ['inconnue'] });
  });

  it('demande un nouveau mot de passe quand Infomaniak refuse l’ancien', async () => {
    await passe({}, { IMAP_PASSWORD: 'faux' });
    expect(await boite()).toMatchObject({ aReconnecter: true });
    expect((await boite()).erreur).toMatch(/mot de passe/);
  });

  it('regroupe une réponse et le mail auquel elle répond', async () => {
    await imap.deposer(
      'Sent',
      brut('reponse', { entetes: ['In-Reply-To: <question@acme.example>'] }),
      jour(2),
      ['\\Seen'],
    );
    await passe();
    await imap.deposer('INBOX', brut('question'), jour(1));
    await passe();
    const conv = await dans((tx) => tx.select().from(mailConversations));
    expect(conv).toHaveLength(1);
    expect(conv[0]).toMatchObject({ nbMessages: 2, enBoite: true, envoye: true });
  });

  it('lit les accents quel que soit l’encodage', async () => {
    const cp1252 = Buffer.from('Déjà vu à l’été, 10 €'.replace('’', "'"), 'latin1');
    cp1252[cp1252.length - 1] = 0x80;
    await imap.deposer(
      'INBOX',
      brut('qp', {
        entetes: [
          'Subject: =?ISO-8859-1?Q?R=E9union_d=27=E9t=E9?=',
          'Content-Transfer-Encoding: quoted-printable',
        ],
        type: 'text/plain; charset=iso-8859-1',
        corps: 'Voil=E0 le r=E9sum=E9, tr=E8s bient=\n=F4t.',
      }),
      jour(1),
    );
    await imap.deposer(
      'INBOX',
      brut('b64', {
        entetes: ['Content-Transfer-Encoding: base64'],
        type: 'text/html; charset=windows-1252',
        corps: Buffer.concat([Buffer.from('<p>'), cp1252, Buffer.from('</p>')]).toString('base64'),
      }),
      jour(2),
    );
    await passe();
    const m = await mails();
    expect(m.qp).toMatchObject({
      objet: "Réunion d'été",
      texte: 'Voilà le résumé, très bientôt.',
      extrait: 'Voilà le résumé, très bientôt.',
      html: null,
    });
    expect(m.b64!.html).toBe("<p>Déjà vu à l'été, 10 €</p>");
    expect(m.b64!.extrait).toBe("Déjà vu à l'été, 10 €");
    expect(m.b64!.de).toEqual({ nom: 'Paul Fictif', adresse: 'paul@acme.example' });
  });

  it('liste les pièces, et donne leur contenu', async () => {
    const png = Buffer.from('89504e470d0a1a0a', 'hex').toString('base64');
    const corps = [
      '--M',
      'Content-Type: multipart/related; boundary=R',
      '',
      '--R',
      'Content-Type: text/html; charset=utf-8',
      '',
      '<p>Voir <img src="cid:logo@acme"></p>',
      '--R',
      'Content-Type: image/png; name="logo.png"',
      'Content-ID: <logo@acme>',
      'Content-Transfer-Encoding: base64',
      'Content-Disposition: inline; filename="logo.png"',
      '',
      png,
      '--R--',
      '--M',
      "Content-Type: application/pdf; name*=UTF-8''Devis%20%C3%A9t%C3%A9.pdf",
      'Content-Transfer-Encoding: base64',
      "Content-Disposition: attachment; filename*=UTF-8''Devis%20%C3%A9t%C3%A9.pdf",
      '',
      Buffer.from('%PDF fictif').toString('base64'),
      '--M',
      'Content-Type: text/csv; charset=iso-8859-1; name=notes.csv',
      'Content-Transfer-Encoding: quoted-printable',
      'Content-Disposition: attachment; filename=notes.csv',
      '',
      'pr=E9nom',
      '--M',
      'Content-Type: message/rfc822',
      '',
      brut('interne'),
      '--M--',
    ].join('\n');
    await imap.deposer(
      'INBOX',
      brut('pj', { type: 'multipart/mixed; boundary=M', corps }),
      jour(1),
    );
    await passe();
    const m = (await mails()).pj!;
    expect(m.html).toContain('cid:logo@acme');
    const pieces = await dans((tx) => tx.select().from(mailPieces).orderBy(asc(mailPieces.cle)));
    expect(pieces.map((p) => [p.nom, p.type, p.cid])).toEqual([
      ['logo.png', 'image/png', 'logo@acme'],
      ['Devis été.pdf', 'application/pdf', null],
      ['notes.csv', 'text/csv', null],
      ['Sujet interne.eml', 'message/rfc822', null],
    ]);
    const contenus = await sourceInfomaniak(
      { instance: siege, secrets: secrets() },
      t.app.db,
    ).pieces(
      m.cle,
      pieces.map((p) => p.cle),
    );
    const contenu = (nom: string) => contenus.get(pieces.find((p) => p.nom === nom)!.cle)!;
    expect(contenu('Devis été.pdf').toString()).toBe('%PDF fictif');
    expect(contenu('logo.png').toString('base64')).toBe(png);
    // Tel que joint, sans changer son encodage.
    expect([...contenu('notes.csv')]).toEqual([...Buffer.from('prénom', 'latin1')]);
    expect(contenu('Sujet interne.eml').toString()).toContain('Bonjour interne');

    // Les mêmes pièces, tirées du mail entier, gardent leurs numéros.
    const entiers = new Map<string, Buffer>();
    await sourceInfomaniak({ instance: siege, secrets: secrets() }, t.app.db).lireOriginaux!(
      ['inconnu', m.cle],
      (cle, octets) => Promise.resolve(void entiers.set(cle, octets)),
    );
    expect([...entiers.keys()]).toEqual([m.cle]);
    const gardees = piecesDeLOriginal(
      entiers.get(m.cle)!,
      pieces.map((p) => p.cle),
    );
    const net = (b: Buffer) => b.toString('latin1').trim();
    for (const { cle, type } of pieces)
      // Le faux serveur ne rend que le texte d'un mail joint ; l'original l'a en entier.
      if (type === 'message/rfc822')
        expect(net(gardees.get(cle)!)).toMatch(/^From: [\s\S]+Bonjour interne$/);
      else expect(net(gardees.get(cle)!)).toBe(net(contenus.get(cle)!));
  });

  describe('Garder les mails entiers', () => {
    const originaux = async (cles: string[]) => {
      const lus = new Map<string, string>();
      await sourceInfomaniak({ instance: siege, secrets: secrets() }, t.app.db).lireOriginaux!(
        cles,
        (cle, octets) => Promise.resolve(void lus.set(cle, octets.toString())),
      );
      return lus;
    };
    const trois = async () => {
      for (const [n, id] of ['un', 'deux', 'trois'].entries())
        await imap.deposer(id === 'trois' ? 'Clients' : 'INBOX', brut(id), jour(n + 1));
      await passe();
      const tous = await mails();
      return ['un', 'deux', 'trois'].map((id) => tous[id]!.cle);
    };

    it('un mail ou un dossier refusé ne retient pas les autres', async () => {
      const [un, deux, troisieme] = await trois();
      const mail = vi.spyOn(ImapFlow.prototype, 'fetchOne');
      mail.mockImplementation(function () {
        mail.mockRestore();
        return Promise.reject(new Error('Refus'));
      });
      expect([...(await originaux([un!, deux!, troisieme!])).keys()]).toEqual([deux, troisieme]);
      const vrai = Reflect.get(ImapFlow.prototype, 'getMailboxLock');
      const dossier = vi.spyOn(ImapFlow.prototype, 'getMailboxLock');
      dossier.mockImplementation(function (this: ImapFlow, chemin, options) {
        return chemin === 'Clients'
          ? Promise.reject(new Error('Refus'))
          : vrai.call(this, chemin, options);
      });
      try {
        expect([...(await originaux([troisieme!, un!])).keys()]).toEqual([un]);
      } finally {
        dossier.mockRestore();
      }
    });

    it('renuméroté depuis le relevé, un dossier ne donne pas le mail d’un autre', async () => {
      const [un, deux] = await trois();
      const uid = (cle: string) =>
        t.owner.pool
          .query<{ uid: number }>('select uid from mail_exemplaires where cle = $1', [cle])
          .then((r) => r.rows[0]!.uid);
      const [a, b] = [await uid(un!), await uid(deux!)];
      const poser = (cle: string, n: number | null) =>
        t.owner.pool.query('update mail_exemplaires set uid = $2 where cle = $1', [cle, n]);
      await poser(un!, null);
      await poser(deux!, a);
      await poser(un!, b);
      expect((await originaux([un!, deux!])).size).toBe(0);
    });
  });

  describe('Reporter les rangements', () => {
    const reporter = (jusqua = new Date(H + 365 * 24 * 3_600_000), sauf: string[] = []) =>
      sourceInfomaniak({ instance: siege, secrets: secrets() }, t.app.db).pousser!(jusqua, sauf);
    const geste = async (ids: string[], g: Geste) => {
      const tous = await mails();
      const conversations = [...new Set(ids.map((id) => tous[id]!.conversationId))];
      n += 1;
      return dans((tx) => appliquer(tx, conversations, g, new Date(H + n * 60_000)));
    };
    // Ce que le serveur contient vraiment, dossier par dossier.
    const serveur = async () => {
      const vus: Record<string, string[]> = {};
      const chemins = (await imap.avec((client) => client.list())).map((d) => d.path);
      for (const chemin of chemins) {
        const la = await dansDossier(chemin, (client) =>
          client.fetchAll('1:*', { uid: true, envelope: true, flags: true }),
        );
        if (la.length > 0)
          vus[chemin] = la
            .map(
              (m) =>
                /<(.*)@/.exec(m.envelope?.messageId ?? '')![1]! +
                (m.flags?.has('\\Seen') ? ' lu' : '') +
                (m.flags?.has('\\Flagged') ? ' suivi' : ''),
            )
            .sort();
      }
      return vus;
    };
    const enAttente = async () =>
      Object.entries(await mails())
        .filter(([, m]) => m.aPousserAt)
        .map(([id]) => id);

    it('range, jette, marque et suit chez Infomaniak, sans que l’OS se reprenne lui-même', async () => {
      const m = brut('a');
      await imap.deposer('INBOX', m, jour(1));
      await imap.deposer('Clients.Acme', m, jour(1));
      for (const id of ['b', 'c', 'd']) await imap.deposer('INBOX', brut(id), jour(2));
      await passe();
      await geste(['a', 'b'], { geste: 'archiver' });
      await geste(['b'], { geste: 'lu' });
      await geste(['c'], { geste: 'corbeille' });
      await geste(['d'], { geste: 'suivre' });
      const voulu = await vue();
      await reporter();
      expect(await serveur()).toEqual({
        'Clients.Acme': ['a'],
        Archive: ['a', 'b lu'],
        Trash: ['c'],
        INBOX: ['d suivi'],
      });
      expect(await enAttente()).toEqual([]);
      await passe();
      await passe({ minutes: 16 });
      expect(await vue()).toEqual(voulu);
      expect(voulu).toEqual({ a: '#Clients/Acme', b: 'lu', c: 'corbeille', d: 'boite' });
    });

    it('ressort un mail de la corbeille quand trois exemplaires y sont', async () => {
      const m = brut('a');
      for (const d of ['INBOX', 'Perso', 'Clients']) await imap.deposer(d, m, jour(1));
      await passe();
      await geste(['a'], { geste: 'corbeille' });
      await reporter();
      expect(await serveur()).toEqual({ Trash: ['a', 'a', 'a'] });
      await passe();
      expect(await vue()).toEqual({ a: 'corbeille #Clients #Perso' });
      await geste(['a'], { geste: 'restaurer' });
      await reporter();
      expect(await serveur()).toEqual({ INBOX: ['a'], Trash: ['a', 'a'] });
      await passe();
      expect(await vue()).toEqual({ a: 'boite #Clients #Perso' });
    });

    it('crée le dossier qui manque', async () => {
      await imap.avec((client) => client.mailboxRename('Archive', 'Vieux'));
      await imap.deposer('INBOX', brut('a'), jour(1));
      await passe();
      await geste(['a'], { geste: 'archiver' });
      await reporter();
      expect(await serveur()).toEqual({ Archives: ['a'] });
      await passe();
      expect(await vue()).toEqual({ a: '' });
    });

    it('recrée un dossier d’archives renommé depuis le téléphone, sans attendre', async () => {
      await passe();
      await imap.deposer('INBOX', brut('a'), jour(1));
      await imap.avec(async (client) => {
        const la = (await client.list()).map((d) => d.path);
        for (const d of ['Archive', 'Archives'])
          if (la.includes(d)) await client.mailboxRename(d, `${d}-ancien`);
      });
      await passe();
      await geste(['a'], { geste: 'archiver' });
      await reporter();
      expect(await serveur()).toEqual({ Archives: ['a'] });
      expect(await enAttente()).toEqual([]);
    });

    it('lire un mail n’annule pas ce qu’en a fait le téléphone', async () => {
      await imap.deposer('INBOX', brut('a'), jour(1));
      await passe();
      await geste(['a'], { geste: 'lu' });
      await deplacer('a', 'INBOX', 'Trash');
      await passe();
      expect(await vue()).toEqual({ a: 'corbeille lu' });
      await reporter();
      expect(await serveur()).toEqual({ Trash: ['a lu'] });
      expect(await enAttente()).toEqual([]);
    });

    it('garde pour plus tard ce qui n’a pas pu être reporté', async () => {
      await imap.deposer('INBOX', brut('a'), jour(1));
      await imap.deposer('INBOX', brut('b'), jour(2));
      await passe();
      await geste(['a', 'b'], { geste: 'archiver' });
      const coupe = sourceInfomaniak(
        { instance: siege, secrets: { ...secrets(), IMAP_PORT: '1' } },
        t.app.db,
      );
      await expect(coupe.pousser!(new Date(H * 2))).rejects.toThrow('Infomaniak ne répond pas.');
      expect(await enAttente()).toEqual(['a', 'b']);
      // Déplacé entre-temps depuis le téléphone : l'OS le retrouve d'abord, puis son geste l'emporte.
      await deplacer('a', 'INBOX', 'Perso');
      const [retenu] = await reporter();
      expect(retenu).toBe((await mails()).a!.id);
      expect(await enAttente()).toEqual(['a']);
      expect(await serveur()).toEqual({ Archive: ['b'], Perso: ['a'] });
      // Prié de le laisser de côté, le report n'y revient pas.
      expect(await reporter(undefined, [retenu!])).toEqual([]);
      await passe();
      await reporter();
      expect(await enAttente()).toEqual([]);
      expect(await serveur()).toEqual({ Archive: ['a', 'b'] });
      await passe();
      expect(await vue()).toEqual({ a: '', b: '' });
    });

    it('ne touche à rien dans un dossier renuméroté', async () => {
      await imap.deposer('Perso', brut('a'), jour(1));
      await passe();
      await geste(['a'], { geste: 'corbeille' });
      await imap.avec((c) => c.mailboxRename('Perso', 'Ancien-2'));
      await vider('Ancien-2');
      await new Promise((suite) => setTimeout(suite, 1100));
      await imap.avec((c) => c.mailboxCreate('Perso'));
      // Un autre mail porte maintenant le numéro de celui que Marc a jeté.
      await imap.deposer('Perso', brut('innocent'), jour(3));
      await reporter();
      expect(await serveur()).toEqual({ Perso: ['innocent'] });
      expect(await enAttente()).toEqual(['a']);
    });

    describe('Libellés de l’OS', () => {
      const creer = async (nom: string) =>
        (await dans((tx) => creerLibelle(tx, { nom, fond: null }))).id;
      const idDe = async (nom: string) =>
        (await dans((tx) => tx.select().from(mailLibelles))).find((l) => l.nom === nom)!.id;
      const cles = async () =>
        Object.fromEntries(
          (await dans((tx) => tx.select().from(mailLibelles))).map((l) => [l.nom, l.cle]),
        );
      const retoucher = (id: string, nom: string) =>
        dans((tx) => modifierLibelle(tx, id, { nom }, new Date(H)));

      it('ne crée le dossier d’un libellé que pour y ranger un mail', async () => {
        await imap.deposer('INBOX', brut('a'), jour(1));
        await passe();
        const id = await creer('Clients/Zoé v1.2');
        await geste(['a'], { geste: 'libeller', ajouter: [id], retirer: [] });
        await reporter();
        expect(await serveur()).toEqual({ INBOX: ['a'] });
        await geste(['a'], { geste: 'archiver' });
        await reporter();
        // Le point séparerait deux dossiers sur ce serveur.
        expect(await serveur()).toEqual({ 'Clients.Zoé v1-2': ['a'] });
        await passe();
        await passe({ minutes: 61 });
        expect(await vue()).toEqual({ a: '#Clients/Zoé v1.2' });
        expect((await cles())['Clients/Zoé v1.2']).toBe('Clients.Zoé v1-2');
      });

      it('renomme le dossier et ceux qu’il contient, mails compris', async () => {
        await imap.avec(async (c) => {
          for (const d of ['Projets', 'Projets.Site']) await c.mailboxCreate(d);
        });
        await imap.deposer('Projets', brut('a'), jour(1));
        await imap.deposer('Projets.Site', brut('b'), jour(2));
        await passe();
        expect(await retoucher(await idDe('Projets'), 'Chantiers')).toBe(true);
        await reporter();
        expect(await serveur()).toEqual({ Chantiers: ['a'], 'Chantiers.Site': ['b'] });
        await passe();
        await passe({ minutes: 61 });
        expect(await vue()).toEqual({ a: '#Chantiers', b: '#Chantiers/Site' });
        expect(await cles()).toMatchObject({
          Chantiers: 'Chantiers',
          'Chantiers/Site': 'Chantiers.Site',
        });
        expect(await cles()).not.toHaveProperty('Projets');
        // Rien d'autre à dire au serveur.
        await geste(['a'], { geste: 'corbeille' });
        await reporter();
        expect(await serveur()).toEqual({ Trash: ['a'], 'Chantiers.Site': ['b'] });
      });

      it('garde le nom de l’OS quand le serveur refuse de renommer', async () => {
        await imap.deposer('Perso', brut('a'), jour(1));
        await passe();
        const id = await idDe('Perso');
        // Un dossier de ce nom vient d'être créé au téléphone.
        await retoucher(id, 'Prive');
        await imap.avec((c) => c.mailboxCreate('Prive'));
        await reporter();
        expect(await serveur()).toEqual({ Perso: ['a'] });
        await passe({ minutes: 61 });
        expect((await vue()).a).toBe('#Prive');
      });

      it('laisse le dossier d’un libellé supprimé, et le reprend s’il est recréé', async () => {
        await imap.deposer('Perso', brut('a'), jour(1));
        await passe();
        const id = await idDe('Perso');
        await dans((tx) => supprimerLibelle(tx, id));
        await passe({ minutes: 61 });
        expect(await vue()).toEqual({ a: '' });
        await imap.deposer('Perso', brut('b'), jour(2));
        await geste(['a'], { geste: 'lu' });
        await reporter();
        await passe();
        expect(await serveur()).toEqual({ Perso: ['a lu', 'b'] });
        expect(await vue()).toEqual({ a: 'lu', b: '' });
        await creer('Perso');
        await passe();
        expect(await vue()).toEqual({ a: '#Perso lu', b: '#Perso' });
      });

      it('range un mail aux archives si son dossier ne peut pas être créé', async () => {
        await imap.deposer('INBOX', brut('a'), jour(1));
        await passe();
        const id = await creer('x'.repeat(110));
        await geste(['a'], { geste: 'libeller', ajouter: [id], retirer: [] });
        await geste(['a'], { geste: 'archiver' });
        const refus = vi
          .spyOn(ImapFlow.prototype, 'mailboxCreate')
          .mockRejectedValue(new Error('Refusé'));
        await reporter();
        refus.mockRestore();
        expect(await serveur()).toEqual({ Archive: ['a'] });
        expect(await enAttente()).toEqual([]);
      });
    });

    it('ne reporte pas un geste plus récent, ni celui qui arrive pendant le report', async () => {
      await imap.deposer('INBOX', brut('a'), jour(1));
      await passe();
      await geste(['a'], { geste: 'archiver' });
      await reporter(new Date(H));
      expect(await serveur()).toEqual({ INBOX: ['a'] });
      const report = reporter();
      await geste(['a'], { geste: 'corbeille' });
      await report;
      await reporter();
      expect(await enAttente()).toEqual([]);
      expect(await serveur()).toEqual({ Trash: ['a'] });
    });
  });
});
