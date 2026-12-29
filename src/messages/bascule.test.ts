import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { FausseBoite } from '../../test/fausse-boite.js';
import { messageFictif } from '../../test/message-fictif.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { createInstance } from '../instances/service.js';
import { apparier, commencerBascule, relierTardifs, retrouver } from './bascule.js';
import { rangerLibelles, rangerMessages, recalculer } from './copie.js';
import { AutreBoite, boiteDe, creerBoite, passer } from './passage.js';
import type { MessageLu, UsageDossier } from './types.js';

const MOI = 'moi@exemple.example';
const LE = new Date('2026-12-01T09:00:00Z');
const plus = (ms: number) => new Date(LE.getTime() + ms);
const HEURE = 3_600_000;

describe('Apparier les mails des deux boîtes', () => {
  const ici = (id: string, messageId: string | null, recuLe = LE) => ({ id, messageId, recuLe });
  const la = (cle: string, messageId: string | null, ...dates: Date[]) => ({
    cle,
    messageId,
    dates: dates.length > 0 ? dates : [LE],
  });
  const paires = (...args: Parameters<typeof apparier>) => Object.fromEntries(apparier(...args));

  it('par l’identifiant universel, chevrons ou non', () => {
    expect(paires([ici('a', '<x@acme.example>')], [la('A', 'x@acme.example')])).toEqual({ a: 'A' });
  });

  it('même identifiant pour trois mails : chacun prend le plus proche, jamais le même', () => {
    const factures = [0, 1, 2].map((n) => ici(`f${n}`, '<facture>', plus(n * HEURE)));
    const exemplaires = [2, 0, 1].map((n) => la(`F${n}`, '<facture>', plus(n * HEURE + 900)));
    expect(paires(factures, exemplaires)).toEqual({ f0: 'F0', f1: 'F1', f2: 'F2' });
    expect(paires(factures, exemplaires.slice(0, 2))).toEqual({ f0: 'F0', f2: 'F2' });
  });

  it('importé avec une date d’arrivée neuve : celle écrite dans le mail suffit', () => {
    const importe = la('A', '<x>', new Date('2026-12-28T12:00:00Z'), plus(-2000));
    expect(paires([ici('a', '<x>')], [importe])).toEqual({ a: 'A' });
  });

  it('même identifiant, mais trop loin dans le temps : ce n’est pas le même mail', () => {
    expect(paires([ici('a', '<x>')], [la('A', '<x>', plus(72 * HEURE))])).toEqual({});
  });

  it('sans identifiant : la même seconde, et un seul candidat', () => {
    expect(paires([ici('a', null, plus(300))], [la('A', null)])).toEqual({ a: 'A' });
    expect(paires([ici('a', null)], [la('A', null), la('B', null)])).toEqual({});
    expect(paires([ici('a', null), ici('b', null)], [la('A', null)])).toEqual({});
    expect(paires([ici('a', null)], [la('A', null, plus(2000))])).toEqual({});
    expect(paires([ici('a', null)], [la('A', '<x>')])).toEqual({});
  });

  it('sans identifiant : réclamé par deux mails, un exemplaire ne va à aucun des deux', () => {
    const mails = [ici('a', null), ici('b', null, plus(5000))];
    expect(paires(mails, [la('A', null, LE, plus(5000))])).toEqual({});
  });
});

