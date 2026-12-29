import { ImapFlow } from 'imapflow';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { setupTestApp, type TestApp } from '../../../test/database.js';
import { FausseBoite } from '../../../test/fausse-boite.js';
import { BOITE, startImap, type TestImap } from '../../../test/imap.js';
import { messageFictif } from '../../../test/message-fictif.js';
import { withInstance } from '../../db/context.js';
import type { Instance } from '../../instances/schema.js';
import { createInstance } from '../../instances/service.js';
import { commencerBascule } from '../bascule.js';
import { appliquer } from '../gestes.js';
import { conversation, pageMails } from '../lecture.js';
import { boiteDe, creerBoite, passer } from '../passage.js';
import { tournerReports } from '../reporter.js';
import type { MessageLu, SourceMail } from '../types.js';
import { sourceInfomaniak } from './source.js';

const MINUTE = 60_000;
const DEBUT = new Date('2026-12-01T08:00:00Z');
// L'import copie chaque mail dans tous ses dossiers, et dans celui-ci.
const TOUS = '[Gmail].Tous les messages';
const IMPORTANTS = '[Gmail].Important';

// Une boîte copiée de Gmail, la même importée chez Infomaniak, et le passage de l'une à l'autre.
describe('Passer de Gmail à Infomaniak, de bout en bout', () => {
  let imap: TestImap;
  let t: TestApp;
  let siege: Instance;
  let heure = new Date('2026-12-28T12:00:00Z').getTime();
  const gmail = new FausseBoite();
  gmail.adresse = BOITE.user;

  const dans = <T>(fn: Parameters<typeof withInstance<T>>[2]) =>
    withInstance(t.app.db, siege.id, fn);
  const secrets = () => ({
    IMAP_USER: BOITE.user,
    IMAP_PASSWORD: BOITE.password,
    IMAP_HOST: imap.serveur.host,
    IMAP_PORT: String(imap.serveur.port),
    IMAP_SECURE: 'non',
  });
  // Un relevé de dix mails par passage : la reconnaissance attend plusieurs minutes.
  const infomaniak = () =>
    sourceInfomaniak({ instance: siege, secrets: secrets() }, t.app.db, {
      maximum: 10,
      maintenant: () => new Date(heure),
    });
  const minute = async (source: SourceMail) => {
    heure += MINUTE;
    const problemes: string[] = [];
    await tournerReports(
      t.app.db,
      { realWrites: true, ouvrir: () => Promise.resolve(source) },
      (p) => problemes.push(p),
      new Date(heure),
    );
    const probleme = await passer(t.app.db, siege, source, new Date(heure), { toutDeSuite: true });
    expect([...problemes, probleme]).toEqual([null]);
  };
  const boite = async () => (await dans(boiteDe))!;
  const boiteDeReception = async () => {
    const p = await dans((tx) =>
      pageMails(tx, { vue: 'boite', filtre: 'tous', q: '' }, new Date(heure)),
    );
    return [...p.revenues, ...p.aRepondre, ...p.lignes].map((l) => l.objet);
  };
  const objets = async (dossier: string) =>
    (await imap.lire(dossier)).map((m) => /^Subject: (.*)$/m.exec(m.source)?.[1]?.trim()).sort();

  const brut = (m: MessageLu) =>
    [
      `From: "Paul Fictif" <${m.de!.adresse}>`,
      `To: ${m.a.map((a) => a.adresse).join(', ')}`,
      `Subject: ${m.objet}`,
      ...(m.messageId ? [`Message-ID: ${m.messageId}`] : []),
      ...(m.enReponseA ? [`In-Reply-To: ${m.enReponseA}`] : []),
      `Date: ${m.recuLe.toUTCString().replace('GMT', '+0000')}`,
      'Content-Type: text/plain; charset=utf-8',
      '',
      m.texte,
    ].join('\n');
  const importer = (dossier: string, m: MessageLu) =>
    imap.deposer(dossier, brut(m), m.recuLe, m.lu ? ['\\Seen'] : []);
  const mail = (n: number, plus: Partial<MessageLu> = {}) =>
    messageFictif(`g${n}`, {
      objet: `Mail ${String(n).padStart(2, '0')}`,
      cleFil: `fil-${Math.floor(n / 2)}`,
      recuLe: new Date(DEBUT.getTime() + n * MINUTE),
      a: [{ nom: null, adresse: BOITE.user }],
      lu: true,
      ...plus,
    });

  beforeAll(async () => {
    imap = await startImap();
    t = await setupTestApp();
    siege = await createInstance(t.owner.db, { slug: 'siege', nom: 'Siège', type: 'propre' });
    await t.owner.pool.query(`update instances set config = '{"ecrituresReelles": true}'`);
    siege = { ...siege, config: { ecrituresReelles: true } };
    await imap.avec(async (c) => {
      for (const d of ['Trash', 'Archive', 'Clients', 'Societe_fr', TOUS, IMPORTANTS])
        await c.mailboxCreate(d);
    });
  });
  afterAll(async () => {
    await imap.stop();
    await t.drop();
  });

  it('ne perd ni conversation, ni libellé, ni rangement, et la suite se passe chez Infomaniak', async () => {
    gmail.libellesDeLaBoite = [
      { cle: 'Label_1', nom: 'Clients', fond: '#fff', encre: '#000' },
      { cle: 'Label_2', nom: 'Sans dossier', fond: null, encre: null },
      // L'import a changé son point.
      { cle: 'Label_3', nom: 'Societe.fr', fond: null, encre: null },
    ];
    const mails = Array.from({ length: 30 }, (_, n) =>
      mail(n, {
        // Dix en réception, dix archivés sous un libellé, dix archivés tout court.
        emplacements: n < 10 ? ['boite'] : [],
        libelles: n === 13 ? ['Label_3'] : n >= 10 && n < 20 ? ['Label_1'] : [],
        // Trois factures d'un logiciel qui n'a qu'un identifiant pour toutes.
        ...(n >= 20 && n < 23 ? { messageId: '<facture@acme.example>' } : {}),
        ...(n === 23 ? { messageId: null } : {}),
      }),
    );
    for (const m of mails) gmail.recevoir(m);
    await creerBoite(t.app.db, siege, BOITE.user);
    await minute(gmail);
    expect((await boite()).copieFinieAt).not.toBeNull();

    // L'import, sauf un mail, et avec un mail que la copie n'a pas.
    for (const [n, m] of mails.entries()) {
      if (n === 29) continue;
      if (n < 10) await importer('INBOX', m);
      else if (n < 20) await importer(n === 13 ? 'Societe_fr' : 'Clients', m);
      if (n % 7 === 0) await importer(IMPORTANTS, m);
      await importer(TOUS, m);
    }
    await importer(
      'INBOX',
      mail(40, { cle: 'x', messageId: '<reponse@acme.example>', enReponseA: '<g2@acme.example>' }),
    );
    // Depuis l'import, Marc a classé dans Gmail : la copie le sait, Infomaniak non.
    gmail.recevoir({ ...mails[0]!, emplacements: [] });
    gmail.recevoir({ ...mails[1]!, emplacements: [], libelles: ['Label_2'] });
    gmail.recevoir({ ...mails[12]!, lu: false });
    await minute(gmail);

    const conversations = async () =>
      (
        await t.owner.pool.query(
          'select id, cle_fil, contact_id, en_boite, non_lus from mail_conversations order by cle_fil',
        )
      ).rows as { id: string; cle_fil: string }[];
    const avant = await conversations();
    expect(avant).toHaveLength(15);

    await commencerBascule(t.app.db, siege, BOITE.user, new Date(heure));
    await minute(infomaniak());
    // Les dossiers ne sont pas tous relevés : rien de neuf, rien de perdu, et la copie se lit.
    expect(await boite()).toMatchObject({ basculeBilan: null, aLire: [], erreur: null });
    expect(await conversations()).toEqual(avant);
    for (let i = 0; i < 9; i += 1) await minute(infomaniak());

    expect(await boite()).toMatchObject({
      basculeAt: null,
      basculeBilan: { retrouves: 29, gardes: 1, ranges: 3 },
      aLire: [],
      erreur: null,
    });
    const { rows } = await t.owner.pool.query<{ source_id: string | null; seul_ici: boolean }>(
      'select source_id, seul_ici from mail_messages',
    );
    expect(rows).toHaveLength(31);
    expect(rows.filter((r) => r.seul_ici).map((r) => r.source_id)).toEqual(['g29']);
    // Le nouveau mail a rejoint la conversation du mail auquel il répond.
    const apres = await conversations();
    expect(apres.map((c) => [c.id, c.cle_fil])).toEqual(avant.map((c) => [c.id, c.cle_fil]));
    const suite = await dans((tx) =>
      conversation(tx, avant.find((c) => c.cle_fil === 'fil-1')!.id),
    );
    expect(suite!.messages.map((m) => m.texte?.trim())).toEqual([
      'Texte g2',
      'Texte g3',
      'Texte g40',
    ]);

    // Ce qui était rangé dans l'OS l'est maintenant chez Infomaniak.
    expect(await objets('INBOX')).toEqual([
      ...Array.from({ length: 8 }, (_, n) => `Mail 0${n + 2}`),
      'Mail 40',
    ]);
    expect(await objets('Archive')).toEqual(['Mail 00']);
    expect(await objets('Sans dossier')).toEqual(['Mail 01']);
    const clients = await imap.lire('Clients');
    expect(clients.filter((m) => !m.flags.includes('\\Seen'))).toHaveLength(1);

    const { rows: libelles } = await t.owner.pool.query<{ nom: string; cle: string }>(
      'select nom, cle from mail_libelles order by nom',
    );
    expect(libelles).toEqual([
      { nom: 'Clients', cle: 'Clients' },
      { nom: 'Sans dossier', cle: 'Sans dossier' },
      { nom: 'Societe.fr', cle: 'Societe_fr' },
    ]);

    // Jeté dans l'OS, un mail l'est aussi dans « Tous les messages ».
    const fil3 = avant.find((c) => c.cle_fil === 'fil-3')!.id;
    heure += MINUTE;
    await dans((tx) => appliquer(tx, [fil3], { geste: 'corbeille' }, new Date(heure)));
    await minute(infomaniak());
    expect(new Set(await objets('Trash'))).toEqual(new Set(['Mail 06', 'Mail 07']));
    for (const dossier of ['INBOX', TOUS, IMPORTANTS])
      expect(await objets(dossier)).not.toContain('Mail 07');

    // La suite se passe comme si la boîte avait toujours été là.
    const fil2 = avant.find((c) => c.cle_fil === 'fil-2')!.id;
    heure += MINUTE;
    await dans((tx) => appliquer(tx, [fil2], { geste: 'archiver' }, new Date(heure)));
    await importer('INBOX', mail(41, { cle: 'y', messageId: '<neuf@acme.example>', lu: false }));
    await minute(infomaniak());
    await minute(infomaniak());
    expect(await objets('INBOX')).not.toContain('Mail 04');
    expect(await boiteDeReception()).toContain('Mail 41');
    expect(await boiteDeReception()).not.toContain('Mail 04');
    expect((await boite()).copieFinieAt).not.toBeNull();
  }, 180_000);

  it('une copie de Gmail inachevée se termine chez Infomaniak', async () => {
    await t.owner.pool.query('delete from mail_boites');
    const debut = new FausseBoite(5);
    debut.adresse = BOITE.user;
    for (const n of [2, 3]) debut.recevoir(mail(n));
    await creerBoite(t.app.db, siege, BOITE.user);
    await minute(debut);
    await t.owner.pool.query('update mail_boites set copie_finie_at = null');
    await commencerBascule(t.app.db, siege, BOITE.user, new Date(heure));
    await minute(infomaniak());
    expect((await boite()).copieFinieAt).toBeNull();
    for (let i = 0; i < 6; i += 1) await minute(infomaniak());
    expect(await boite()).toMatchObject({ basculeAt: null, aLire: [], misDeCote: [] });
    expect((await boite()).copieFinieAt).not.toBeNull();
    const { rows } = await t.owner.pool.query('select 1 from mail_messages');
    expect(rows).toHaveLength(31);
  }, 180_000);

  describe('Rien ne se relie sur un relevé incomplet', () => {
    let mails: MessageLu[] = [];
    const etatDesMails = async () =>
      (
        await t.owner.pool.query<{ objet: string; n: number; seul_ici: boolean }>(
          `select objet, count(*)::int n, bool_or(seul_ici) seul_ici from mail_messages
           group by objet order by objet`,
        )
      ).rows;
    const partout = async () =>
      Object.fromEntries(
        await Promise.all(
          ['INBOX', 'Clients', TOUS].map(async (d) => [d, await objets(d)] as const),
        ),
      );
    // Quatre en réception, quatre sous un libellé, quatre archivés tout court ; tout est aussi dans
    // « Tous les messages », sauf ce qui n'est pas importé.
    const preparer = async (absent = -1) => {
      await t.owner.pool.query('delete from mail_boites');
      await imap.avec(async (c) => {
        for (const { path: d, flags } of await c.list()) {
          if (flags.has('\\Noselect')) continue;
          const verrou = await c.getMailboxLock(d);
          if (c.mailbox && c.mailbox.exists > 0) await c.messageDelete('1:*');
          verrou.release();
        }
      });
      const source = new FausseBoite();
      source.adresse = BOITE.user;
      source.libellesDeLaBoite = [{ cle: 'Label_1', nom: 'Clients', fond: null, encre: null }];
      mails = Array.from({ length: 12 }, (_, n) =>
        mail(n, {
          cleFil: `seul-${n}`,
          emplacements: n < 4 ? ['boite'] : [],
          libelles: n >= 4 && n < 8 ? ['Label_1'] : [],
        }),
      );
      for (const m of mails) source.recevoir(m);
      await creerBoite(t.app.db, siege, BOITE.user);
      await minute(source);
      for (const [n, m] of mails.entries()) if (n !== absent) await deposer(n, m);
      await commencerBascule(t.app.db, siege, BOITE.user, new Date(heure));
    };
    const deposer = async (n: number, m: MessageLu) => {
      if (n < 8) await importer(n < 4 ? 'INBOX' : 'Clients', m);
      await importer(TOUS, m);
    };
    const passage = async () => {
      heure += MINUTE;
      return passer(t.app.db, siege, infomaniak(), new Date(heure), { toutDeSuite: true });
    };

    // Le serveur répond non pour un seul dossier, jusqu'au retour de la fonction rendue.
    const statutRefuse = (dossier: string) => {
      const vrai = Reflect.get(ImapFlow.prototype, 'list');
      const espion = vi.spyOn(ImapFlow.prototype, 'list');
      espion.mockImplementation(async function (this: ImapFlow, options) {
        const liste = await vrai.call(this, options);
        for (const d of liste) if (d.path === dossier) delete d.status;
        return liste;
      });
      return () => espion.mockRestore();
    };
    const ouvertureRefusee = (dossier: string) => {
      const vrai = Reflect.get(ImapFlow.prototype, 'getMailboxLock');
      const espion = vi.spyOn(ImapFlow.prototype, 'getMailboxLock');
      espion.mockImplementation(function (this: ImapFlow, chemin, options) {
        return chemin === dossier
          ? Promise.reject(new Error('Refus'))
          : vrai.call(this, chemin, options);
      });
      return () => espion.mockRestore();
    };
    afterEach(() => {
      vi.restoreAllMocks();
    });

    it.each([
      ['le dossier d’un libellé ne dit pas où il en est', statutRefuse, 'Clients'],
      ['« Tous les messages » ne dit pas où il en est', statutRefuse, TOUS],
      ['« Tous les messages » ne s’ouvre pas', ouvertureRefusee, TOUS],
    ])(
      '%s',
      async (_, refuser, dossier) => {
        await preparer();
        const avant = await partout();
        const accepter = refuser(dossier);
        let refus: string | null = null;
        for (let i = 0; i < 4; i += 1) refus = await passage();
        expect(refus).toBe(`Infomaniak n’ouvre pas le dossier « ${dossier} ».`);
        expect(await boite()).toMatchObject({ basculeBilan: null, erreur: refus });
        accepter();
        expect(await partout()).toEqual(avant);
        for (let i = 0; i < 4; i += 1) await minute(infomaniak());
        expect(await boite()).toMatchObject({
          basculeBilan: { retrouves: 12, gardes: 0, ranges: 0 },
          erreur: null,
        });
        expect(await etatDesMails()).toEqual(
          mails.map((m) => ({ objet: m.objet, n: 1, seul_ici: false })),
        );
        expect(await partout()).toEqual(avant);
      },
      120_000,
    );

    it('une fois la bascule finie, un dossier refusé ne retient plus les nouveaux mails', async () => {
      await preparer();
      for (let i = 0; i < 5; i += 1) await minute(infomaniak());
      await importer('INBOX', mail(41, { messageId: '<suite@acme.example>' }));
      statutRefuse('Clients');
      await minute(infomaniak());
      expect(await boiteDeReception()).toContain('Mail 41');
    }, 120_000);

    it('importé plus tard, un mail gardé seulement ici est relié, sans doublon', async () => {
      await preparer(5);
      for (let i = 0; i < 5; i += 1) await minute(infomaniak());
      expect((await etatDesMails()).filter((m) => m.seul_ici).map((m) => m.objet)).toEqual([
        'Mail 05',
      ]);
      await deposer(5, mails[5]!);
      const avant = await partout();
      for (let i = 0; i < 3; i += 1) await minute(infomaniak());
      expect(await etatDesMails()).toEqual(
        mails.map((m) => ({ objet: m.objet, n: 1, seul_ici: false })),
      );
      expect((await boite()).basculeBilan).toMatchObject({ retrouves: 12, gardes: 0 });
      expect(await partout()).toEqual(avant);
    }, 120_000);
  });
});
