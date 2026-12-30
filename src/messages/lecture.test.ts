import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { FausseBoite } from '../../test/fausse-boite.js';
import { messageFictif } from '../../test/message-fictif.js';
import { fabrique } from '../../test/transfert.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { createInstance } from '../instances/service.js';
import { rangerLibelles, rangerMessages, recalculer } from './copie.js';
import {
  colonne,
  conversation,
  pageMails,
  sansReponse,
  type Colonne,
  type ConversationVue,
  type PageMails,
  type VueMails,
} from './lecture.js';
import { registerGestesRoutes } from './gestes.routes.js';
import { modifierLibelle } from './libelles.js';
import { boiteDe, creerBoite } from './passage.js';
import { registerMessagesRoutes } from './routes.js';
import type { LibelleLu, MessageLu } from './types.js';

const MOI = 'moi@exemple.example';
const moi = { nom: 'Moi', adresse: MOI };
const JOUR = 86_400_000;
const MAINTENANT = new Date(Date.UTC(2026, 11, 28, 9));
const ilYA = (jours: number) => new Date(MAINTENANT.getTime() - jours * JOUR);
const libelle = (cle: string, nom: string): LibelleLu => ({ cle, nom, fond: null, encre: null });

describe('Lecture des mails', () => {
  let t: TestApp;
  let siege: Instance;
  let autre: Instance;
  let app: FastifyInstance;
  let source: FausseBoite;
  let secretsDir: string;

  const dans = <T>(fn: Parameters<typeof withInstance<T>>[2], i = siege) =>
    withInstance(t.app.db, i.id, fn);
  const ranger = (lus: MessageLu[], libelles?: LibelleLu[]) =>
    dans(async (tx) => {
      const boite = (await boiteDe(tx))!;
      if (libelles) await rangerLibelles(tx, boite, libelles);
      await recalculer(tx, boite, await rangerMessages(tx, boite, lus, MAINTENANT));
    });
  const page = (
    vue: VueMails = 'boite',
    o: { filtre?: 'tous' | 'nonlus' | 'pj'; q?: string; suite?: string } = {},
    maintenant = MAINTENANT,
  ): Promise<PageMails> => dans((tx) => pageMails(tx, { vue, filtre: 'tous', ...o }, maintenant));
  const objets = (lignes: { objet: string | null }[]) => lignes.map((l) => l.objet);
  const tous = async (vue: VueMails) => {
    const p = await page(vue);
    return objets([...p.aRepondre, ...p.lignes]);
  };
  const idDe = async (objet: string) => {
    const { rows } = await t.owner.pool.query<{ id: string }>(
      'select id from mail_conversations where objet = $1',
      [objet],
    );
    return rows[0]!.id;
  };
  const appeler = (
    method: 'GET' | 'POST' | 'PATCH',
    suite: string,
    payload?: object,
    slug = 'siege',
  ) => app.inject({ method, url: `/api/i/${slug}/mails${suite}`, ...(payload ? { payload } : {}) });

  beforeAll(async () => {
    t = await setupTestApp();
    siege = await createInstance(t.owner.db, { slug: 'siege', nom: 'Siège', type: 'propre' });
    autre = await createInstance(t.owner.db, { slug: 'autre', nom: 'Autre', type: 'mandat' });
    secretsDir = await mkdtemp(path.join(tmpdir(), 'simatis-lecture-mails-'));
    app = Fastify();
    registerGestesRoutes(app, { db: t.app.db });
    registerMessagesRoutes(app, {
      db: t.app.db,
      ouvrir: () => Promise.resolve(source),
      realWrites: true,
    });
  });
  beforeEach(async () => {
    await t.owner.pool.query('delete from mail_boites');
    await t.owner.pool.query('delete from opportunites');
    await t.owner.pool.query('delete from entreprises');
    source = new FausseBoite();
    await creerBoite(t.app.db, siege, MOI);
  });
  afterAll(async () => {
    await app.close();
    await t.drop();
    await rm(secretsDir, { recursive: true, force: true });
  });

  it('range chaque conversation dans ses vues', async () => {
    const auto = { automatique: true, lu: true };
    await ranger(
      [
        messageFictif('reçu', { objet: 'reçu', ...auto }),
        messageFictif('archivé', { objet: 'archivé', ...auto, emplacements: [], libelles: ['L1'] }),
        messageFictif('suivi', { objet: 'suivi', ...auto, emplacements: [], suivi: true }),
        messageFictif('envoyé', { objet: 'envoyé', de: moi, emplacements: ['envoyes'] }),
        messageFictif('brouillon', { objet: 'brouillon', de: moi, emplacements: ['brouillons'] }),
        messageFictif('spam', { objet: 'spam', emplacements: ['spam'], suivi: true }),
        messageFictif('jeté', { objet: 'jeté', emplacements: ['corbeille'], libelles: ['L1'] }),
      ],
      [libelle('L1', 'Projets')],
    );
    const { libelles } = await dans((tx) => colonne(tx, MAINTENANT));
    const vues: [VueMails, string[]][] = [
      ['boite', ['reçu']],
      ['suivis', ['suivi']],
      ['envoyes', ['envoyé']],
      ['brouillons', ['brouillon']],
      ['tous', ['archivé', 'brouillon', 'envoyé', 'reçu', 'suivi']],
      ['spam', ['spam']],
      ['corbeille', ['jeté']],
      [`l:${libelles[0]!.id}`, ['archivé']],
    ];
    for (const [vue, attendu] of vues)
      expect([vue, (await tous(vue)).toSorted()]).toEqual([vue, attendu]);
  });

  it('dit de quand date un brouillon, même sous un échange plus récent', async () => {
    const fil = { cleFil: 'fil-brouillon', objet: 'à finir' };
    const [avant, apres] = [new Date('2026-11-20T09:00:00Z'), new Date('2026-11-24T09:00:00Z')];
    await ranger([
      messageFictif('b1', { ...fil, de: moi, emplacements: ['brouillons'], recuLe: avant }),
      messageFictif('b2', { ...fil, recuLe: apres }),
      messageFictif('b3', { objet: 'sans brouillon' }),
    ]);
    const { lignes } = await dans((tx) =>
      pageMails(tx, { vue: 'tous', filtre: 'tous' }, MAINTENANT),
    );
    const le = (objet: string) => lignes.find((l) => l.objet === objet)?.brouillonLe;
    expect(le('à finir')).toBe(avant.toISOString());
    expect(le('sans brouillon')).toBeNull();
  });

  it('met devant ce qui attend une réponse, trente jours au plus', async () => {
    await ranger([
      messageFictif('récent', { objet: '29 jours', recuLe: ilYA(29) }),
      messageFictif('vieux', { objet: '31 jours', recuLe: ilYA(31) }),
      messageFictif('robot', { objet: 'robot', recuLe: ilYA(1), automatique: true }),
      messageFictif('archivé', { objet: 'archivé', recuLe: ilYA(1), emplacements: [] }),
    ]);
    const p = await page();
    expect(objets(p.aRepondre)).toEqual(['29 jours']);
    expect(objets(p.lignes)).toEqual(['robot', '31 jours']);
    // Un filtre, une recherche ou une autre vue rend une seule liste, complète.
    for (const autreVue of [
      await page('boite', { filtre: 'nonlus' }),
      await page('tous'),
      await page('boite', { q: 'texte' }),
    ]) {
      expect(autreVue.aRepondre).toEqual([]);
      expect(objets(autreVue.lignes)).toContain('29 jours');
    }
  });

  it('sort une conversation sans réponse à faire, jusqu’au message suivant', async () => {
    await ranger([messageFictif('a', { cleFil: 'f', objet: 'Devis', recuLe: ilYA(3) })]);
    const id = await idDe('Devis');
    const lue = () => dans((tx) => conversation(tx, id, MAINTENANT));
    expect((await lue())?.attendReponse).toBe(true);

    await dans((tx) => sansReponse(tx, id, ilYA(2)));
    expect((await page()).aRepondre).toEqual([]);
    expect(objets((await page()).lignes)).toEqual(['Devis']);
    expect((await lue())?.attendReponse).toBe(false);

    await dans((tx) => sansReponse(tx, id, null));
    expect(objets((await page()).aRepondre)).toEqual(['Devis']);

    await dans((tx) => sansReponse(tx, id, ilYA(2)));
    await ranger([messageFictif('b', { cleFil: 'f', objet: 'Devis', recuLe: ilYA(1) })]);
    expect(objets((await page()).aRepondre)).toEqual(['Devis']);
  });

  it('ne retire pas un mail arrivé pendant la lecture, et pas encore copié', async () => {
    await ranger([messageFictif('a', { cleFil: 'f', objet: 'Devis', recuLe: ilYA(2) })]);
    const id = await idDe('Devis');
    const [vue] = (await page()).aRepondre;
    // Le pilote décide maintenant, d'après ce qu'il voit ; une réponse était déjà en route.
    await dans((tx) => sansReponse(tx, id, new Date(vue!.dernierLe)));
    await ranger([messageFictif('b', { cleFil: 'f', objet: 'Devis', recuLe: ilYA(1) })]);
    expect(objets((await page()).aRepondre)).toEqual(['Devis']);
  });

  it('pagine sans trou ni doublon, même si un mail arrive entre deux pages', async () => {
    // Deux par minute : l'ordre se départage aussi à date égale.
    await ranger(
      Array.from({ length: 120 }, (_, n) =>
        messageFictif(`m${n}`, {
          objet: `m${n}`,
          automatique: true,
          recuLe: new Date(ilYA(5).getTime() + Math.floor(n / 2) * 60_000),
        }),
      ),
    );
    const premiere = await page();
    expect(premiere.lignes).toHaveLength(50);
    await ranger([messageFictif('neuf', { objet: 'neuf', automatique: true, recuLe: ilYA(0) })]);
    const deuxieme = await page('boite', { suite: premiere.suite! });
    const troisieme = await page('boite', { suite: deuxieme.suite! });
    expect(troisieme.suite).toBeNull();
    const vues = objets([...premiere.lignes, ...deuxieme.lignes, ...troisieme.lignes]);
    expect(vues).toHaveLength(120);
    expect(new Set(vues).size).toBe(120);
    expect(vues).not.toContain('neuf');
    // Une adresse abîmée repart du début au lieu d'échouer.
    expect((await page('boite', { suite: 'abîmée' })).lignes[0]?.objet).toBe('neuf');
  });

  it('laisse hors du reste, sur toutes les pages, ce qui attend une réponse', async () => {
    await ranger([
      ...Array.from({ length: 60 }, (_, n) =>
        messageFictif(`m${n}`, { objet: `m${n}`, automatique: true, recuLe: ilYA(1 + n / 100) }),
      ),
      messageFictif('attend', { objet: 'attend', recuLe: ilYA(20) }),
    ]);
    const premiere = await page();
    const deuxieme = await page('boite', { suite: premiere.suite! });
    expect(objets(premiere.aRepondre)).toEqual(['attend']);
    expect(deuxieme.aRepondre).toEqual([]);
    expect(objets(deuxieme.lignes)).not.toContain('attend');
  });

  it('filtre les non lus et les pièces jointes', async () => {
    const piece = { cle: '1', nom: 'a.pdf', type: 'application/pdf', taille: 9, cid: null };
    await ranger([
      messageFictif('lu', { objet: 'lu', lu: true }),
      messageFictif('non lu', { objet: 'non lu' }),
      messageFictif('pièce', { objet: 'pièce', lu: true, pieces: [piece] }),
    ]);
    expect(objets((await page('boite', { filtre: 'nonlus' })).lignes)).toEqual(['non lu']);
    expect(objets((await page('boite', { filtre: 'pj' })).lignes)).toEqual(['pièce']);
  });

  it('cherche partout sauf dans le spam et la corbeille, sans accents, par débuts de mots', async () => {
    const pour = { a: [{ nom: 'Paul', adresse: 'paul@acme.example' }], emplacements: [] };
    await ranger([
      messageFictif('1', { objet: 'Étude', recuLe: ilYA(9), ...pour }),
      messageFictif('2', { objet: 'Étude ailleurs', de: null, recuLe: ilYA(1) }),
      messageFictif('3', { objet: 'Étude jetée', ...pour, emplacements: ['corbeille'] }),
    ]);
    expect(objets((await page('boite', { q: 'etude acme' })).lignes)).toEqual(['Étude']);
    expect(objets((await page('boite', { q: 'ÉTU' })).lignes)).toEqual(['Étude ailleurs', 'Étude']);
    for (const q of ["a' & !", '***', "'; drop table x; --"])
      await expect(page('boite', { q })).resolves.toMatchObject({ aRepondre: [] });
  });

  it('donne à chaque ligne ce que la liste affiche', async () => {
    await ranger(
      [
        messageFictif('a', { cleFil: 'f', recuLe: ilYA(3), lu: true, libelles: ['L1', 'L2'] }),
        messageFictif('b', { cleFil: 'f', de: moi, recuLe: ilYA(2), emplacements: ['envoyes'] }),
      ],
      [libelle('L1', 'Projets'), libelle('L2', 'Clients/Acme')],
    );
    const [ligne] = (await page()).lignes;
    const { libelles } = await dans((tx) => colonne(tx, MAINTENANT));
    expect(ligne).toEqual({
      id: expect.any(String) as string,
      objet: 'Étude du site',
      extrait: 'Extrait b',
      interlocuteurs: [{ nom: 'Paul Fictif', adresse: 'paul@acme.example' }],
      moi: true,
      dernierDeMoi: true,
      dernierLe: ilYA(2).toISOString(),
      nbMessages: 2,
      nonLu: true,
      suivi: false,
      enBoite: true,
      spam: false,
      corbeille: false,
      attente: null,
      brouillonLe: null,
      aCreer: null,
      pieces: false,
      libelles: libelles.map((l) => l.id),
    });
  });

  it('compte dans la colonne les conversations, pas les messages', async () => {
    await ranger(
      [
        messageFictif('a', { cleFil: 'f', libelles: ['L1'] }),
        messageFictif('b', { cleFil: 'f', libelles: ['L1'] }),
        messageFictif('c', { emplacements: [], suivi: true, libelles: ['L1'], lu: true }),
        messageFictif('d', { emplacements: ['corbeille'], libelles: ['L1'], suivi: true }),
        messageFictif('e', { de: moi, emplacements: ['brouillons'], lu: true }),
      ],
      [libelle('L1', 'Projets'), libelle('L2', 'À lire')],
    );
    expect(await dans((tx) => colonne(tx, MAINTENANT))).toMatchObject({
      nonLus: 1,
      suivis: 1,
      brouillons: 1,
      libelles: [
        { nom: 'À lire', nonLus: 0, conversations: 0 },
        { nom: 'Projets', nonLus: 1, conversations: 2 },
      ],
    });
  });

  it('rend une conversation du plus ancien au plus récent', async () => {
    await ranger([
      messageFictif('b', {
        cleFil: 'f',
        recuLe: ilYA(1),
        html: '<p>Suite</p>',
        texte: null,
        pieces: [
          { cle: '1', nom: 'a.pdf', type: 'application/pdf', taille: 9, cid: null },
          { cle: '2', nom: 'logo.png', type: 'image/png', taille: 5, cid: 'logo@x' },
        ],
      }),
      messageFictif('a', { cleFil: 'f', de: moi, recuLe: ilYA(2), emplacements: ['envoyes'] }),
      messageFictif('c', { cleFil: 'f', recuLe: ilYA(0), emplacements: ['corbeille'] }),
    ]);
    const vue = (await dans(async (tx) =>
      conversation(tx, await idDe('Étude du site'), MAINTENANT),
    ))!;
    expect(vue.messages.map((m) => [m.extrait, m.deMoi])).toEqual([
      ['Extrait a', true],
      ['Extrait b', false],
    ]);
    // Un message jeté seul ne compte plus dans la conversation, ni dans son résumé.
    expect(vue.ligne).toMatchObject({ nbMessages: 2, extrait: 'Extrait b' });
    expect(vue.messages[1]).toMatchObject({
      de: { nom: 'Paul Fictif', adresse: 'paul@acme.example' },
      a: [{ nom: 'Moi', adresse: MOI }],
      recuLe: ilYA(1).toISOString(),
      texte: null,
      html: '<p>Suite</p>',
      brouillon: false,
      tronque: false,
      pieces: [
        { nom: 'a.pdf', type: 'application/pdf', taille: 9, integree: false },
        { nom: 'logo.png', integree: true },
      ],
    });
    expect(vue.lien).toBe('https://mail.google.com/mail/?authuser=moi%40exemple.example#all/f');
    // Infomaniak n'a pas d'adresse à ouvrir : tout se fait ici.
    await t.owner.pool.query("update mail_boites set fournisseur = 'infomaniak'");
    const chez = await dans(async (tx) =>
      conversation(tx, await idDe('Étude du site'), MAINTENANT),
    );
    expect(chez!.lien).toBeNull();
  });

  it('relie d’office un libellé au nom exact d’une seule entreprise, à son arrivée', async () => {
    const client = async (i: Instance, nom: string) => {
      const id = await fabrique(t).entreprise(i, nom);
      const affaire = ['Affaire fictive', 'qualification', id];
      await fabrique(t).insere(i, 'opportunites', 'titre, etape, entreprise_id', affaire);
      return id;
    };
    const acme = await client(siege, 'Société Acmé');
    await client(siege, 'Homonyme');
    await client(siege, 'homonyme');
    await client(autre, 'Ailleurs');
    const libelles = [
      libelle('L1', 'Clients/société acme'),
      libelle('L2', 'Homonyme'),
      libelle('L3', 'Ailleurs'),
      libelle('L4', 'Projets'),
    ];
    await ranger([], libelles);
    const liens = async () =>
      (await dans((tx) => colonne(tx, MAINTENANT))).libelles.map((l) => [
        l.nom,
        l.entreprise?.id ?? null,
      ]);
    expect(await liens()).toEqual([
      ['Ailleurs', null],
      ['Clients/société acme', acme],
      ['Homonyme', null],
      ['Projets', null],
    ]);
    // Délié à la main, ou entreprise créée plus tard : la copie ne revient pas dessus.
    const id = (await dans((tx) => colonne(tx, MAINTENANT))).libelles[1]!.id;
    await dans((tx) => modifierLibelle(tx, id, { entrepriseId: null }));
    await client(siege, 'Projets');
    await ranger([], libelles);
    expect((await liens()).map(([, e]) => e)).toEqual([null, null, null, null]);
  });

  describe('par les routes', () => {
    it('rend la colonne, une page et une conversation', async () => {
      await ranger([messageFictif('a', { objet: 'Devis', recuLe: new Date() })]);
      expect((await appeler('GET', '/colonne')).json<Colonne>().nonLus).toBe(1);
      const r = await appeler('GET', '?vue=boite&filtre=tous');
      expect(r.headers['cache-control']).toBe('no-store');
      const ligne = r.json<PageMails>().aRepondre[0]!;
      expect(ligne.objet).toBe('Devis');
      const vue = await appeler('GET', `/conversations/${ligne.id}`);
      expect(vue.json<ConversationVue>().messages).toHaveLength(1);
      const reponse = await appeler('POST', `/conversations/${ligne.id}/sans-reponse`, {
        vuJusqua: ligne.dernierLe,
      });
      expect(reponse.statusCode).toBe(204);
      expect((await appeler('GET', '?vue=boite')).json<PageMails>().aRepondre).toEqual([]);
    });

    it('refuse une demande mal formée', async () => {
      for (const suite of ['?vue=nimporte', '?vue=l:pas-un-id', '?filtre=autre'])
        expect([suite, (await appeler('GET', suite)).statusCode]).toEqual([suite, 400]);
      expect((await appeler('GET', '/conversations/pas-un-id')).statusCode).toBe(404);
    });

    it('ne montre rien d’une autre instance', async () => {
      const f = fabrique(t);
      const ailleurs = await f.entreprise(autre, 'Ailleurs');
      const piece = { cle: '1', nom: 'a.pdf', type: 'application/pdf', taille: 9, cid: null };
      await ranger(
        [messageFictif('a', { objet: 'Devis', libelles: ['L1'], pieces: [piece] })],
        [libelle('L1', 'Projets')],
      );
      const id = await idDe('Devis');
      const un = async (table: string) =>
        (await t.owner.pool.query<{ id: string }>(`select id from ${table}`)).rows[0]!.id;
      const [message, laPiece, leLibelle] = [
        await un('mail_messages'),
        await un('mail_pieces'),
        await un('mail_libelles'),
      ];
      const codes = [
        await appeler('GET', `/conversations/${id}`, undefined, 'autre'),
        await appeler('POST', `/conversations/${id}/sans-reponse`, { vuJusqua: null }, 'autre'),
        await appeler('GET', `/messages/${message}/images`, undefined, 'autre'),
        await appeler('GET', `/pieces/${laPiece}`, undefined, 'autre'),
        await appeler('PATCH', `/libelles/${leLibelle}`, { entrepriseId: null }, 'autre'),
        // Un libellé d'ici ne se relie pas à une entreprise d'ailleurs.
        await appeler('PATCH', `/libelles/${leLibelle}`, { entrepriseId: ailleurs }),
      ].map((r) => r.statusCode);
      expect(codes).toEqual([404, 404, 404, 404, 404, 404]);
      expect((await appeler('GET', '?vue=tous', undefined, 'autre')).json()).toEqual({
        revenues: [],
        aRepondre: [],
        lignes: [],
        suite: null,
      });
      expect((await appeler('GET', '/colonne', undefined, 'autre')).json()).toMatchObject({
        nonLus: 0,
        libelles: [],
      });
    });

    it('relie un libellé à une entreprise', async () => {
      const acme = await fabrique(t).entreprise(siege, 'Acme');
      await ranger([], [libelle('L1', 'Projets')]);
      const { id } = (await dans((tx) => colonne(tx, MAINTENANT))).libelles[0]!;
      expect((await appeler('PATCH', `/libelles/${id}`, { entrepriseId: acme })).statusCode).toBe(
        204,
      );
      expect((await dans((tx) => colonne(tx, MAINTENANT))).libelles[0]!.entreprise).toEqual({
        id: acme,
        nom: 'Acme',
      });
    });

    it('donne une pièce en téléchargement, quel que soit son type', async () => {
      await ranger([
        messageFictif('a', {
          pieces: [
            {
              cle: '1',
              nom: 'Étude "2027"\r\n/page.html',
              type: 'text/html',
              taille: 9,
              cid: null,
            },
          ],
        }),
      ]);
      source.contenus.set('a/1', Buffer.from('<script>alert(1)</script>'));
      const { rows } = await t.owner.pool.query<{ id: string }>('select id from mail_pieces');
      const r = await appeler('GET', `/pieces/${rows[0]!.id}`);
      expect(r.statusCode).toBe(200);
      expect(r.body).toBe('<script>alert(1)</script>');
      expect(r.headers['content-type']).toBe('application/octet-stream');
      expect(r.headers['x-content-type-options']).toBe('nosniff');
      expect(r.headers['content-disposition']).toBe(
        'attachment; filename="Etude 2027page.html"; filename*=UTF-8\'\'%C3%89tude%202027page.html',
      );
      source.contenus.clear();
      expect((await appeler('GET', `/pieces/${rows[0]!.id}`)).statusCode).toBe(404);
    });

    it('rend les seules images intégrées sans danger, en une lecture', async () => {
      const image = (cle: string, type: string, cid: string | null, taille = 3) => ({
        cle,
        nom: cle,
        type,
        taille,
        cid,
      });
      await ranger([
        messageFictif('a', {
          pieces: [
            image('1', 'image/png', 'logo@x'),
            image('2', 'image/svg+xml', 'svg@x'),
            image('3', 'image/png', null),
            image('4', 'image/jpeg', 'enorme@x', 6_000_000),
            image('5', 'image/gif', 'gif@x'),
            image('6', 'image/webp', 'disparue@x'),
          ],
        }),
      ]);
      for (const cle of ['1', '2', '3', '4', '5'])
        source.contenus.set(`a/${cle}`, Buffer.from('abc'));
      const { rows } = await t.owner.pool.query<{ id: string }>('select id from mail_messages');
      const r = await appeler('GET', `/messages/${rows[0]!.id}/images`);
      expect(r.json()).toEqual({
        'logo@x': 'data:image/png;base64,YWJj',
        'gif@x': 'data:image/gif;base64,YWJj',
      });
      expect(source.demandes).toEqual([['1', '5', '6']]);
    });
  });
});
