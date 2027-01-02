import { asc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { FausseBoite } from '../../test/fausse-boite.js';
import { messageFictif } from '../../test/message-fictif.js';
import { fabrique } from '../../test/transfert.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { createInstance } from '../instances/service.js';
import {
  AutreBoite,
  creerBoite,
  effacerBoite,
  EspaceSansBoite,
  passer,
  tournerCopies,
} from './passage.js';
import { mailBoites, mailConversations, mailMessages } from './schema.js';
import { SourceIndisponible } from './types.js';

const MOI = 'moi@exemple.example';
const H = Date.UTC(2026, 11, 20, 8);
const minute = (n: number) => new Date(H + n * 60_000);

describe('Passages de la copie', () => {
  let t: TestApp;
  let siege: Instance;
  let source: FausseBoite;
  let n: number;

  const dans = <T>(fn: Parameters<typeof withInstance<T>>[2]) =>
    withInstance(t.app.db, siege.id, fn);
  const passe = (s = source) => passer(t.app.db, siege, s, minute(n++));
  const boite = async () => (await dans((tx) => tx.select().from(mailBoites)))[0]!;
  const cles = async () =>
    (
      await dans((tx) =>
        tx.select({ cle: mailMessages.cle }).from(mailMessages).orderBy(asc(mailMessages.cle)),
      )
    ).map((m) => m.cle);
  const remplir = (nombre: number, s = source) => {
    for (let i = 0; i < nombre; i += 1)
      s.recevoir(
        messageFictif(`m${String(i).padStart(3, '0')}`, {
          recuLe: new Date(Date.UTC(2026, 10, 1) + i * 60_000),
        }),
      );
  };

  beforeAll(async () => {
    t = await setupTestApp();
    siege = await createInstance(t.owner.db, { slug: 'siege', nom: 'Siège', type: 'propre' });
  });
  beforeEach(async () => {
    await t.owner.pool.query('delete from mail_boites');
    source = new FausseBoite();
    n = 0;
    await creerBoite(t.app.db, siege, MOI);
  });
  afterAll(() => t.drop());

  it('copie 150 messages en trois passages, sans doublon', async () => {
    remplir(150);
    await passe();
    expect(await cles()).toHaveLength(60);
    // Les plus récents d'abord.
    expect((await cles())[0]).toBe('m090');
    expect((await boite()).copieFinieAt).toBeNull();
    await passe();
    expect(await cles()).toHaveLength(120);
    await passe();
    expect(await cles()).toHaveLength(150);
    expect(source.lectures.flat()).toHaveLength(150);
    expect(await boite()).toMatchObject({
      copieFinieAt: minute(2),
      releveAt: minute(2),
      total: 150,
      alias: ['contact@exemple.example'],
      echecs: 0,
      erreur: null,
    });
  });

  it('reprend après un arrêt au milieu', async () => {
    remplir(130);
    await passe();
    source.avantLecture = () => Promise.reject(new Error('arrêt brutal'));
    await passe();
    source.avantLecture = () => Promise.resolve();
    n += 10;
    await passe();
    await passe();
    expect(await cles()).toHaveLength(130);
    expect((await boite()).copieFinieAt).not.toBeNull();
  });

  it('fait passer un nouveau mail devant la première copie', async () => {
    remplir(200);
    await passe();
    source.recevoir(messageFictif('nouveau', { recuLe: minute(0) }));
    await passe();
    expect(source.lectures[1]?.[0]).toBe('nouveau');
    await passe();
    await passe();
    expect(await cles()).toHaveLength(201);
  });

  it('suit les changements et les suppressions une fois la copie finie', async () => {
    remplir(3);
    await passe();
    source.recevoir({ ...source.messages.get('m000')!, lu: true, emplacements: [] });
    source.supprimer('m001');
    await passe();
    expect(await cles()).toEqual(['m000', 'm002']);
    const [c] = await dans((tx) =>
      tx.select().from(mailConversations).orderBy(asc(mailConversations.cleFil)),
    );
    expect(c).toMatchObject({ cleFil: 'fil-m000', nonLus: 0, enBoite: false });
    // Rien de neuf : rien n'est relu.
    const avant = source.lectures.length;
    await passe();
    expect(source.lectures).toHaveLength(avant);
  });

  it('met de côté un message illisible et termine la copie', async () => {
    remplir(70);
    source.illisibles.add('m069');
    await passe();
    expect(await cles()).toHaveLength(59);
    await passe();
    expect(await cles()).toHaveLength(69);
    expect(await boite()).toMatchObject({ aLire: [], erreur: null, misDeCote: ['m069'] });
    expect((await boite()).copieFinieAt).not.toBeNull();
  });

  it('réessaie toutes les heures ce qui a été mis de côté', async () => {
    remplir(3);
    source.illisibles.add('m001');
    await passe();
    n = 59;
    await passe();
    expect(source.lectures.flat().filter((c) => c === 'm001')).toHaveLength(1);
    await passe();
    expect(source.lectures.at(-1)).toEqual(['m001']);
    expect((await boite()).misDeCote).toEqual(['m001']);
    // Google sait enfin le lire.
    source.illisibles.clear();
    n = 121;
    await passe();
    expect(await cles()).toEqual(['m000', 'm001', 'm002']);
    expect((await boite()).misDeCote).toEqual([]);
  });

  it('oublie ce qui était de côté et n’existe plus', async () => {
    remplir(2);
    source.illisibles.add('m001');
    await passe();
    source.supprimer('m001');
    await passe();
    expect((await boite()).misDeCote).toEqual([]);
  });

  it('ne lit pas plus d’un lot par minute, même en actualisant sans arrêt', async () => {
    remplir(200);
    const lire = (s: number) =>
      passer(t.app.db, siege, source, new Date(H + s * 1000), { toutDeSuite: true });
    await lire(0);
    for (const s of [10, 20, 30]) await lire(s);
    expect(source.lectures.flat()).toHaveLength(60);
    // La minuterie n'est pas à la milliseconde près.
    await lire(59.9);
    expect(source.lectures.flat()).toHaveLength(120);
  });

  it('actualiser lit ce qui vient d’arriver, dans la limite de la minute', async () => {
    remplir(5);
    await passe();
    source.recevoir(messageFictif('nouveau', { recuLe: minute(0) }));
    await passer(t.app.db, siege, source, new Date(H + 5000), { toutDeSuite: true });
    expect(await cles()).toContain('nouveau');
  });

  it('lit les nouveaux mails même quand la liste des anciens est refusée', async () => {
    remplir(150);
    await passe();
    const lister = vi
      .spyOn(source, 'lister')
      .mockRejectedValue(new SourceIndisponible('Gmail ne répond pas.', false, 500));
    source.recevoir(messageFictif('nouveau', { recuLe: minute(0) }));
    expect(await passe()).toBe('Gmail ne répond pas.');
    expect(await cles()).toContain('nouveau');
    lister.mockRestore();
    n += 5;
    await passe();
    expect(await cles()).toHaveLength(151);
  });

  it('ne supprime pas un mail oublié par la liste, seulement s’il n’existe plus', async () => {
    remplir(3);
    await passe();
    source.repereExpire = true;
    vi.spyOn(source, 'lister').mockResolvedValue({ cles: ['m002'], suivant: null });
    source.messages.delete('m000');
    await passe();
    await passe();
    expect(await cles()).toEqual(['m001', 'm002']);
    expect((await boite()).copieFinieAt).not.toBeNull();
  });

  it('ne copie qu’une boîte par espace', async () => {
    await creerBoite(t.app.db, siege, MOI.toUpperCase());
    await expect(creerBoite(t.app.db, siege, 'autre@exemple.example')).rejects.toThrow(
      new AutreBoite(
        `L’OS copie déjà la boîte ${MOI}. Effacez cette copie avant d’en commencer une autre.`,
      ),
    );
    expect(await dans((tx) => tx.select().from(mailBoites))).toHaveLength(1);
  });

  it('met de côté le seul message impossible à écrire', async () => {
    remplir(10);
    source.recevoir(messageFictif('impossible', { recuLe: new Date(NaN) }));
    await passe();
    expect(await cles()).toHaveLength(10);
    expect(await boite()).toMatchObject({ aLire: [], erreur: null, misDeCote: ['impossible'] });
  });

  it('garde un message déjà copié devenu illisible, même quand tout est relu', async () => {
    remplir(3);
    await passe();
    source.illisibles.add('m001');
    source.repereExpire = true;
    await passe();
    await passe();
    expect(await cles()).toEqual(['m000', 'm001', 'm002']);
    expect((await boite()).copieFinieAt).not.toBeNull();
  });

  it('refuse un autre compte Google sans rien lire, puis reprend', async () => {
    remplir(2);
    await passe();
    const autre = new FausseBoite();
    autre.adresse = 'autre@exemple.example';
    autre.recevoir(messageFictif('etranger'));
    await passe(autre);
    expect(autre.lectures).toEqual([]);
    expect(await cles()).toEqual(['m000', 'm001']);
    expect(await boite()).toMatchObject({
      aReconnecter: true,
      erreur: `La messagerie branchée est celle d’un autre compte. Reconnectez ${MOI} dans Paramètres > Connexions.`,
    });
    source.recevoir(messageFictif('suite'));
    await passe();
    expect(await cles()).toEqual(['m000', 'm001', 'suite']);
    expect(await boite()).toMatchObject({ aReconnecter: false, erreur: null });
  });

  it('ne laisse rien d’une copie effacée pendant un passage', async () => {
    remplir(5);
    source.avantLecture = () => effacerBoite(t.app.db, siege);
    expect(await passe()).toBeNull();
    for (const table of ['mail_boites', 'mail_conversations', 'mail_messages']) {
      const { rows } = await t.owner.pool.query(`select count(*)::int as n from ${table}`);
      expect(rows[0]).toEqual({ n: 0 });
    }
  });

  it('repère expiré : relit tout, retire le supprimé, garde le contact choisi à la main', async () => {
    remplir(70);
    await passe();
    await passe();
    const contactId = await fabrique(t).contact(siege, 'Paul Fictif');
    await dans((tx) => tx.update(mailConversations).set({ contactId }));
    source.messages.delete('m005');
    source.repereExpire = true;
    await passe();
    expect((await boite()).copieFinieAt).toBeNull();
    expect(await cles()).toHaveLength(70);
    await passe();
    await passe();
    expect(await cles()).toHaveLength(69);
    expect((await boite()).copieFinieAt).not.toBeNull();
    const lignes = await dans((tx) => tx.select().from(mailConversations));
    expect(lignes).toHaveLength(69);
    expect(lignes.every((c) => c.contactId === contactId)).toBe(true);
  });

  it('en panne, garde la file, espace les essais, puis reprend', async () => {
    remplir(100);
    await passe();
    source.panne = new SourceIndisponible('Gmail ne répond pas.', false, 503);
    expect(await passe()).toBe('Gmail ne répond pas.');
    expect(await boite()).toMatchObject({
      echecs: 1,
      erreur: 'Gmail ne répond pas.',
      prochainEssaiAt: minute(2),
      aReconnecter: false,
    });
    const attentes: number[] = [];
    for (let i = 0; i < 6; i += 1) {
      const quand = (await boite()).prochainEssaiAt!;
      await passer(t.app.db, siege, source, quand);
      attentes.push(((await boite()).prochainEssaiAt!.getTime() - quand.getTime()) / 60_000);
    }
    expect(attentes).toEqual([2, 4, 8, 16, 30, 30]);
    // Avant l'heure, rien n'est tenté, sauf si on le demande.
    source.panne = null;
    const tot = new Date((await boite()).prochainEssaiAt!.getTime() - 60_000);
    await passer(t.app.db, siege, source, tot);
    expect(await cles()).toHaveLength(60);
    await passer(t.app.db, siege, source, tot, { toutDeSuite: true });
    expect(await cles()).toHaveLength(100);
    expect(await boite()).toMatchObject({ echecs: 0, erreur: null, prochainEssaiAt: null });
  });

  it('à reconnecter : l’état le dit', async () => {
    source.panne = new SourceIndisponible('Google demande de reconnecter.', true, 401);
    await passe();
    expect(await boite()).toMatchObject({ aReconnecter: true });
  });

  it('relit les libellés quand un message en porte un nouveau', async () => {
    remplir(1);
    await passe();
    source.libellesDeLaBoite = [{ cle: 'L9', nom: 'Nouveau', fond: null, encre: null }];
    source.recevoir(messageFictif('avec', { libelles: ['L9'] }));
    await passe();
    const { rows } = await t.owner.pool.query(
      'select l.nom from mail_message_libelles x join mail_libelles l on l.id = x.libelle_id',
    );
    expect(rows).toEqual([{ nom: 'Nouveau' }]);
  });

  it('deux passages simultanés n’en font qu’un', async () => {
    remplir(100);
    await Promise.all([passe(), passe()]);
    expect(source.lectures).toHaveLength(1);
    expect(await cles()).toHaveLength(60);
  });

  it('ne journalise jamais le contenu d’un mail', async () => {
    source.avantLecture = () =>
      Promise.reject(Object.assign(new Error('insert TEMOIN secret'), { code: '22021' }));
    source.recevoir(messageFictif('a'));
    const probleme = await passe();
    expect(probleme).toMatch(/22021/);
    expect(probleme).not.toContain('TEMOIN');
    expect((await boite()).erreur).toBe('La copie a rencontré un problème.');
  });

  describe('plusieurs espaces', () => {
    let mandat: Instance;
    const LUI = 'moi@client.example';
    const clesDe = async (i: Instance) =>
      (
        await withInstance(t.app.db, i.id, (tx) =>
          tx.select({ cle: mailMessages.cle }).from(mailMessages).orderBy(asc(mailMessages.cle)),
        )
      ).map((m) => m.cle);
    beforeAll(async () => {
      mandat = await createInstance(t.owner.db, { slug: 'mandat', nom: 'Mandat', type: 'mandat' });
    });

    it('copie la boîte de chacun chez lui, et seulement une boîte demandée', async () => {
      remplir(2);
      const sienne = new FausseBoite();
      sienne.adresse = LUI;
      sienne.recevoir(messageFictif('chez-lui'));
      const ouvrir = vi.fn((i: Instance) => Promise.resolve(i.id === siege.id ? source : sienne));
      await tournerCopies(t.app.db, ouvrir, () => undefined, minute(0));
      expect(ouvrir).toHaveBeenCalledTimes(1);
      await creerBoite(t.app.db, mandat, LUI);
      await tournerCopies(t.app.db, ouvrir, () => undefined, minute(1));
      expect(await clesDe(siege)).toEqual(['m000', 'm001']);
      expect(await clesDe(mandat)).toEqual(['chez-lui']);
      await effacerBoite(t.app.db, siege);
      expect(await clesDe(mandat)).toEqual(['chez-lui']);
    });

    it('refuse une démonstration, et une boîte déjà copiée ailleurs', async () => {
      const demo = await createInstance(t.owner.db, {
        slug: 'demo',
        nom: 'Démo',
        type: 'prospect',
      });
      await expect(creerBoite(t.app.db, demo, LUI)).rejects.toThrow(EspaceSansBoite);
      const double = creerBoite(t.app.db, mandat, MOI.toUpperCase());
      await expect(double).rejects.toThrow(AutreBoite);
      await expect(double).rejects.toThrow('Cette boîte est déjà copiée dans l’espace Siège.');
      expect(await clesDe(mandat)).toEqual([]);
    });

    it('une boîte qui ne répond pas n’arrête pas les autres', async () => {
      await creerBoite(t.app.db, mandat, LUI);
      const sienne = new FausseBoite();
      sienne.adresse = LUI;
      sienne.recevoir(messageFictif('chez-lui'));
      let repondre: (s: FausseBoite) => void = () => undefined;
      const muette = new Promise<FausseBoite>((ok) => {
        repondre = ok;
      });
      const tour = tournerCopies(
        t.app.db,
        (i) => (i.id === siege.id ? muette : Promise.resolve(sienne)),
        () => undefined,
        minute(0),
      );
      await vi.waitFor(async () => expect(await clesDe(mandat)).toEqual(['chez-lui']), {
        timeout: 20_000,
      });
      repondre(source);
      await tour;
    });
  });

  it('ne relit pas un mail déjà copié qui a seulement été lu ou rangé', async () => {
    remplir(3);
    await passe();
    const etats: string[][] = [];
    const avecEtats = Object.assign(new FausseBoite(), {
      messages: source.messages,
      etats: (cles: string[]) => {
        etats.push(cles);
        return Promise.resolve(
          cles.map((cle) => ({
            cle,
            lu: true,
            suivi: false,
            emplacements: [],
            libelles: [],
            libellesQuittes: [],
          })),
        );
      },
      changements: () => Promise.resolve({ touches: ['m001', 'neuf'], supprimes: [], repere: '9' }),
    });
    avecEtats.recevoir(messageFictif('neuf'));
    await passe(avecEtats);
    expect(etats).toEqual([['m001']]);
    expect(avecEtats.lectures).toEqual([['neuf']]);
    const [c] = await dans((tx) =>
      tx.select().from(mailConversations).where(eq(mailConversations.cleFil, 'fil-m001')),
    );
    expect(c).toMatchObject({ enBoite: false, nonLus: 0 });
    expect((await boite()).repere).toBe('9');
  });

  it('ne mélange pas la boîte d’un fournisseur avec la copie d’un autre', async () => {
    remplir(2);
    await passe();
    const ailleurs = new FausseBoite();
    ailleurs.fournisseur = 'infomaniak';
    ailleurs.recevoir(messageFictif('x'));
    await passe(ailleurs);
    expect(await cles()).toEqual(['m000', 'm001']);
    expect(await boite()).toMatchObject({ aReconnecter: true });
    expect((await boite()).erreur).toMatch(/autre fournisseur/);

    // La première messagerie est rebranchée : la copie reprend où elle en était.
    source.recevoir(messageFictif('neuf'));
    await passe();
    expect(await cles()).toContain('neuf');
    expect(await boite()).toMatchObject({ aReconnecter: false, erreur: null });
  });
});