describe('Passer de Gmail à Infomaniak', () => {
  let t: TestApp;
  let siege: Instance;
  const maintenant = new Date('2026-12-28T12:00:00Z');

  const dans = <T>(fn: Parameters<typeof withInstance<T>>[2]) =>
    withInstance(t.app.db, siege.id, fn);
  const lignes = async <T extends object>(requete: string, valeurs: unknown[] = []) =>
    (await t.owner.pool.query<T>(requete, valeurs)).rows;
  const ranger = (mails: MessageLu[]) =>
    dans(async (tx) => {
      const boite = (await boiteDe(tx))!;
      await recalculer(tx, boite, await rangerMessages(tx, boite, mails, LE));
    });
  const dossier = async (chemin: string, usage: UsageDossier) =>
    lignes(
      `insert into mail_dossiers (instance_id, boite_id, chemin, nom, usage)
       select instance_id, id, $1, $1, $2 from mail_boites`,
      [chemin, usage],
    );
  let uid = 0;
  const exemplaire = async (
    chemin: string,
    cle: string,
    messageId: string | null,
    o: { recuLe?: Date; lu?: boolean; suivi?: boolean } = {},
  ) =>
    lignes(
      `insert into mail_exemplaires
         (instance_id, boite_id, dossier_id, uid, cle, message_id, lu, suivi, recu_le, version)
       select instance_id, boite_id, id, $2, $3, $4, $5, $6, $7, 3 from mail_dossiers where chemin = $1`,
      [chemin, ++uid, cle, messageId, o.lu ?? false, o.suivi ?? false, o.recuLe ?? LE],
    );
  const lancer = () => dans(async (tx) => retrouver(tx, (await boiteDe(tx))!, maintenant));
  const mails = async () =>
    Object.fromEntries(
      (
        await lignes<{
          source_id: string;
          cle: string;
          seul_ici: boolean;
          a_pousser: boolean;
          a_deplacer: boolean;
        }>(
          `select source_id, cle, seul_ici, a_pousser_at is not null a_pousser, a_deplacer
           from mail_messages`,
        )
      ).map(({ source_id, ...m }) => [source_id, m]),
    );
  const boite = async () => (await dans(boiteDe))!;

  beforeAll(async () => {
    t = await setupTestApp();
    siege = await createInstance(t.owner.db, { slug: 'siege', nom: 'Siège', type: 'propre' });
  });
  afterAll(() => t.drop());
  beforeEach(async () => {
    await lignes('delete from mail_redactions');
    await lignes('delete from mail_boites');
    await creerBoite(t.app.db, siege, MOI);
    await lignes(
      `update mail_boites set copie_finie_at = $1, releve_at = $1, repere = '987', curseur = 'fin',
         a_lire = '{g9}', mis_de_cote = '{g8}', libelles_at = $1`,
      [LE],
    );
    await dans(async (tx) =>
      rangerLibelles(tx, (await boiteDe(tx))!, [
        { cle: 'Label_1', nom: 'Clients/Acme', fond: '#fff', encre: '#000' },
        { cle: 'Label_2', nom: 'Factures', fond: null, encre: null },
      ]),
    );
  });

  describe('au clic', () => {
    it('garde la copie, ses clés et ses libellés, et repart du début chez Infomaniak', async () => {
      await ranger([messageFictif('g1', { libelles: ['Label_1'] })]);
      const copieFinieAt = (await boite()).copieFinieAt;
      await commencerBascule(t.app.db, siege, MOI.toUpperCase(), maintenant);
      expect(await boite()).toMatchObject({
        fournisseur: 'infomaniak',
        basculeAt: maintenant,
        basculeBilan: null,
        repere: '0',
        aLire: [],
        misDeCote: [],
        copieFinieAt,
        libellesAt: null,
        erreur: null,
      });
      expect(await mails()).toMatchObject({ g1: { cle: 'g1', seul_ici: false } });
      const libelles = await lignes<{ cle: string }>('select cle, nom, fond from mail_libelles');
      expect(libelles.every((l) => l.cle.startsWith('os:'))).toBe(true);
      expect(new Set(libelles.map((l) => l.cle)).size).toBe(2);
    });

    it('numérote les pièces comme Infomaniak', async () => {
      const piece = (cle: string) => ({
        cle,
        nom: cle || 'seule',
        type: 'x/y',
        taille: 1,
        cid: null,
      });
      await ranger([messageFictif('g1', { pieces: ['', '0', '1', '0.1', '9.0.2'].map(piece) })]);
      await lignes(
        `insert into mail_redactions (id, instance_id, boite_id, mode)
         select '00000000-0000-4000-8000-000000000001', instance_id, id, 'transferer' from mail_boites`,
      );
      await lignes(
        `insert into mail_redaction_pieces (instance_id, redaction_id, nom, type, taille, cle_message, cle_piece)
         select instance_id, id, 'plan.pdf', 'x/y', 1, 'g1', '0.1' from mail_redactions`,
      );
      await commencerBascule(t.app.db, siege, MOI, maintenant);
      const pieces = await lignes<{ nom: string; cle: string }>('select nom, cle from mail_pieces');
      expect(Object.fromEntries(pieces.map((p) => [p.nom, p.cle]))).toEqual({
        seule: '1',
        0: '1',
        1: '2',
        '0.1': '1.2',
        '9.0.2': '10.1.3',
      });
      expect(await lignes('select cle_piece from mail_redaction_pieces')).toEqual([
        { cle_piece: '1.2' },
      ]);
    });

    it('un relevé de Gmail encore en route n’écrit plus rien', async () => {
      await lignes(`update mail_boites set repere = '0', a_lire = '{}', mis_de_cote = '{}'`);
      const gmail = new FausseBoite();
      gmail.recevoir(messageFictif('g1'));
      gmail.avantLecture = () => commencerBascule(t.app.db, siege, MOI, maintenant);
      expect(await passer(t.app.db, siege, gmail, maintenant)).toBeNull();
      expect(await boite()).toMatchObject({ repere: '0', aLire: [], erreur: null });
      expect(await mails()).toEqual({});
    });

    it('refuse une autre adresse, et une boîte déjà passée', async () => {
      await expect(
        commencerBascule(t.app.db, siege, 'autre@exemple.example', maintenant),
      ).rejects.toBeInstanceOf(AutreBoite);
      expect((await boite()).fournisseur).toBe('gmail');
      await commencerBascule(t.app.db, siege, MOI, maintenant);
      await lignes(`update mail_boites set repere = '5'`);
      await commencerBascule(t.app.db, siege, MOI, maintenant);
      expect((await boite()).repere).toBe('5');
    });
  });

  describe('une fois les dossiers relevés', () => {
    const basculer = async (copies: MessageLu[]) => {
      await ranger(copies);
      await commencerBascule(t.app.db, siege, MOI, maintenant);
      await dossier('INBOX', 'boite');
      await dossier('Archives', 'archives');
      await dossier('Clients/Acme', 'libelle');
      await dossier('Factures', 'libelle');
    };

    it('chaque mail prend sa nouvelle clé ; sa conversation et ce que Marc y a fait ne bougent pas', async () => {
      await ranger([messageFictif('g1', { cleFil: 'f1', libelles: ['Label_1'], lu: true })]);
      await lignes(
        `update mail_conversations set sans_reponse_at = $1, attente_at = $1, attente_jusqua = $2`,
        [LE, plus(HEURE)],
      );
      const avant = await lignes('select * from mail_conversations');
      const [{ id: libelle } = { id: '' }] = await lignes<{ id: string }>(
        `select id from mail_libelles where nom = 'Clients/Acme'`,
      );
      await basculer([]);
      await exemplaire('INBOX', 'K1', '<g1@acme.example>', { lu: true });
      await exemplaire('Clients/Acme', 'K1', '<g1@acme.example>', { lu: true });
      await lancer();
      expect(await mails()).toEqual({
        g1: { cle: 'K1', seul_ici: false, a_pousser: false, a_deplacer: false },
      });
      expect(await lignes('select * from mail_conversations')).toEqual(avant);
      expect(await lignes('select libelle_id from mail_message_libelles')).toEqual([
        { libelle_id: libelle },
      ]);
      expect(await lignes(`select id, cle from mail_libelles where nom = 'Clients/Acme'`)).toEqual([
        { id: libelle, cle: 'Clients/Acme' },
      ]);
      expect(await boite()).toMatchObject({
        basculeAt: null,
        basculeBilan: { retrouves: 1, gardes: 0, ranges: 0, le: maintenant.toISOString() },
        repere: '3',
        aLire: [],
      });
    });

    it('un mail qu’Infomaniak n’a pas reste ici, un mail que l’OS n’a pas est à lire', async () => {
      await basculer([messageFictif('g1'), messageFictif('g2')]);
      await exemplaire('INBOX', 'K1', '<g1@acme.example>');
      await exemplaire('INBOX', 'N1', '<neuf@acme.example>');
      await exemplaire('Factures', 'N2', '<autre@acme.example>', { recuLe: plus(HEURE) });
      await lancer();
      expect(await mails()).toMatchObject({
        g1: { cle: 'K1', seul_ici: false },
        g2: { cle: 'g2', seul_ici: true },
      });
      expect(await boite()).toMatchObject({
        aLire: ['N2', 'N1'],
        basculeBilan: { retrouves: 1, gardes: 1 },
      });
    });

    it('rangé autrement : l’OS a raison, et Infomaniak suivra', async () => {
      await basculer([
        messageFictif('archive', { emplacements: [], lu: true }),
        messageFictif('lu', { lu: true }),
        messageFictif('libelle', { libelles: ['Label_2'] }),
        messageFictif('quitte'),
        messageFictif('pareil', { suivi: true }),
      ]);
      await exemplaire('INBOX', 'A', '<archive@acme.example>', { lu: true });
      await exemplaire('INBOX', 'L', '<lu@acme.example>');
      await exemplaire('INBOX', 'B', '<libelle@acme.example>');
      await exemplaire('INBOX', 'Q', '<quitte@acme.example>');
      await exemplaire('Factures', 'Q', '<quitte@acme.example>');
      await exemplaire('INBOX', 'P', '<pareil@acme.example>', { suivi: true });
      await lancer();
      const pousse = { a_pousser: true, a_deplacer: true };
      expect(await mails()).toMatchObject({
        archive: pousse,
        lu: { a_pousser: true, a_deplacer: false },
        libelle: pousse,
        quitte: pousse,
        pareil: { a_pousser: false, a_deplacer: false },
      });
      expect((await boite()).basculeBilan).toMatchObject({ ranges: 4 });
    });

    it('un mail transféré en cours d’écriture retrouve sa pièce', async () => {
      await basculer([messageFictif('g1')]);
      await lignes(
        `insert into mail_redactions (id, instance_id, boite_id, mode)
         select '00000000-0000-4000-8000-000000000001', instance_id, id, 'transferer' from mail_boites`,
      );
      await lignes(
        `insert into mail_redaction_pieces (instance_id, redaction_id, nom, type, taille, cle_message, cle_piece)
         select instance_id, id, 'plan.pdf', 'x/y', 1, 'g1', '2' from mail_redactions`,
      );
      await exemplaire('INBOX', 'K1', '<g1@acme.example>');
      await lancer();
      expect(await lignes('select cle_message, cle_piece from mail_redaction_pieces')).toEqual([
        { cle_message: 'K1', cle_piece: '2' },
      ]);
    });

    it('un exemplaire sorti de son dossier ne compte pas', async () => {
      await basculer([messageFictif('g1')]);
      await exemplaire('INBOX', 'K1', '<g1@acme.example>');
      await lignes('update mail_exemplaires set disparu = true');
      await lancer();
      expect(await mails()).toMatchObject({ g1: { cle: 'g1', seul_ici: true } });
      expect((await boite()).aLire).toEqual([]);
    });

    it('rappelée, elle ne change rien', async () => {
      await basculer([messageFictif('g1'), messageFictif('g2')]);
      await exemplaire('Archives', 'K1', '<g1@acme.example>');
      await lancer();
      const tout = () => lignes('select * from mail_messages order by id');
      const avant = [await tout(), await boite()];
      await lancer();
      expect([await tout(), await boite()]).toEqual(avant);
    });

    it('ce qui n’est qu’ici ne se retire jamais, même après une relecture complète', async () => {
      await basculer([messageFictif('g1'), messageFictif('g2')]);
      await exemplaire('INBOX', 'K1', '<g1@acme.example>');
      await lancer();
      await lignes('update mail_boites set repere = null');
      const infomaniak = new FausseBoite();
      infomaniak.fournisseur = 'infomaniak';
      infomaniak.recevoir(messageFictif('K1', { messageId: '<g1@acme.example>' }));
      for (let i = 1; i <= 4; i += 1)
        await passer(
          t.app.db,
          siege,
          infomaniak,
          plus(i * 24 * HEURE + maintenant.getTime() - LE.getTime()),
        );
      expect((await boite()).copieFinieAt).not.toBeNull();
      expect(Object.keys(await mails()).sort()).toEqual(['g1', 'g2']);
    });

    describe('ce qui n’était qu’ici arrive plus tard chez Infomaniak', () => {
      const relier = () => dans(async (tx) => relierTardifs(tx, (await boiteDe(tx))!, plus(HEURE)));

      it('il prend sa clé, sans doublon, et l’OS a toujours raison', async () => {
        await basculer([
          messageFictif('g1'),
          messageFictif('g2', { emplacements: [], libelles: ['Label_2'] }),
          messageFictif('g3'),
        ]);
        await exemplaire('INBOX', 'K1', '<g1@acme.example>');
        await lancer();
        const avant = await boite();
        await exemplaire('INBOX', 'K2', '<g2@acme.example>');
        await exemplaire('INBOX', 'N1', '<neuf@acme.example>');
        await relier();
        expect(await mails()).toEqual({
          g1: { cle: 'K1', seul_ici: false, a_pousser: false, a_deplacer: false },
          g2: { cle: 'K2', seul_ici: false, a_pousser: true, a_deplacer: true },
          g3: { cle: 'g3', seul_ici: true, a_pousser: false, a_deplacer: false },
        });
        // Le bilan suit, sans se montrer une seconde fois ; le repère et la file n'ont pas bougé.
        expect(await boite()).toMatchObject({
          basculeBilan: { retrouves: 2, gardes: 1, le: avant.basculeBilan!.le },
          repere: avant.repere,
          aLire: avant.aLire,
        });
      });

      it('un logiciel qui donne le même identifiant à tous ses mails : le suivant est bien un nouveau', async () => {
        await basculer([messageFictif('g1', { messageId: '<facture@acme.example>' })]);
        await lancer();
        await exemplaire('INBOX', 'K9', '<facture@acme.example>', { recuLe: plus(3 * HEURE) });
        await relier();
        expect(await mails()).toMatchObject({ g1: { cle: 'g1', seul_ici: true } });
      });

      it('rien à relier : rien ne change', async () => {
        await basculer([messageFictif('g1'), messageFictif('g2')]);
        await exemplaire('INBOX', 'K1', '<g1@acme.example>');
        await lancer();
        const tout = () => lignes('select * from mail_messages order by id');
        const avant = [await tout(), await boite()];
        await relier();
        expect([await tout(), await boite()]).toEqual(avant);
      });
    });

    it('12 000 mails en moins de cinq secondes', async () => {
      await basculer([]);
      await lignes(
        `with b as (select id boite, instance_id i from mail_boites),
          c as (insert into mail_conversations (instance_id, boite_id, cle_fil, dernier_at)
            select i, boite, 'fil' || n, now() from b, generate_series(1, 12000) n returning id, cle_fil)
         insert into mail_messages
           (instance_id, boite_id, conversation_id, cle, source, source_id, message_id, recu_le, vu_at, texte, emplacements)
         select i, boite, c.id, 'g' || c.cle_fil, 'gmail', 'g' || c.cle_fil, '<' || c.cle_fil || '>',
           now(), now(), repeat('texte ', 800), '{boite}' from b, c`,
      );
      await lignes(
        `insert into mail_exemplaires
           (instance_id, boite_id, dossier_id, uid, cle, message_id, lu, suivi, recu_le, version)
         select instance_id, boite_id, id, n, 'K' || n, '<fil' || n || '>', n % 2 = 0, false, now(), 1
         from mail_dossiers, generate_series(1, 12000) n where chemin = 'INBOX'`,
      );
      const debut = performance.now();
      await lancer();
      expect(performance.now() - debut).toBeLessThan(5000);
      expect((await boite()).basculeBilan).toMatchObject({ retrouves: 12000, gardes: 0 });
    }, 60_000);
  });
});
