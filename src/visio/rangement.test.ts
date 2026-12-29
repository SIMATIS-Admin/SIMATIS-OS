import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { fabrique } from '../../test/transfert.js';
import { buildApp } from '../app.js';
import { activites, rendezVous } from '../crm/schema.js';
import type { Tx } from '../db.js';
import { withInstance } from '../db/context.js';
import { sujets } from '../inbox/schema.js';
import type { Instance } from '../instances/schema.js';
import { createInstance } from '../instances/service.js';
import { createToken } from '../mcp/tokens.js';
import { ecrireChamps, lireFiches } from '../partenaires/crm-profil.js';
import { VOIT_DEFAUT } from '../partenaires/schema.js';
import { propositions } from '../propositions/schema.js';
import { enregistrementsVisio } from './schema.js';

const RELANCE = { titre: 'Relancer la fiction', echeance: '2031-03-18', certain: true };

describe('Le compte rendu d’une visio se range tout seul', () => {
  let t: TestApp;
  let app: ReturnType<typeof buildApp>;
  let a: Instance;
  let runner: string;
  let rang = 0;

  const tx = <T>(fn: (x: Tx) => Promise<T>) => withInstance(t.app.db, a.id, fn);
  const exec = (method: 'GET' | 'POST', url: string, payload?: object) =>
    app.inject({ method, url, headers: { authorization: `Bearer ${runner}` }, payload });
  const appel = (method: 'GET' | 'POST', suite: string, payload?: object) =>
    app.inject({ method, url: `/api/i/rang-a/${suite}`, ...(payload ? { payload } : {}) });

  // Une visio de l'agenda avec une personne connue, son enregistrement transcrit.
  const visio = async (
    rdv: Partial<typeof rendezVous.$inferInsert> = {},
    session: Partial<typeof enregistrementsVisio.$inferInsert> = {},
  ) => {
    const n = ++rang;
    const f = fabrique(t);
    const entreprise = await f.entreprise(a, `Entreprise ${n}`);
    const email = `camille${n}@exemple.test`;
    const contact = await f.insere(a, 'contacts', 'nom, source, email, entreprise_id', [
      `Camille ${n}`,
      'natif',
      email,
      entreprise,
    ]);
    const eventId = `os:rang-${n}`;
    const id = await tx(async (x) => {
      const [r] = await x
        .insert(rendezVous)
        .values({
          instanceId: a.id,
          eventId,
          titre: `Visio ${n}`,
          statut: 'rdv',
          debut: new Date('2027-01-06T10:00:00Z'),
          participants: [email],
          ...rdv,
        })
        .returning();
      return r!.id;
    });
    return { n, eventId, contact, entreprise, id, session: await enregistrer(id, session) };
  };
  const enregistrer = (
    rendezVousId: string,
    session: Partial<typeof enregistrementsVisio.$inferInsert> = {},
  ) =>
    tx(async (x) => {
      const [s] = await x
        .insert(enregistrementsVisio)
        .values({
          instanceId: a.id,
          rendezVousId,
          statut: 'transcrit',
          transcript: 'Moi : Texte fictif.',
          secondes: 900,
          debutAt: new Date('2027-01-06T10:02:00Z'),
          ...session,
        })
        .returning();
      return s!.id;
    });
  const rendre = async (id: string, resume: string, suite?: object) =>
    expect(
      (
        await exec('POST', `/api/runner/resumes/${id}`, {
          instance: 'rang-a',
          resume,
          ...(suite ? { suite } : {}),
        })
      ).statusCode,
    ).toBe(200);
  const rdvDe = (eventId: string) =>
    tx(async (x) => (await x.select().from(rendezVous).where(eq(rendezVous.eventId, eventId)))[0]!);
  const historique = (eventId: string) =>
    tx((x) => x.select().from(activites).where(eq(activites.sourceId, eventId)));
  const entrees = (session: string, eventId: string) =>
    tx(async (x) =>
      (await x.select().from(sujets).where(eq(sujets.type, 'compte_rendu'))).filter(
        (s) => s.sourceId === session || s.sourceId === `agenda:${eventId}`,
      ),
    );
  const notes = (titre: string) =>
    tx(async (x) =>
      (
        await x.select().from(propositions).where(eq(propositions.type, 'note.second_cerveau'))
      ).filter((p) => (p.contenu as { titre: string }).titre.endsWith(titre)),
    );
  const fiche = async (eventId: string) =>
    (await appel('GET', `rendez-vous/${encodeURIComponent(eventId)}`)).json<{
      compteRendu: { texte: string; nonRelu: boolean; version: string } | null;
    }>();
  const ecrire = (eventId: string, texte: string, vu?: string | null) =>
    appel('POST', `rendez-vous/${encodeURIComponent(eventId)}/compte-rendu`, {
      titre: 'Visio',
      texte,
      proposerTache: false,
      ...(vu === undefined ? {} : { vu }),
    });

  beforeAll(async () => {
    t = await setupTestApp();
    a = await createInstance(t.owner.db, { slug: 'rang-a', nom: 'A', type: 'propre' });
    runner = (await createToken(t.owner.db, { nom: 'runner', portee: 'runner' })).token;
    app = buildApp({ pool: t.app.pool, db: t.app.db, version: 'test' });
  });
  afterAll(async () => {
    await app.close();
    await t.drop();
  });

  it('va sur le rendez-vous et ses fiches, en une seule activité, sans rien demander', async () => {
    const v = await visio();
    await rendre(v.session, 'Compte rendu fictif.');
    await rendre(v.session, 'Compte rendu fictif.');
    expect(await rdvDe(v.eventId)).toMatchObject({
      compteRendu: 'Compte rendu fictif.',
      compteRenduOrigine: 'claude',
      compteRenduReluAt: null,
    });
    expect(await historique(v.eventId)).toMatchObject([
      {
        type: 'compte_rendu',
        resume: 'Compte rendu fictif.',
        contactId: v.contact,
        entrepriseId: v.entreprise,
      },
    ]);
    expect(await entrees(v.session, v.eventId)).toEqual([]);
    // Le second cerveau attend toujours son accord.
    expect(await notes(`Visio ${v.n}`)).toMatchObject([
      { statut: 'proposee', contenu: { contactId: v.contact } },
    ]);
    expect((await fiche(v.eventId)).compteRendu).toMatchObject({ nonRelu: true });
  });

  it('se marque comme relu, ou l’est dès qu’il est corrigé', async () => {
    const [lu, corrige] = [await visio(), await visio()];
    for (const v of [lu, corrige]) await rendre(v.session, 'Compte rendu fictif.');
    const r = await appel('POST', `rendez-vous/${lu.eventId}/compte-rendu/relu`);
    expect(r.statusCode).toBe(200);
    expect((await fiche(lu.eventId)).compteRendu).toMatchObject({
      texte: 'Compte rendu fictif.',
      nonRelu: false,
    });
    await ecrire(corrige.eventId, 'Compte rendu corrigé.');
    expect((await fiche(corrige.eventId)).compteRendu).toMatchObject({
      texte: 'Compte rendu corrigé.',
      nonRelu: false,
    });
    // La note qui attend suit la correction, sans se dédoubler.
    expect(await notes(`Visio ${corrige.n}`)).toMatchObject([
      { contenu: { texte: 'Compte rendu corrigé.' } },
    ]);
    expect((await appel('POST', 'rendez-vous/inconnu/compte-rendu/relu')).statusCode).toBe(404);
  });

  it('dit dans l’historique des fiches qu’il n’est pas relu', async () => {
    const v = await visio();
    await rendre(v.session, 'Compte rendu fictif.');
    const ligne = async () =>
      (await appel('GET', `fiches/contact/${v.contact}`))
        .json<{ historique: { type: string; aRelire?: string }[] }>()
        .historique.find((h) => h.type === 'compte_rendu');
    expect((await ligne())?.aRelire).toBe(v.eventId);
    await appel('POST', `rendez-vous/${v.eventId}/compte-rendu/relu`);
    expect(await ligne()).toBeDefined();
    expect((await ligne())?.aRelire).toBeUndefined();
  });

  it('ne remplace jamais un texte de Marc, ancien ou récent', async () => {
    const ancien = await visio({ compteRendu: 'Écrit par Marc avant.' });
    await rendre(ancien.session, 'Texte de Claude.');
    expect((await rdvDe(ancien.eventId)).compteRendu).toBe('Écrit par Marc avant.');
    const recent = await visio();
    await ecrire(recent.eventId, 'Écrit par Marc.');
    await rendre(recent.session, 'Texte de Claude.', { relance: RELANCE });
    expect((await rdvDe(recent.eventId)).compteRendu).toBe('Écrit par Marc.');
    expect(await historique(recent.eventId)).toMatchObject([{ resume: 'Écrit par Marc.' }]);
    // La suite reste à valider, sur son texte à lui.
    expect(await entrees(recent.session, recent.eventId)).toMatchObject([
      { compteRenduPrepare: { texte: 'Écrit par Marc.', dossier: { range: true } } },
    ]);
  });

  it('laisse la main à Marc quand il a commencé à écrire dans l’Inbox', async () => {
    const v = await visio({ notes: 'Mes notes.' });
    await tx((x) =>
      x.insert(sujets).values({
        instanceId: a.id,
        type: 'compte_rendu',
        titre: 'Compte rendu',
        origine: 'os',
        source: 'routine',
        sourceId: `agenda:${v.eventId}`,
        brouillon: 'Mes notes, mises au propre.',
      }),
    );
    await rendre(v.session, 'Texte de Claude.');
    expect((await rdvDe(v.eventId)).compteRendu).toBeNull();
    expect(await entrees(v.session, v.eventId)).toMatchObject([
      { statut: 'a_traiter', brouillon: 'Mes notes, mises au propre.' },
    ]);
  });

  it('retire de l’Inbox la demande de compte rendu devenue inutile', async () => {
    const v = await visio({ notes: 'Mes notes.' });
    await tx((x) =>
      x.insert(sujets).values({
        instanceId: a.id,
        type: 'compte_rendu',
        titre: 'Compte rendu',
        origine: 'os',
        source: 'routine',
        sourceId: `agenda:${v.eventId}`,
        brouillon: 'Mes notes.',
      }),
    );
    await rendre(v.session, 'Texte de Claude.');
    expect((await rdvDe(v.eventId)).compteRendu).toBe('Texte de Claude.');
    expect(await entrees(v.session, v.eventId)).toMatchObject([
      { statut: 'traite', issue: 'compte_rendu' },
    ]);
  });

  it('un second enregistrement s’ajoute dessous, et la mention revient', async () => {
    const v = await visio();
    await rendre(v.session, 'Première partie.');
    await appel('POST', `rendez-vous/${v.eventId}/compte-rendu/relu`);
    const suite = await enregistrer(v.id, { debutAt: new Date('2027-01-06T10:40:00Z') });
    await rendre(suite, 'Seconde partie.');
    await rendre(suite, 'Seconde partie.');
    const r = await rdvDe(v.eventId);
    expect(r.compteRendu).toBe(
      'Première partie.\n\n— Enregistrement du 06/01/2027 à 11h40 —\nSeconde partie.',
    );
    expect(r.compteRenduReluAt).toBeNull();
    expect(await historique(v.eventId)).toHaveLength(1);
    expect(await notes(`Visio ${v.n}`)).toMatchObject([{ contenu: { texte: r.compteRendu } }]);
  });

  it('s’ajoute aussi sous un compte rendu de Claude que Marc a corrigé, sans y toucher', async () => {
    const v = await visio();
    await rendre(v.session, 'Première partie.');
    await ecrire(v.eventId, 'Première partie, corrigée.');
    // Le même enregistrement, redemandé : la correction de Marc reste.
    await tx((x) =>
      x
        .update(enregistrementsVisio)
        .set({ resume: null })
        .where(eq(enregistrementsVisio.id, v.session)),
    );
    await rendre(v.session, 'Première partie, autrement.');
    expect((await rdvDe(v.eventId)).compteRendu).toBe('Première partie, corrigée.');
    const suite = await enregistrer(v.id, { debutAt: new Date('2027-01-06T10:40:00Z') });
    await rendre(suite, 'Seconde partie.');
    expect(await rdvDe(v.eventId)).toMatchObject({
      compteRendu:
        'Première partie, corrigée.\n\n— Enregistrement du 06/01/2027 à 11h40 —\nSeconde partie.',
      compteRenduOrigine: 'claude',
    });
  });

  it('un texte redemandé à Claude prend la place du premier, même avec un « $& »', async () => {
    const v = await visio();
    await rendre(v.session, 'Premier jet.');
    await tx((x) =>
      x
        .update(enregistrementsVisio)
        .set({ resume: null })
        .where(eq(enregistrementsVisio.id, v.session)),
    );
    await rendre(v.session, 'Second jet à 100 $& plus.');
    expect((await rdvDe(v.eventId)).compteRendu).toBe('Second jet à 100 $& plus.');
  });

  it('les suites restent à valider, sans réécrire le compte rendu', async () => {
    const v = await visio();
    await rendre(v.session, 'Texte de Claude.', { relance: RELANCE });
    const [entree] = await entrees(v.session, v.eventId);
    expect(entree).toMatchObject({
      statut: 'a_traiter',
      titre: `Suite de la visio : Visio ${v.n}`,
      compteRenduPrepare: { dossier: { range: true, suite: [{ genre: 'relance' }] } },
    });
    // La note est l'une des cases de l'entrée : elle ne se demande pas deux fois.
    expect(await notes(`Visio ${v.n}`)).toEqual([]);
    const r = await appel('POST', `sujets/${entree!.id}/compte-rendu`, {
      eventId: v.eventId,
      contactId: v.contact,
      cerveau: true,
      suite: { relance: { titre: RELANCE.titre, echeance: RELANCE.echeance } },
    });
    expect(r.statusCode).toBe(200);
    expect(await rdvDe(v.eventId)).toMatchObject({
      compteRendu: 'Texte de Claude.',
      compteRenduOrigine: 'claude',
      compteRenduReluAt: null,
    });
    expect(await notes(`Visio ${v.n}`)).toHaveLength(1);
  });

  it('deux enregistrements dont un seul a des suites : la note ne se demande qu’une fois', async () => {
    const plus = { debutAt: new Date('2027-01-06T10:40:00Z') };
    const avant = await visio();
    await rendre(avant.session, 'Première partie.', { relance: RELANCE });
    await rendre(await enregistrer(avant.id, plus), 'Seconde partie.');
    expect(await notes(`Visio ${avant.n}`)).toEqual([]);

    const apres = await visio();
    await rendre(apres.session, 'Première partie.');
    expect(await notes(`Visio ${apres.n}`)).toMatchObject([{ statut: 'proposee' }]);
    const seconde = await enregistrer(apres.id, plus);
    await rendre(seconde, 'Seconde partie.', { relance: RELANCE });
    expect(await notes(`Visio ${apres.n}`)).toMatchObject([{ statut: 'ecartee' }]);
    const [entree] = await entrees(seconde, apres.eventId);
    await appel('POST', `sujets/${entree!.id}/compte-rendu`, {
      eventId: apres.eventId,
      contactId: apres.contact,
      cerveau: true,
    });
    const demandees = (await notes(`Visio ${apres.n}`)).filter((n) => n.statut !== 'ecartee');
    expect(demandees).toHaveLength(1);
  });

  it('une suite déjà dans l’agenda ne demande rien', async () => {
    const debut = '2031-03-04T14:00:00.000Z';
    await tx((x) =>
      x.insert(rendezVous).values({
        instanceId: a.id,
        eventId: 'ev-deja-la',
        titre: 'Diagnostic fictif',
        statut: 'rdv',
        debut: new Date(debut),
      }),
    );
    const v = await visio();
    await rendre(v.session, 'Texte.', { rdv: { titre: 'Diagnostic', debut, certain: true } });
    expect(await entrees(v.session, v.eventId)).toEqual([]);
  });

  it('rien ne part chez un client relié avant la relecture', async () => {
    const v = await visio();
    await rendre(v.session, 'Texte de Claude.');
    const parti = () =>
      tx(async (x) => ({
        rdv: (await lireFiches(x, 'rendez_vous', VOIT_DEFAUT)).find((f) => f.id === v.id)!.champs,
        activites: (await lireFiches(x, 'activite', VOIT_DEFAUT)).filter(
          (f) => f.champs.resume === 'Texte de Claude.',
        ).length,
      }));
    const avant = await parti();
    expect(avant.rdv).toHaveProperty('titre');
    expect(avant.rdv).not.toHaveProperty('compte_rendu');
    expect(avant.activites).toBe(0);
    await appel('POST', `rendez-vous/${v.eventId}/compte-rendu/relu`);
    expect(await parti()).toMatchObject({
      rdv: { compte_rendu: 'Texte de Claude.' },
      activites: 1,
    });
  });

  it('donne à Claude les notes prises pendant la visio, et pas les enregistrements trop courts', async () => {
    const v = await visio({ notes: 'Budget validé.' });
    const court = await visio({}, { secondes: 40 });
    const attente = (await exec('GET', '/api/runner/resumes')).json<
      { id: string; notes: string | null }[]
    >();
    expect(attente.find((x) => x.id === v.session)?.notes).toBe('Budget validé.');
    expect(attente.some((x) => x.id === court.session)).toBe(false);
  });

  it.each([
    ['vide', { transcript: null, secondes: 900, texte: '' }],
    ['de moins d’une minute', { transcript: null, secondes: 40, texte: 'Allô ?' }],
  ])('un enregistrement %s rend la main à Marc', async (_, { texte, ...session }) => {
    const v = await visio({}, { ...session, statut: 'en_cours' });
    if (texte)
      await app.inject({
        method: 'PUT',
        url: `/api/i/rang-a/visio/sessions/${v.session}/morceaux/moi/0`,
        payload: { texte, debutMs: 0 },
      });
    await appel('POST', `visio/sessions/${v.session}/fin`);
    expect(await entrees(v.session, v.eventId)).toMatchObject([
      { statut: 'a_traiter', sourceId: `agenda:${v.eventId}`, contactId: v.contact },
    ]);
    expect((await rdvDe(v.eventId)).compteRendu).toBeNull();
  });

  it('un essai raté avant le bon enregistrement ne demande rien', async () => {
    const v = await visio();
    const rate = await enregistrer(v.id, { statut: 'en_cours', transcript: null, secondes: 5 });
    await appel('POST', `visio/sessions/${rate}/fin`);
    expect(await entrees(rate, v.eventId)).toEqual([]);
  });

  it('un compte rendu long se corrige', async () => {
    const v = await visio();
    const long = 'Une phrase fictive. '.repeat(700).trim();
    await rendre(v.session, long);
    expect((await ecrire(v.eventId, `${long} Corrigé.`)).statusCode).toBe(200);
    const [ligne] = await tx((x) =>
      x
        .select()
        .from(activites)
        .where(and(eq(activites.source, 'rdv'), eq(activites.sourceId, v.eventId))),
    );
    expect(ligne?.resume?.endsWith('Corrigé.')).toBe(true);
  });

  // L'OS injoignable pendant la visio : Autis envoie tout à la fin, en quelques secondes.
  it.each([
    ['sans aucun signe', null],
    ['après un seul signe', 28],
  ])('une longue visio envoyée d’un coup se résume (%s)', async (_, secondes) => {
    const v = await visio(
      {},
      { statut: 'en_cours', transcript: null, secondes, debutAt: new Date() },
    );
    for (const [rang, debutMs] of [0, 2_670_000].entries())
      await app.inject({
        method: 'PUT',
        url: `/api/i/rang-a/visio/sessions/${v.session}/morceaux/moi/${rang}`,
        payload: { texte: 'Phrase fictive.', debutMs },
      });
    await appel('POST', `visio/sessions/${v.session}/fin`);
    expect(await entrees(v.session, v.eventId)).toEqual([]);
    const attente = (await exec('GET', '/api/runner/resumes')).json<{ id: string }[]>();
    expect(attente.some((x) => x.id === v.session)).toBe(true);
    await tx((x) => x.delete(enregistrementsVisio).where(eq(enregistrementsVisio.id, v.session)));
  });

  it('la fiche montre les notes de Marc, et dit qu’un compte rendu arrive', async () => {
    const v = await visio({ notes: 'Mes notes fictives.' });
    const lue = async () =>
      (await appel('GET', `rendez-vous/${encodeURIComponent(v.eventId)}`)).json<{
        notes: string | null;
        enRedaction: boolean;
      }>();
    expect(await lue()).toMatchObject({ notes: 'Mes notes fictives.', enRedaction: true });
    await rendre(v.session, 'Compte rendu fictif.');
    expect(await lue()).toMatchObject({ enRedaction: false });
    // Trop court, vide, ou abandonné depuis longtemps : rien n'arrivera.
    for (const session of [
      { secondes: 20 },
      { transcript: '' },
      { statut: 'erreur' as const },
      { finAt: new Date(Date.now() - 5 * 3_600_000) },
    ]) {
      const autre = await visio({}, session);
      expect(
        (await appel('GET', `rendez-vous/${encodeURIComponent(autre.eventId)}`)).json(),
      ).toMatchObject({ notes: null, enRedaction: false });
    }
    const arrete = await visio({}, { statut: 'en_cours', commande: 'arreter', transcript: null });
    expect(
      (await appel('GET', `rendez-vous/${encodeURIComponent(arrete.eventId)}`)).json(),
    ).toMatchObject({ enRedaction: true });
  });

  it('l’Inbox sait de qui est le compte rendu, et complète celui que Marc corrige', async () => {
    const v = await visio();
    await rendre(v.session, 'Première partie.', { relance: RELANCE });
    const [entree] = await entrees(v.session, v.eventId);
    expect(entree?.compteRenduPrepare).toMatchObject({ deMarc: false });
    await tx((x) =>
      x.update(sujets).set({ brouillon: 'Première, corrigée.' }).where(eq(sujets.id, entree!.id)),
    );
    await rendre(await enregistrer(v.id), 'Seconde partie.');
    const [apres] = await entrees(v.session, v.eventId);
    expect(apres?.brouillon).toMatch(
      /^Première, corrigée\.\n\n— Enregistrement .*—\nSeconde partie\.$/,
    );
    await ecrire(v.eventId, 'Écrit par Marc.');
    expect((await entrees(v.session, v.eventId))[0]?.compteRenduPrepare).toMatchObject({
      texte: 'Écrit par Marc.',
      deMarc: true,
    });
    const sien = await visio({ compteRendu: 'Écrit par Marc avant.' });
    await rendre(sien.session, 'Texte de Claude.', { relance: RELANCE });
    expect((await entrees(sien.session, sien.eventId))[0]?.compteRenduPrepare).toMatchObject({
      deMarc: true,
    });
  });

  describe('Deux enregistrements du même rendez-vous', () => {
    const SUITE = '\n\n— Enregistrement du 06/01/2027 à 11h40 —\nSeconde partie.';
    const deux = async (suite?: object) => {
      const v = await visio();
      await rendre(v.session, 'Première partie.', { relance: RELANCE });
      const [premiere] = await entrees(v.session, v.eventId);
      const seconde = await enregistrer(v.id, { debutAt: new Date('2027-01-06T10:40:00Z') });
      await rendre(seconde, 'Seconde partie.', suite);
      return { ...v, seconde, premiere: premiere! };
    };
    const valider = (id: string, payload: object) =>
      appel('POST', `sujets/${id}/compte-rendu`, payload);

    it('l’entrée du premier montre le compte rendu entier', async () => {
      const v = await deux();
      expect(await entrees(v.session, v.eventId)).toMatchObject([
        {
          statut: 'a_traiter',
          compteRenduPrepare: {
            texte: `Première partie.${SUITE}`,
            dossier: { suite: [{ genre: 'relance' }] },
          },
        },
      ]);
    });

    it('une entrée ouverte avant l’arrivée du second ne se valide pas sans relire', async () => {
      const v = await deux();
      const { prepareeLe: vu } = v.premiere.compteRenduPrepare!;
      const refus = await valider(v.premiere.id, { contactId: v.contact, cerveau: true, vu });
      expect(refus.statusCode).toBe(409);
      expect(refus.json<{ error: string }>().error).toContain('Relisez');
      const retouche = { contactId: v.contact, texte: 'Première, retouchée.', vu };
      expect((await valider(v.premiere.id, retouche)).statusCode).toBe(409);
      expect((await rdvDe(v.eventId)).compteRendu).toBe(`Première partie.${SUITE}`);
      const [relue] = await entrees(v.session, v.eventId);
      const corps = {
        contactId: v.contact,
        cerveau: false,
        vu: relue!.compteRenduPrepare!.prepareeLe,
      };
      expect((await valider(v.premiere.id, corps)).statusCode).toBe(200);
    });

    it('les suites du second se valident aussi, dans leur entrée', async () => {
      const rdv = { titre: 'Point fictif', debut: '2031-04-02T09:00:00Z', certain: true };
      const v = await deux({ rdv });
      expect(await entrees(v.session, v.eventId)).toHaveLength(1);
      expect(await entrees(v.seconde, 'aucun')).toMatchObject([
        {
          statut: 'a_traiter',
          compteRenduPrepare: {
            texte: `Première partie.${SUITE}`,
            dossier: { suite: [{ genre: 'rdv', titre: 'Point fictif' }] },
          },
        },
      ]);
    });

    it('la fiche ouverte avant l’arrivée du second ne l’efface pas et ne le dit pas lu', async () => {
      const v = await visio();
      await rendre(v.session, 'Première partie.');
      const { version: vu } = (await fiche(v.eventId)).compteRendu!;
      const seconde = await enregistrer(v.id, { debutAt: new Date('2027-01-06T10:40:00Z') });
      await rendre(seconde, 'Seconde partie.');
      const relu = (corps: object) =>
        appel('POST', `rendez-vous/${v.eventId}/compte-rendu/relu`, corps);
      expect((await relu({ vu })).statusCode).toBe(409);
      expect((await ecrire(v.eventId, 'Première, retouchée.', vu)).statusCode).toBe(409);
      expect(await rdvDe(v.eventId)).toMatchObject({
        compteRendu: `Première partie.${SUITE}`,
        compteRenduReluAt: null,
      });
      const { version } = (await fiche(v.eventId)).compteRendu!;
      expect((await relu({ vu: version })).statusCode).toBe(200);
      expect((await ecrire(v.eventId, 'Tout, relu.', version)).statusCode).toBe(200);
    });

    it('un texte écrit sur une page vide n’efface pas celui que Claude vient de ranger', async () => {
      const v = await visio();
      await rendre(v.session, 'Texte de Claude.');
      expect((await ecrire(v.eventId, 'Écrit à l’aveugle.', null)).statusCode).toBe(409);
      expect((await rdvDe(v.eventId)).compteRendu).toBe('Texte de Claude.');
    });

    it('le premier, corrigé puis redemandé à Claude, ne s’ajoute pas une fois de plus', async () => {
      const v = await deux();
      await ecrire(v.eventId, 'Première, corrigée.');
      const troisieme = await enregistrer(v.id, { debutAt: new Date('2027-01-06T10:50:00Z') });
      await rendre(troisieme, 'Troisième partie.');
      const avant = (await rdvDe(v.eventId)).compteRendu;
      await rendre(v.session, 'Première partie, autrement.');
      expect((await rdvDe(v.eventId)).compteRendu).toBe(avant);
    });
  });

  describe('Rattaché à un autre rendez-vous', () => {
    const rattacher = (session: string, rdvId: string) =>
      app.inject({
        method: 'PATCH',
        url: `/api/i/rang-a/visio/sessions/${session}`,
        payload: { rdvId },
      });

    it('le compte rendu suit l’enregistrement', async () => {
      const [v, w] = [await visio(), await visio()];
      await tx((x) => x.delete(enregistrementsVisio).where(eq(enregistrementsVisio.id, w.session)));
      await rendre(v.session, 'Texte de Claude.');
      expect((await rattacher(v.session, w.eventId)).statusCode).toBe(200);
      expect(await rdvDe(v.eventId)).toMatchObject({ compteRendu: null, compteRenduOrigine: null });
      expect(await historique(v.eventId)).toEqual([]);
      expect(await rdvDe(w.eventId)).toMatchObject({
        compteRendu: 'Texte de Claude.',
        compteRenduOrigine: 'claude',
      });
      expect(await historique(w.eventId)).toMatchObject([{ contactId: w.contact }]);
      // La note qui attendait parlait du mauvais client.
      expect(await notes(`Visio ${v.n}`)).toMatchObject([{ statut: 'ecartee' }]);
      expect(await notes(`Visio ${w.n}`)).toMatchObject([{ contenu: { contactId: w.contact } }]);
    });

    it('emporte la suite à valider', async () => {
      const [v, w] = [await visio(), await visio()];
      await tx((x) => x.delete(enregistrementsVisio).where(eq(enregistrementsVisio.id, w.session)));
      await rendre(v.session, 'Texte de Claude.', { relance: RELANCE });
      await rattacher(v.session, w.eventId);
      expect((await rdvDe(w.eventId)).compteRendu).toBe('Texte de Claude.');
      const [entree, ...autres] = (
        await tx((x) => x.select().from(sujets).where(eq(sujets.statut, 'a_traiter')))
      ).filter((s) => s.compteRenduPrepare?.dossier?.sessionVisioId === v.session);
      expect(autres).toEqual([]);
      expect(entree?.compteRenduPrepare?.dossier).toMatchObject({
        sourceRdvEventId: w.eventId,
        suite: [{ genre: 'relance' }],
      });
    });

    it('laisse ce que Marc a corrigé, et la partie d’un autre enregistrement', async () => {
      const [v, w, z] = [await visio(), await visio(), await visio()];
      await rendre(v.session, 'Texte de Claude.');
      await ecrire(v.eventId, 'Corrigé par Marc.');
      await rattacher(v.session, z.eventId);
      expect((await rdvDe(v.eventId)).compteRendu).toBe('Corrigé par Marc.');
      await rendre(w.session, 'Première partie.');
      const seconde = await enregistrer(w.id, { debutAt: new Date('2027-01-06T10:40:00Z') });
      await rendre(seconde, 'Seconde partie.');
      await rattacher(seconde, v.eventId);
      expect((await rdvDe(w.eventId)).compteRendu).toBe('Première partie.');
      expect((await historique(w.eventId))[0]!.resume).toBe('Première partie.');
      // Le compte rendu de Marc n'est pas touché non plus à l'arrivée.
      expect((await rdvDe(v.eventId)).compteRendu).toBe('Corrigé par Marc.');
    });
  });

  it('le texte du client remplace aussi celui de Claude dans l’historique', async () => {
    const v = await visio();
    await rendre(v.session, 'Texte de Claude.');
    await tx((x) => ecrireChamps(x, 'rendez_vous', v.id, { compte_rendu: 'Écrit par le client.' }));
    expect(await historique(v.eventId)).toMatchObject([{ resume: 'Écrit par le client.' }]);
    const partis = await tx((x) => lireFiches(x, 'activite', VOIT_DEFAUT));
    const [ligne] = await historique(v.eventId);
    expect(partis.find((f) => f.id === ligne!.id)?.champs.resume).toBe('Écrit par le client.');
    await tx((x) => ecrireChamps(x, 'rendez_vous', v.id, { compte_rendu: null }));
    expect(await historique(v.eventId)).toEqual([]);
  });

  it('ce que Marc écrit pendant que Claude rend son texte n’est jamais perdu', async () => {
    for (let i = 0; i < 12; i++) {
      const v = await visio();
      await Promise.all([ecrire(v.eventId, 'Écrit par Marc.'), rendre(v.session, 'De Claude.')]);
      expect((await rdvDe(v.eventId)).compteRendu).toContain('Écrit par Marc.');
    }
  });

  it('l’historique suit l’interlocuteur choisi dans l’Inbox', async () => {
    const [v, autre] = [await visio({ participants: [] }), await visio()];
    await rendre(v.session, 'Texte de Claude.', { relance: RELANCE });
    const [e] = await entrees(v.session, v.eventId);
    await appel('POST', `sujets/${e!.id}/compte-rendu`, {
      contactId: autre.contact,
      cerveau: false,
    });
    expect(await historique(v.eventId)).toMatchObject([
      { contactId: autre.contact, entrepriseId: autre.entreprise },
    ]);
  });
});
