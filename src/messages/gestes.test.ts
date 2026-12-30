import { asc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { messageFictif } from '../../test/message-fictif.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { createInstance } from '../instances/service.js';
import { rangerEtats, rangerLibelles, rangerMessages, recalculer } from './copie.js';
import { appliquer, remettre, type Geste } from './gestes.js';
import { colonne, mailsARepondre, pageMails, type VueMails } from './lecture.js';
import { boiteDe, creerBoite } from './passage.js';
import { mailConversations, mailLibelles, mailMessageLibelles, mailMessages } from './schema.js';
import type { MessageLu } from './types.js';

const MOI = 'moi@exemple.example';
const moi = { nom: 'Moi', adresse: MOI };
const HEURE = 3_600_000;
const JOUR = 24 * HEURE;
// Écrit par Marc à Paul.
const parti: Partial<MessageLu> = {
  de: moi,
  a: [{ nom: 'Paul Fictif', adresse: 'paul@acme.example' }],
  emplacements: ['envoyes'],
  lu: true,
};
const MAINTENANT = new Date(Date.UTC(2026, 11, 28, 9));
const a = (ms: number) => new Date(MAINTENANT.getTime() + ms);

describe('Gestes sur les mails', () => {
  let t: TestApp;
  let siege: Instance;

  const dans = <T>(fn: Parameters<typeof withInstance<T>>[2]) =>
    withInstance(t.app.db, siege.id, fn);
  const ranger = (...lus: MessageLu[]) =>
    dans(async (tx) => {
      const boite = (await boiteDe(tx))!;
      await recalculer(tx, boite, await rangerMessages(tx, boite, lus, MAINTENANT));
    });
  // Un mail reçu de Paul il y a une heure, dans la conversation de son choix.
  const mail = (cle: string, fil: string, o: Partial<MessageLu> = {}) =>
    messageFictif(cle, { objet: fil, cleFil: fil, recuLe: a(-HEURE), ...o });
  const idDe = async (objet: string) =>
    (await dans((tx) => tx.select().from(mailConversations))).find((c) => c.objet === objet)!.id;
  const faire = async (objets: string[], geste: Geste, le = MAINTENANT) => {
    const ids = await Promise.all(objets.map(idDe));
    return dans((tx) => appliquer(tx, ids, geste, le));
  };
  const etats = async () => {
    const lignes = await dans((tx) =>
      tx.select().from(mailMessages).orderBy(asc(mailMessages.cle)),
    );
    const poses = await dans((tx) =>
      tx
        .select({ id: mailMessageLibelles.messageId, nom: mailLibelles.nom })
        .from(mailMessageLibelles)
        .innerJoin(mailLibelles, eq(mailLibelles.id, mailMessageLibelles.libelleId))
        .orderBy(mailLibelles.nom),
    );
    return Object.fromEntries(
      lignes.map((l) => [
        l.cle,
        [
          ...l.emplacements,
          ...poses.filter((p) => p.id === l.id).map((p) => `#${p.nom}`),
          ...(l.lu ? [] : ['non lu']),
          ...(l.suivi ? ['suivi'] : []),
          ...(l.aPousserAt ? ['à pousser'] : []),
        ].join(' '),
      ]),
    );
  };
  const vue = async (v: VueMails, le = MAINTENANT) => {
    const p = await dans((tx) => pageMails(tx, { vue: v, filtre: 'tous' }, le));
    return {
      revenues: p.revenues.map((l) => l.objet),
      reste: [...p.aRepondre, ...p.lignes].map((l) => l.objet),
    };
  };

  beforeAll(async () => {
    t = await setupTestApp();
    siege = await createInstance(t.owner.db, { slug: 'siege', nom: 'Siège', type: 'propre' });
  });
  beforeEach(async () => {
    await t.owner.pool.query('delete from mail_boites');
    await creerBoite(t.app.db, siege, MOI, 'infomaniak');
    await dans(async (tx) =>
      rangerLibelles(
        tx,
        (await boiteDe(tx))!,
        ['Clients', 'Perso'].map((nom) => ({ cle: nom, nom, fond: null, encre: null })),
      ),
    );
  });
  afterAll(() => t.drop());

  it('archive sans toucher aux libellés, ni à ce qui n’a pas à bouger', async () => {
    await ranger(
      mail('1', 'devis', { libelles: ['Clients'] }),
      mail('2', 'devis', { ...parti }),
      mail('3', 'autre'),
    );
    await faire(['devis'], { geste: 'archiver' });
    expect(await etats()).toEqual({
      1: '#Clients non lu à pousser',
      2: 'envoyes',
      3: 'boite non lu',
    });
    expect((await vue('boite')).reste).toEqual(['autre']);
    expect((await vue('tous')).reste).toHaveLength(2);
  });

  it('jette et rend une conversation entière, chaque mail à sa place', async () => {
    await ranger(mail('1', 'devis'), mail('2', 'devis', { ...parti }));
    await faire(['devis'], { geste: 'corbeille' });
    expect(await etats()).toEqual({
      1: 'corbeille non lu à pousser',
      2: 'corbeille à pousser',
    });
    expect((await vue('corbeille')).reste).toEqual(['devis']);
    await faire(['devis'], { geste: 'restaurer' });
    expect(await etats()).toEqual({ 1: 'boite non lu à pousser', 2: 'envoyes à pousser' });
  });

  it('rend un brouillon jeté parmi les brouillons, même relu entre-temps', async () => {
    await ranger(mail('1', 'devis', { ...parti, emplacements: ['brouillons'] }));
    await faire(['devis'], { geste: 'corbeille' });
    await t.owner.pool.query('update mail_messages set a_pousser_at = null');
    const jete = mail('1', 'devis', { ...parti, emplacements: ['corbeille'] });
    await ranger(jete);
    await dans(async (tx) => {
      const etat = { ...jete, libellesQuittes: [] };
      await rangerEtats(tx, (await boiteDe(tx))!, [etat], MAINTENANT);
    });
    expect((await vue('brouillons')).reste).toEqual([]);
    expect((await vue('corbeille')).reste).toEqual(['devis']);
    await faire(['devis'], { geste: 'restaurer' });
    expect(await etats()).toEqual({ 1: 'brouillons à pousser' });
    expect((await vue('envoyes')).reste).toEqual([]);
  });

  it('écarte un indésirable, jamais les réponses de Marc', async () => {
    await ranger(mail('1', 'offre'), mail('2', 'offre', { ...parti }), mail('3', 'pub'));
    await faire(['offre', 'pub'], { geste: 'spam' });
    expect(await etats()).toEqual({
      1: 'spam non lu à pousser',
      2: 'envoyes',
      3: 'spam non lu à pousser',
    });
    expect((await vue('spam')).reste).toEqual(['pub']);
    await faire(['pub'], { geste: 'pas_spam' });
    expect((await etats())[3]).toBe('boite non lu à pousser');
  });

  it('remet dans la boîte ce qui a été reçu, pas ce qui a été envoyé', async () => {
    await ranger(mail('1', 'devis', { emplacements: [] }), mail('2', 'devis', { ...parti }));
    await faire(['devis'], { geste: 'boite' });
    expect(await etats()).toEqual({ 1: 'boite non lu à pousser', 2: 'envoyes' });
  });

  it('remet dans la boîte un mail que Marc s’est envoyé', async () => {
    await ranger(mail('1', 'note', { ...parti, a: [moi], emplacements: ['boite', 'envoyes'] }));
    await faire(['note'], { geste: 'archiver' });
    expect((await vue('boite')).reste).toEqual([]);
    await faire(['note'], { geste: 'boite' });
    expect((await vue('boite')).reste).toEqual(['note']);
    expect((await etats())[1]).toBe('boite envoyes à pousser');
  });

  it('lit tout, mais ne remet en non lu que le dernier mail reçu', async () => {
    await ranger(
      mail('1', 'devis', { recuLe: a(-3 * HEURE) }),
      mail('2', 'devis', { recuLe: a(-2 * HEURE) }),
      mail('3', 'devis', { ...parti }),
    );
    await faire(['devis'], { geste: 'lu' });
    expect(await etats()).toEqual({ 1: 'boite à pousser', 2: 'boite à pousser', 3: 'envoyes' });
    await faire(['devis'], { geste: 'non_lu' });
    expect(await etats()).toEqual({
      1: 'boite à pousser',
      2: 'boite non lu à pousser',
      3: 'envoyes',
    });
  });

  it('suit le dernier mail, et ne suit plus aucun', async () => {
    await ranger(
      mail('1', 'devis', { suivi: true, recuLe: a(-3 * HEURE), lu: true }),
      mail('2', 'devis', { lu: true }),
    );
    await faire(['devis'], { geste: 'suivre' });
    expect(await etats()).toEqual({ 1: 'boite suivi', 2: 'boite suivi à pousser' });
    await faire(['devis'], { geste: 'ne_plus_suivre' });
    expect(await etats()).toEqual({ 1: 'boite à pousser', 2: 'boite à pousser' });
  });

  it('pose et retire des libellés sur toute la conversation', async () => {
    await ranger(
      mail('1', 'devis', { libelles: ['Perso'], lu: true }),
      mail('2', 'devis', { lu: true }),
    );
    const ids = await dans((tx) => tx.select().from(mailLibelles));
    const id = (nom: string) => ids.find((l) => l.nom === nom)!.id;
    await faire(['devis'], {
      geste: 'libeller',
      ajouter: [id('Clients'), crypto.randomUUID()],
      retirer: [id('Perso')],
    });
    expect(await etats()).toEqual({
      1: 'boite #Clients à pousser',
      2: 'boite #Clients à pousser',
    });
  });

  it('range dans un libellé : la conversation le porte, et quitte la boîte et l’attente', async () => {
    await ranger(mail('1', 'devis', { libelles: ['Perso'], lu: true }));
    await faire(['devis'], { geste: 'attente', jusqua: a(JOUR) });
    const ids = await dans((tx) => tx.select().from(mailLibelles));
    const id = (nom: string) => ids.find((l) => l.nom === nom)!.id;
    const fait = await faire(['devis'], {
      geste: 'libeller',
      ajouter: [id('Clients')],
      retirer: [id('Perso')],
      horsBoite: true,
    });
    expect(await etats()).toEqual({ 1: '#Clients à pousser' });
    expect((await vue('attente')).reste).toEqual([]);
    await dans((tx) => remettre(tx, fait, a(5000)));
    expect(await etats()).toEqual({ 1: 'boite #Perso à pousser' });
    expect((await vue('attente')).reste).toEqual(['devis']);
  });

  it('laisse dans la boîte ce qu’on range dans un libellé disparu', async () => {
    await ranger(mail('1', 'devis', { lu: true }));
    await faire(['devis'], {
      geste: 'libeller',
      ajouter: [crypto.randomUUID()],
      retirer: [],
      horsBoite: true,
    });
    expect(await etats()).toEqual({ 1: 'boite' });
  });

  it('annule exactement un lot, même quand ses mails n’étaient pas au même endroit', async () => {
    await ranger(
      mail('1', 'a', { libelles: ['Clients'], suivi: true }),
      mail('2', 'a', { emplacements: [], lu: true }),
      mail('3', 'b', { ...parti }),
      mail('4', 'c', { lu: true }),
    );
    await faire(['b'], { geste: 'attente', jusqua: a(JOUR) });
    const avant = await etats();
    const fait = await faire(['a', 'b'], { geste: 'corbeille' });
    expect(fait.conversations).toHaveLength(2);
    expect((await vue('attente')).reste).toEqual([]);
    await dans((tx) => remettre(tx, fait, a(5000)));
    const apres = await etats();
    expect(Object.values(apres).map((e) => e.replace(/ ?à pousser/, ''))).toEqual(
      Object.values(avant),
    );
    expect((await vue('attente')).reste).toEqual(['b']);
    expect(apres[4]).toBe('boite');
  });

  it('garde le geste quand la copie relit le même mail au même moment', async () => {
    await ranger(mail('1', 'devis', { lu: true }));
    await faire(['devis'], { geste: 'archiver' });
    await ranger(mail('1', 'devis'));
    await dans(async (tx) => {
      const boite = (await boiteDe(tx))!;
      const etat = {
        cle: '1',
        lu: false,
        suivi: true,
        emplacements: ['boite' as const],
        libelles: ['Perso'],
        libellesQuittes: [],
      };
      await recalculer(tx, boite, await rangerEtats(tx, boite, [etat], MAINTENANT));
    });
    expect(await etats()).toEqual({ 1: 'à pousser' });
  });

  it('seulement lu ou suivi dans l’OS, un mail suit ce que le téléphone en a fait', async () => {
    await ranger(mail('1', 'devis', { libelles: ['Perso'] }), mail('2', 'autre'));
    await faire(['devis', 'autre'], { geste: 'lu' });
    const range = (cle: string, fil: string) =>
      mail(cle, fil, { emplacements: ['corbeille'], libelles: ['Clients'] });
    await ranger(range('1', 'devis'));
    await dans(async (tx) => {
      const boite = (await boiteDe(tx))!;
      const etat = { ...range('2', 'autre'), libellesQuittes: [] };
      await recalculer(tx, boite, await rangerEtats(tx, boite, [etat], MAINTENANT));
    });
    expect(await etats()).toEqual({
      1: 'corbeille #Clients à pousser',
      2: 'corbeille #Clients à pousser',
    });
  });

  it('ne fait rien d’une conversation disparue ou d’un autre espace', async () => {
    const fait = await dans((tx) =>
      appliquer(tx, [crypto.randomUUID()], { geste: 'archiver' }, MAINTENANT),
    );
    expect(fait).toEqual({ messages: [], conversations: [] });
  });

  describe('Mise en attente', () => {
    const attendre = (objet: string, jusqua: Date | null, le?: Date) =>
      faire([objet], { geste: 'attente', jusqua }, le);

    it('sort la conversation de la boîte, puis la ramène en tête', async () => {
      await ranger(
        mail('1', 'devis', { a: [moi] }),
        mail('2', 'parti', { ...parti, recuLe: a(-JOUR) }),
        mail('3', 'récent', { automatique: true }),
      );
      await attendre('devis', a(JOUR));
      await attendre('parti', a(2 * JOUR));
      expect(await vue('boite')).toEqual({ revenues: [], reste: ['récent'] });
      // La prochaine à revenir d'abord.
      expect((await vue('attente')).reste).toEqual(['devis', 'parti']);
      expect(await dans((tx) => colonne(tx, MAINTENANT))).toMatchObject({ attente: 2, nonLus: 1 });
      expect((await dans((tx) => mailsARepondre(tx, MAINTENANT))).n).toBe(0);

      const demain = a(JOUR);
      expect(await vue('boite', demain)).toEqual({ revenues: ['devis'], reste: ['récent'] });
      expect((await vue('attente', demain)).reste).toEqual(['parti']);
      // Même un mail seulement envoyé revient.
      expect((await vue('boite', a(2 * JOUR))).revenues).toEqual(['parti', 'devis']);
      expect((await etats())[1]).toBe('boite non lu');
    });

    it('ramène dès qu’on répond, pas quand Marc écrit', async () => {
      await ranger(mail('1', 'devis', { a: [moi], lu: true }));
      await attendre('devis', a(3 * JOUR));
      await ranger(mail('2', 'devis', { ...parti, recuLe: a(HEURE) }));
      expect((await vue('boite', a(HEURE))).reste).toEqual([]);
      await ranger(mail('3', 'devis', { a: [moi], recuLe: a(2 * HEURE) }));
      expect(await vue('boite', a(2 * HEURE))).toEqual({ revenues: [], reste: ['devis'] });
      expect((await vue('attente', a(2 * HEURE))).reste).toEqual([]);
    });

    it('ne cache pas un mail arrivé juste avant, et pas encore copié', async () => {
      await ranger(mail('1', 'devis', { recuLe: a(-HEURE) }));
      await attendre('devis', a(3 * JOUR));
      await ranger(mail('2', 'devis', { recuLe: a(-30_000) }));
      expect((await vue('attente')).reste).toEqual([]);
    });

    it('en sort quand Marc archive, jette, répond après le retour, ou la ramène', async () => {
      await ranger(mail('1', 'a'), mail('2', 'b'), mail('3', 'c'), mail('4', 'd'));
      for (const objet of ['a', 'b', 'c', 'd']) await attendre(objet, a(JOUR));
      await attendre('a', null);
      expect((await vue('boite')).reste).toEqual(['a']);
      await faire(['b'], { geste: 'corbeille' });
      await faire(['c'], { geste: 'archiver' }, a(2 * JOUR));
      await ranger(mail('5', 'd', { ...parti, recuLe: a(2 * JOUR) }));
      expect(await vue('boite', a(3 * JOUR))).toEqual({ revenues: [], reste: ['a', 'd'] });
    });
  });
});
