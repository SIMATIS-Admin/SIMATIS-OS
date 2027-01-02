import Fastify, { type FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { FausseBoite } from '../../test/fausse-boite.js';
import { messageFictif } from '../../test/message-fictif.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { createInstance } from '../instances/service.js';
import { rangerMessages, recalculer } from './copie.js';
import { registerGestesRoutes } from './gestes.routes.js';
import { boiteDe, creerBoite, passer } from './passage.js';
import { tournerReports } from './reporter.js';
import { registerMessagesRoutes, type EtatBoite } from './routes.js';
import { mailMessages } from './schema.js';
import { SourceIndisponible, type SourceMail } from './types.js';

const MOI = 'moi@exemple.example';
const MINUTE = 60_000;

describe('Gestes : routes et report', () => {
  let t: TestApp;
  let app: FastifyInstance;
  let siege: Instance;
  let autre: Instance;
  let source: FausseBoite & Pick<SourceMail, 'pousser'>;
  let reports: Date[];
  let alertes: string[];

  const dans = <T>(fn: Parameters<typeof withInstance<T>>[2]) =>
    withInstance(t.app.db, siege.id, fn);
  const boite = async (fournisseur: 'gmail' | 'infomaniak') => {
    await t.owner.pool.query('delete from mail_boites');
    await creerBoite(t.app.db, siege, MOI, fournisseur);
    await dans(async (tx) => {
      const b = (await boiteDe(tx))!;
      const lus = ['a', 'b'].map((c) => messageFictif(c, { objet: c, recuLe: new Date() }));
      await recalculer(tx, b, await rangerMessages(tx, b, lus, new Date()));
    });
  };
  const ids = async () =>
    (
      await t.owner.pool.query<{ id: string }>('select id from mail_conversations order by objet')
    ).rows.map((r) => r.id);
  const poster = (suite: string, payload: object, slug = 'siege') =>
    app.inject({ method: 'POST', url: `/api/i/${slug}/mails/${suite}`, payload });
  const enBoite = async () =>
    (
      await t.owner.pool.query<{ objet: string }>(
        'select objet from mail_conversations where en_boite order by objet',
      )
    ).rows.map((r) => r.objet);
  const tourner = (dansCombien = MINUTE, realWrites = true) =>
    tournerReports(
      t.app.db,
      { ouvrir: () => Promise.resolve(source), realWrites },
      (p) => void problemes.push(p),
      new Date(Date.now() + dansCombien),
    );
  let problemes: string[];
  const ecritures = (ouvertes: boolean) =>
    t.owner.pool.query('update instances set config = jsonb_build_object($1::text, $2::boolean)', [
      'ecrituresReelles',
      ouvertes,
    ]);

  beforeAll(async () => {
    t = await setupTestApp();
    siege = await createInstance(t.owner.db, { slug: 'siege', nom: 'Siège', type: 'propre' });
    autre = await createInstance(t.owner.db, { slug: 'autre', nom: 'Autre', type: 'mandat' });
    app = Fastify({
      logger: { level: 'warn', stream: { write: (ligne) => void alertes.push(ligne) } },
    });
    registerGestesRoutes(app, { db: t.app.db });
    registerMessagesRoutes(app, {
      db: t.app.db,
      ouvrir: () => Promise.resolve(source),
      realWrites: true,
    });
  });
  beforeEach(async () => {
    problemes = [];
    reports = [];
    alertes = [];
    source = new FausseBoite();
    source.fournisseur = 'infomaniak';
    source.pousser = (avant) => {
      reports.push(avant);
      return Promise.resolve([]);
    };
    await ecritures(true);
    await boite('infomaniak');
  });
  afterAll(async () => {
    await app.close();
    await t.drop();
  });

  it('classe un lot, puis l’annule une seule fois', async () => {
    const r = await poster('gestes', { ids: await ids(), geste: 'archiver' });
    expect(r.statusCode, r.body).toBe(200);
    const { lot, faits } = r.json<{ lot: string; faits: number }>();
    expect(faits).toBe(2);
    expect(await enBoite()).toEqual([]);
    expect((await poster('gestes/annuler', { lot })).statusCode).toBe(204);
    expect(await enBoite()).toEqual(['a', 'b']);
    expect((await poster('gestes/annuler', { lot })).statusCode).toBe(410);
  });

  it('propose des filtres dans cet espace seulement', async () => {
    const { id } = (await poster('libelles', { nom: 'Presse' })).json<{ id: string }>();
    await dans(async (tx) => {
      const b = (await boiteDe(tx))!;
      const { rows } = await t.owner.pool.query<{ cle: string }>(
        'select cle from mail_libelles where id = $1',
        [id],
      );
      const lus = [1, 2, 3, 4, 5].map((n) =>
        messageFictif(`p${n}`, {
          recuLe: new Date(),
          de: { nom: null, adresse: 'zoe@lettre.example' },
          libelles: [rows[0]!.cle],
        }),
      );
      await rangerMessages(tx, b, lus, new Date());
    });
    const lireProposes = async (slug: string) =>
      (await app.inject(`/api/i/${slug}/mails/filtres/proposes`)).json<object[]>();
    expect(await lireProposes('siege')).toEqual([
      {
        de: 'zoe@lettre.example',
        libelle: { id, nom: 'Presse' },
        horsBoite: false,
        mails: 5,
      },
    ]);
    expect(await lireProposes('autre')).toEqual([]);
  });

  it('ne laisse pas un autre espace classer ni annuler', async () => {
    const tous = await ids();
    expect((await poster('gestes', { ids: tous, geste: 'archiver' }, 'autre')).statusCode).toBe(
      404,
    );
    const { lot } = (await poster('gestes', { ids: tous, geste: 'archiver' })).json<{
      lot: string;
    }>();
    expect((await poster('gestes/annuler', { lot }, 'autre')).statusCode).toBe(410);
    expect(await enBoite()).toEqual([]);
  });

  it('refuse une demande mal formée ou une date passée', async () => {
    const [id] = await ids();
    const demandes = [
      { ids: [], geste: 'archiver' },
      { ids: [id], geste: 'effacer' },
      { ids: Array.from({ length: 201 }, () => id), geste: 'archiver' },
      { ids: [id], geste: 'attente' },
      { ids: [id], geste: 'attente', jusqua: new Date(Date.now() - MINUTE).toISOString() },
      { ids: [id], geste: 'libeller', ajouter: [], retirer: [] },
    ];
    for (const d of demandes)
      expect((await poster('gestes', d)).statusCode, JSON.stringify(d)).toBe(400);
  });

  it('sur Gmail, ne permet que la mise en attente', async () => {
    await boite('gmail');
    const tous = await ids();
    const refus = await poster('gestes', { ids: tous, geste: 'archiver' });
    expect(refus.statusCode).toBe(409);
    expect(refus.json()).toEqual({ error: 'Disponible quand votre boîte sera chez Infomaniak.' });
    const jusqua = new Date(Date.now() + MINUTE).toISOString();
    expect((await poster('gestes', { ids: tous, geste: 'attente', jusqua })).statusCode).toBe(200);
    const etat = async () =>
      (await app.inject({ url: '/api/i/siege/mails/etat' })).json<EtatBoite & { etat: 'copie' }>();
    expect((await etat()).classement).toEqual({
      possible: false,
      raison: 'Disponible quand votre boîte sera chez Infomaniak.',
      enAttente: 0,
    });
    await tourner();
    expect(reports).toEqual([]);
  });

  it('ne note au journal ni objet ni adresse', async () => {
    // L'heure de la base, en texte : celle d'ici n'est pas à la même milliseconde.
    const { rows: avant } = await t.owner.pool.query<{ at: string | null }>(
      'select max(at)::text as at from journal',
    );
    await poster('gestes', { ids: await ids(), geste: 'corbeille' });
    await poster('gestes', { ids: await ids(), geste: 'lu' });
    const { rows } = await t.owner.pool.query<{ action: string; details: object }>(
      "select action, details from journal where at > coalesce($1, '-infinity')::timestamptz",
      [avant[0]?.at],
    );
    expect(rows).toEqual([{ action: 'Mails mis à la corbeille : 2 conversations', details: {} }]);
  });

  it('laisse passer le temps d’annuler, puis reporte', async () => {
    await tourner();
    expect(reports).toEqual([]);
    await poster('gestes', { ids: await ids(), geste: 'archiver' });
    await tourner(5000);
    expect(reports).toEqual([]);
    await tourner(11_000);
    expect(reports).toHaveLength(1);
  });

  it('ne reporte rien tant que les écritures réelles sont coupées, et le dit', async () => {
    await poster('gestes', { ids: await ids(), geste: 'archiver' });
    await t.owner.pool.query(
      "update mail_messages set a_pousser_at = now() - interval '5 minutes'",
    );
    await tourner(MINUTE, false);
    await ecritures(false);
    await tourner();
    expect(reports).toEqual([]);
    const { classement } = (await app.inject({ url: '/api/i/siege/mails/etat' })).json<
      EtatBoite & { etat: 'copie' }
    >();
    expect(classement).toMatchObject({ possible: true, enAttente: 2 });
    expect(classement.raison).toMatch(/coupées/);
  });

  it('espace ses essais quand Infomaniak ne répond pas', async () => {
    await poster('gestes', { ids: await ids(), geste: 'archiver' });
    let essais = 0;
    source.pousser = () => {
      essais += 1;
      return Promise.reject(new SourceIndisponible('Infomaniak ne répond pas.', false));
    };
    for (const dansCombien of [20_000, 25_000, 30_000, 90_000, 95_000]) await tourner(dansCombien);
    expect(essais).toBe(2);
    // La panne se dit déjà à l'écran : le journal du serveur ne la répète pas.
    expect(problemes).toEqual([]);
  });

  it('espace ses essais pour un mail qu’Infomaniak refuse, sans retenir les autres', async () => {
    const [a, b] = (await ids()) as [string, string];
    await poster('gestes', { ids: [a], geste: 'archiver' });
    const { rows } = await t.owner.pool.query<{ id: string }>(
      'select id from mail_messages where conversation_id = $1',
      [a],
    );
    const refuse = rows[0]!.id;
    const essais: string[][] = [];
    source.pousser = (_avant, sauf = []) => {
      essais.push(sauf);
      return Promise.resolve(sauf.includes(refuse) ? [] : [refuse]);
    };
    for (const dansCombien of [20_000, 25_000, 60_000]) await tourner(dansCombien);
    expect(essais).toEqual([[]]);
    await poster('gestes', { ids: [b], geste: 'archiver' });
    await tourner(65_000);
    expect(essais).toEqual([[], [refuse]]);
    // Une minute après le premier refus, puis deux minutes après le second.
    await tourner(81_000);
    await tourner(150_000);
    expect(essais).toHaveLength(4);
    expect(essais.slice(2)).toEqual([[], [refuse]]);
    expect(problemes).toEqual([]);
  });

  it('reporte dans chaque boîte, sans mêler leurs refus', async () => {
    const [a, b] = (await ids()) as [string, string];
    await creerBoite(t.app.db, autre, 'moi@client.example', 'infomaniak');
    const { fil, refuse } = await withInstance(t.app.db, autre.id, async (tx) => {
      const boite = (await boiteDe(tx))!;
      await recalculer(
        tx,
        boite,
        await rangerMessages(tx, boite, [messageFictif('c')], new Date()),
      );
      const [m] = await tx
        .select({ id: mailMessages.id, conversation: mailMessages.conversationId })
        .from(mailMessages);
      return { fil: m!.conversation, refuse: m!.id };
    });
    const essais: string[] = [];
    source.pousser = () => Promise.resolve([]);
    const sienne = Object.assign(new FausseBoite(), {
      fournisseur: 'infomaniak' as const,
      pousser: (avant: Date, sauf: string[] = []) => {
        essais.push(sauf.length > 0 ? 'attend' : 'essaie');
        return Promise.resolve(sauf.includes(refuse) ? [] : [refuse]);
      },
    });
    const passage = (dansCombien: number) =>
      tournerReports(
        t.app.db,
        { ouvrir: (i) => Promise.resolve(i.id === siege.id ? source : sienne), realWrites: true },
        (p) => void problemes.push(p),
        new Date(Date.now() + dansCombien),
      );
    await poster('gestes', { ids: [fil], geste: 'archiver' }, 'autre');
    await passage(20_000);
    for (const [id, dansCombien] of [
      [a, 81_000],
      [b, 150_000],
    ] as const) {
      await poster('gestes', { ids: [id], geste: 'archiver' });
      await passage(dansCombien);
    }
    // Le second refus attend deux minutes, même si l'autre boîte a reporté entre-temps.
    expect(essais).toEqual(['essaie', 'essaie']);
    expect(problemes).toEqual([]);
  });

  it('ne reporte pas pendant un passage, et fait attendre le passage pendant un report', async () => {
    await poster('gestes', { ids: await ids(), geste: 'archiver' });
    const ordre: string[] = [];
    let finir!: () => void;
    source.avantLecture = () => Promise.resolve();
    const profil = source.profil.bind(source);
    source.profil = () => {
      ordre.push('passage');
      return profil();
    };
    source.pousser = async () => {
      ordre.push('report');
      await new Promise<void>((ok) => (finir = ok));
      ordre.push('report fini');
      return [];
    };
    const report = tourner();
    await expect.poll(() => ordre).toEqual(['report']);
    const passage = passer(t.app.db, siege, source, new Date(), { toutDeSuite: true });
    await new Promise((ok) => setTimeout(ok, 100));
    await tourner();
    expect(ordre).toEqual(['report']);
    finir();
    await Promise.all([report, passage]);
    expect(ordre).toEqual(['report', 'report fini', 'passage']);
  });

  describe('Libellés et filtres', () => {
    const appeler = (
      method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
      suite: string,
      payload?: object,
      slug = 'siege',
    ) =>
      app.inject({
        method,
        url: `/api/i/${slug}/mails/${suite}`,
        ...(payload ? { payload } : {}),
      });
    const creer = async (nom: string) => {
      const r = await appeler('POST', 'libelles', { nom, fond: '#3f7cac' });
      expect(r.statusCode, r.body).toBe(201);
      return r.json<{ id: string }>().id;
    };
    const libelles = async () =>
      (await appeler('GET', 'colonne')).json<{
        libelles: { nom: string; conversations: number }[];
      }>().libelles;

    it('crée, renomme, reporte et supprime un libellé', async () => {
      const id = await creer('Presse');
      expect((await appeler('POST', 'libelles', { nom: 'presse' })).json()).toEqual({
        error: 'Ce libellé existe déjà.',
      });
      expect((await appeler('PATCH', `libelles/${id}`, { nom: 'Journaux' })).statusCode).toBe(204);
      expect(await libelles()).toMatchObject([{ nom: 'Journaux', fond: '#3f7cac' }]);
      await tourner();
      expect(reports).toHaveLength(1);
      expect((await appeler('DELETE', `libelles/${id}`)).statusCode).toBe(204);
      expect((await appeler('DELETE', `libelles/${id}`)).statusCode).toBe(404);
      expect(await libelles()).toEqual([]);
    });

    it('règle les sections, même sur une boîte Gmail', async () => {
      const presse = await creer('Presse');
      await t.owner.pool.query("update mail_boites set fournisseur = 'gmail'");
      type Lue = {
        sections: { id: string; nom: string; pliee: boolean }[];
        libelles: { sectionId: string }[];
      };
      const lue = async () => (await appeler('GET', 'colonne')).json<Lue>();
      const cree = await appeler('POST', 'sections', { nom: 'Prestataires' });
      expect(cree.statusCode, cree.body).toBe(201);
      const { id } = cree.json<{ id: string }>();
      expect((await appeler('POST', 'sections', { nom: 'prestataires' })).json()).toEqual({
        error: 'Cette section existe déjà.',
      });
      const ids = (await lue()).sections.map((s) => s.id);
      const codes = [
        await appeler('PATCH', `libelles/${presse}`, { sectionId: id }),
        await appeler('PATCH', `sections/${id}`, { pliee: true }),
        await appeler('PUT', 'sections/ordre', { ids: [id, ...ids.filter((x) => x !== id)] }),
        await appeler('PATCH', `sections/${id}`, {}),
        await appeler('PUT', 'sections/ordre', { ids: [] }),
        await appeler('PATCH', `sections/${id}`, { nom: 'Pris' }, 'autre'),
        await appeler('DELETE', `sections/${id}`, undefined, 'autre'),
      ].map((r) => r.statusCode);
      expect(codes).toEqual([204, 204, 204, 400, 400, 404, 404]);
      const { sections, libelles: la } = await lue();
      expect(sections[0]).toMatchObject({ id, nom: 'Prestataires', pliee: true });
      expect(la).toMatchObject([{ sectionId: id }]);
      expect((await appeler('DELETE', `sections/${id}`)).statusCode).toBe(204);
      const autres = (await lue()).sections.find((s) => s.nom === 'Autres')!.id;
      expect((await lue()).libelles).toMatchObject([{ sectionId: autres }]);
      expect((await appeler('DELETE', `sections/${autres}`)).statusCode).toBe(404);
    });

    it('ne répond qu’une fois, sinon le journal se remplit de fausses alertes', async () => {
      const id = await creer('Presse');
      const [conversation] = await ids();
      const codes = [
        await appeler('PATCH', `libelles/${id}`, { nom: 'Journaux' }),
        await appeler('PATCH', `libelles/${id}`, {}),
        await appeler('DELETE', `libelles/${id}`),
        await appeler('DELETE', `libelles/${id}`),
        await appeler('POST', `conversations/${conversation}/sans-reponse`, { vuJusqua: null }),
        await appeler('PUT', `conversations/${conversation}/contact`, { contactId: null }),
      ].map((r) => r.statusCode);
      expect(codes).toEqual([204, 400, 204, 404, 204, 204]);
      expect(alertes).toEqual([]);
    });

    it('filtre, classe aussi les mails déjà reçus, et annule les deux ensemble', async () => {
      const libelleId = await creer('Presse');
      const critere = { de: ' Paul@Acme.example ', objet: '' };
      expect((await appeler('POST', 'filtres/essai', critere)).json()).toEqual({
        conversations: 2,
      });
      const r = await appeler('POST', 'filtres', {
        ...critere,
        libelleId,
        horsBoite: true,
        dejaRecus: true,
      });
      expect(r.statusCode, r.body).toBe(201);
      const { lot, faits } = r.json<{ lot: string; faits: number }>();
      expect(faits).toBe(2);
      expect(await enBoite()).toEqual([]);
      expect(await libelles()).toMatchObject([{ conversations: 2 }]);
      expect((await appeler('GET', 'filtres')).json()).toMatchObject([
        { de: 'paul@acme.example', objet: null, horsBoite: true, libelle: { nom: 'Presse' } },
      ]);
      expect((await poster('gestes/annuler', { lot })).statusCode).toBe(204);
      expect(await enBoite()).toEqual(['a', 'b']);
      expect((await appeler('GET', 'filtres')).json()).toEqual([]);
    });

    it('refuse un filtre sans critère, sans effet, ou trop large', async () => {
      const libelleId = await creer('Presse');
      for (const corps of [
        { de: '', objet: ' ', libelleId, horsBoite: true },
        { de: 'paul@acme.example', objet: null, libelleId: null, horsBoite: false },
        { de: 'paul', objet: null, libelleId, horsBoite: false },
        { de: '@', objet: null, libelleId, horsBoite: false },
        { de: null, objet: '!!', libelleId, horsBoite: false },
      ])
        expect([corps, (await appeler('POST', 'filtres', corps)).statusCode]).toEqual([corps, 400]);
      expect((await appeler('GET', 'filtres')).json()).toEqual([]);
    });

    it('ne montre ni ne change rien d’un autre espace', async () => {
      const id = await creer('Presse');
      const filtre = { de: 'paul@acme.example', objet: null, libelleId: id, horsBoite: true };
      const { id: f } = (await appeler('POST', 'filtres', filtre)).json<{ id: string }>();
      expect((await appeler('GET', 'filtres', undefined, 'autre')).json()).toEqual([]);
      const codes = [
        await appeler('PATCH', `libelles/${id}`, { nom: 'Pris' }, 'autre'),
        await appeler('DELETE', `libelles/${id}`, undefined, 'autre'),
        await appeler('DELETE', `filtres/${f}`, undefined, 'autre'),
        await appeler('POST', 'filtres', filtre, 'autre'),
      ].map((r) => r.statusCode);
      expect(codes).toEqual([404, 404, 404, 404]);
    });

    it('chez Gmail, ne laisse que relier à une entreprise', async () => {
      const id = await creer('Presse');
      await t.owner.pool.query("update mail_boites set fournisseur = 'gmail'");
      const codes = [
        await appeler('POST', 'libelles', { nom: 'Autre' }),
        await appeler('PATCH', `libelles/${id}`, { nom: 'Autre' }),
        await appeler('PATCH', `libelles/${id}`, { fond: '#000000' }),
        await appeler('DELETE', `libelles/${id}`),
        await appeler('POST', 'filtres', {
          de: 'paul@acme.example',
          objet: null,
          libelleId: id,
          horsBoite: false,
        }),
        await appeler('PATCH', `libelles/${id}`, { entrepriseId: null }),
      ].map((r) => r.statusCode);
      expect(codes).toEqual([409, 409, 409, 409, 409, 204]);
    });

    it('ne note au journal ni nom, ni adresse, ni objet', async () => {
      const { rows: avant } = await t.owner.pool.query<{ at: string | null }>(
        'select max(at)::text as at from journal',
      );
      const libelleId = await creer('Presse secrète');
      const de = 'paul@acme.example';
      await appeler('POST', 'filtres', { de, objet: 'Mot', libelleId, horsBoite: true });
      await appeler('DELETE', `libelles/${libelleId}`);
      const { rows } = await t.owner.pool.query<{ action: string }>(
        "select action from journal where at > coalesce($1, '-infinity')::timestamptz order by at",
        [avant[0]?.at],
      );
      expect(rows.map((r) => r.action)).toEqual([
        'Mails : un libellé créé',
        'Mails : un filtre créé',
        'Mails : un libellé supprimé',
      ]);
    });
  });
});
