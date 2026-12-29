import { and, eq, isNotNull } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { agendaFictif, evenementFictif, fausseSource } from '../../test/evenement-fictif.js';
import { agendaAJour } from '../agenda/acces.js';
import { agendaEvenements } from '../agenda/schema.js';
import { buildApp } from '../app.js';
import { configureConnexion } from '../connexions/service.js';
import { contacts, entreprises, opportunites, rendezVous } from '../crm/schema.js';
import { withInstance } from '../db/context.js';
import { sujets } from '../inbox/schema.js';
import type { Instance } from '../instances/schema.js';
import { instances } from '../instances/schema.js';
import { createInstance } from '../instances/service.js';
import type { Volet } from './notes.js';
import { enregistrementsVisio } from './schema.js';

const LEA = 'lea@acme.example';
const LIEN = 'https://kmeet.infomaniak.com/salle-fictive';
const QUESTION = 'Qui d’autre donne son avis ?';

describe('Le volet d’une visio', () => {
  let t: TestApp;
  let app: ReturnType<typeof buildApp>;
  let siege: Instance;
  let autre: Instance;
  const debut = new Date(Date.now() + 3_600_000);

  const tx = <T>(fn: Parameters<typeof withInstance<T>>[2]) => withInstance(t.app.db, siege.id, fn);
  const adresse = (id: string, suite: string, slug = 'siege') =>
    `/api/i/${slug}/visio/rendez-vous/${encodeURIComponent(id)}/${suite}`;
  const appel = async <T = Volet>(
    method: 'GET' | 'PATCH' | 'POST' | 'DELETE',
    id: string,
    suite: string,
    payload?: object,
    slug = 'siege',
  ) => {
    const r = await app.inject({
      method,
      url: adresse(id, suite, slug),
      ...(payload ? { payload } : {}),
    });
    return { code: r.statusCode, corps: r.json<T & { error?: string }>() };
  };
  const lire = async (id: string) => (await appel('GET', id, 'volet')).corps;
  const noter = (id: string, payload: object) => appel('PATCH', id, 'volet', payload);
  const quitter = async (id: string) =>
    (await appel<{ aRediger: boolean }>('POST', id, 'quitter')).corps;
  const revenir = (id: string) => appel('DELETE', id, 'quitter');
  const entrees = () =>
    tx((x) => x.select().from(sujets).where(eq(sujets.type, 'compte_rendu')).orderBy(sujets.titre));
  const enregistrer = async (id: string) =>
    tx(async (x) => {
      const [r] = await x
        .insert(rendezVous)
        .values({ instanceId: siege.id, eventId: id })
        .onConflictDoUpdate({
          target: [rendezVous.instanceId, rendezVous.eventId],
          set: { updatedAt: new Date() },
        })
        .returning();
      await x
        .insert(enregistrementsVisio)
        .values({ instanceId: siege.id, rendezVousId: r!.id, statut: 'clos' });
    });

  beforeAll(async () => {
    t = await setupTestApp();
    siege = await createInstance(t.owner.db, { slug: 'siege', nom: 'Siège', type: 'propre' });
    autre = await createInstance(t.owner.db, { slug: 'autre', nom: 'Autre', type: 'mandat' });
    await t.owner.db
      .update(instances)
      .set({ config: { ...siege.config, ...{ questions: { decideur: QUESTION } } } })
      .where(eq(instances.id, siege.id));
    await tx(async (x) => {
      const [e] = await x
        .insert(entreprises)
        .values({ instanceId: siege.id, nom: 'Acme Fictive' })
        .returning();
      const [c] = await x
        .insert(contacts)
        .values({
          instanceId: siege.id,
          nom: 'Léa Dupont',
          prenom: 'Léa',
          nomFamille: 'Dupont',
          email: LEA,
          entrepriseId: e!.id,
        })
        .returning();
      await x.insert(opportunites).values({
        instanceId: siege.id,
        titre: 'Mandat fictif',
        etape: 'qualification',
        contactId: c!.id,
        entrepriseId: e!.id,
        qualification: { besoin: 3, decideur: 1, budget: 2, timing: 3, engagement: 3 },
      });
    });
    const f = fausseSource();
    f.etat.agendas.push(agendaFictif('moi', { principal: true }));
    const invites = [{ adresse: LEA, nom: 'Léa Dupont', reponse: 'oui' as const }];
    f.contenu.set('moi', {
      evenements: [
        ...['lu', 'note', 'quitte', 'revenu', 'enregistre', 'ecrit', 'retouche', 'sans-fiche'].map(
          (cle) =>
            evenementFictif(cle, {
              titre: 'V - Acme Fictive x Siège - Point d’étape',
              debut,
              lienVisio: LIEN,
              invites,
            }),
        ),
        evenementFictif('interne', { titre: 'V - Point interne', debut, lienVisio: LIEN }),
      ],
    });
    await tx((x) =>
      configureConnexion(x, { kind: 'agenda', fournisseur: 'infomaniak-agenda', reglages: {} }),
    );
    await agendaAJour(
      t.app.db,
      siege,
      { secretsDir: '/inexistant', ouvrir: () => Promise.resolve(f.source) },
      { force: true },
    );
    app = buildApp({ pool: t.app.pool, db: t.app.db, version: 'essai' });
  });
  afterEach(() => tx((x) => x.delete(sujets).where(isNotNull(sujets.id))).then(() => undefined));
  afterAll(async () => {
    await app.close();
    await t.drop();
  });

  it('rend la visio, son client et ce qu’il reste à demander', async () => {
    expect(await lire('lu')).toEqual({
      id: 'lu',
      titre: 'V - Acme Fictive x Siège - Point d’étape',
      client: 'Acme Fictive',
      motif: 'Point d’étape',
      debut: debut.toISOString(),
      fin: new Date(debut.getTime() + 3_600_000).toISOString(),
      lien: LIEN,
      aborder: [
        { id: 'decideur', texte: QUESTION, fait: false },
        { id: 'budget', texte: 'Budget', fait: false },
      ],
      notes: '',
      accord: false,
      compteRendu: false,
    });
  });

  it('garde les notes et les points cochés, chacun de son côté', async () => {
    expect((await noter('note', { notes: 'Elle relit le devis avec son associé.' })).code).toBe(
      200,
    );
    await noter('note', { points: ['decideur'] });
    const lu = await lire('note');
    expect(lu.notes).toBe('Elle relit le devis avec son associé.');
    expect(lu.aborder.map((p) => [p.id, p.fait])).toEqual([
      ['decideur', true],
      ['budget', false],
    ]);
    await noter('note', { points: [], notes: '' });
    const vide = await lire('note');
    expect([vide.notes, vide.aborder.some((p) => p.fait)]).toEqual(['', false]);
  });

  it('réunit ce qui s’écrit en même temps sur deux appareils', async () => {
    const envoyer = async (notes: string, connues: string[]) =>
      (await noter('note', { notes, connues })).corps;
    await noter('note', { notes: 'Ancien.' });
    expect(await envoyer('Ancien. Vingt lignes du Mac.', ['Ancien.'])).toEqual({
      notes: 'Ancien. Vingt lignes du Mac.',
    });
    // Le téléphone n'avait pas encore relu.
    expect(await envoyer('Ancien. Un mot.', ['Ancien.'])).toEqual({
      notes: 'Ancien. Vingt lignes du Mac.\n\nUn mot.',
    });
    expect((await lire('note')).notes).toBe('Ancien. Vingt lignes du Mac.\n\nUn mot.');
    await noter('note', { notes: '' });
  });

  it('refuse un rendez-vous inconnu, un autre espace et des notes sans fin', async () => {
    expect((await appel('GET', 'nulle-part', 'volet')).code).toBe(404);
    expect((await noter('nulle-part', { notes: 'x' })).code).toBe(404);
    expect((await appel('GET', 'lu', 'volet', undefined, autre.slug)).code).toBe(404);
    expect((await appel('PATCH', 'lu', 'volet', { notes: 'x' }, autre.slug)).code).toBe(404);
    expect((await appel('POST', 'nulle-part', 'quitter')).code).toBe(404);
    expect((await noter('lu', { notes: 'x'.repeat(60_001) })).code).toBe(400);
    expect((await noter('lu', {})).code).toBe(400);
  });

  it('quittée sans enregistrement, laisse le compte rendu à écrire, avec les notes', async () => {
    await noter('quitte', { notes: 'Rappeler jeudi.' });
    expect(await quitter('quitte')).toMatchObject({ aRediger: true });
    expect(await quitter('quitte')).toMatchObject({ aRediger: true });
    const [e, ...reste] = await entrees();
    expect(reste).toHaveLength(0);
    // La clé de la routine : elle ne déposera pas la même réunion une seconde fois.
    expect(e).toMatchObject({
      source: 'routine',
      sourceId: 'agenda:quitte',
      titre: 'Compte rendu : Acme Fictive, Point d’étape',
      brouillon: 'Rappeler jeudi.',
      statut: 'a_traiter',
    });
    expect(e!.contactId).not.toBeNull();
    // Une note ajoutée après coup suit.
    await noter('quitte', { notes: 'Rappeler jeudi matin.' });
    expect((await entrees())[0]!.brouillon).toBe('Rappeler jeudi matin.');
  });

  it('ne dit pas « à écrire » d’une entrée que Marc a déjà réglée', async () => {
    expect(await quitter('quitte')).toMatchObject({ aRediger: true });
    await tx((x) => x.update(sujets).set({ statut: 'traite' }).where(isNotNull(sujets.id)));
    expect(await quitter('quitte')).toMatchObject({ aRediger: false });
    expect(await entrees()).toHaveLength(1);
  });

  it('ne reprend pas un texte que Marc a retouché dans l’Inbox', async () => {
    await noter('retouche', { notes: 'Une note.' });
    await quitter('retouche');
    await tx((x) => x.update(sujets).set({ brouillon: 'Écrit au propre.' }));
    await noter('retouche', { notes: 'Une note de plus.' });
    await quitter('retouche');
    expect((await entrees())[0]!.brouillon).toBe('Écrit au propre.');
    await revenir('retouche');
    expect(await entrees()).toHaveLength(1);
  });

  it('revenir retire l’entrée que quitter venait de poser', async () => {
    await quitter('revenu');
    expect(await entrees()).toHaveLength(1);
    expect((await revenir('revenu')).code).toBe(200);
    expect(await entrees()).toHaveLength(0);
    expect(await quitter('revenu')).toMatchObject({ aRediger: true });
    await tx((x) => x.update(sujets).set({ statut: 'traite' }));
    await revenir('revenu');
    expect(await entrees()).toHaveLength(1);
  });

  it('ne demande rien quand Autis a enregistré, quand c’est écrit, ou sans client ni notes', async () => {
    await enregistrer('enregistre');
    expect(await quitter('enregistre')).toMatchObject({ aRediger: false });
    await noter('ecrit', { notes: 'Déjà rangé.' });
    await tx((x) =>
      x
        .update(rendezVous)
        .set({ compteRendu: 'Fait.' })
        .where(and(eq(rendezVous.instanceId, siege.id), eq(rendezVous.eventId, 'ecrit'))),
    );
    expect(await quitter('ecrit')).toMatchObject({ aRediger: false });
    expect((await lire('ecrit')).compteRendu).toBe(true);
    expect(await quitter('interne')).toMatchObject({ aRediger: false });
    expect(await entrees()).toHaveLength(0);
    await noter('interne', { notes: 'À transmettre.' });
    expect(await quitter('interne')).toMatchObject({ aRediger: true });
  });

  it('se retrouve aussi par l’identifiant du rendez-vous dans l’OS', async () => {
    await tx((x) =>
      x
        .update(agendaEvenements)
        .set({ idOs: 'os:fictif' })
        .where(eq(agendaEvenements.eventId, 'lu')),
    );
    await tx((x) =>
      x.insert(rendezVous).values({ instanceId: siege.id, eventId: 'os:fictif', titre: 'Acme' }),
    );
    expect((await lire('os:fictif')).lien).toBe(LIEN);
  });

  it('Autis peut enregistrer un rendez-vous de l’agenda qui n’a pas encore de fiche', async () => {
    const ouvrir = (rdvId: string) =>
      app.inject({ method: 'POST', url: '/api/i/siege/visio/sessions', payload: { rdvId } });
    expect((await ouvrir('sans-fiche')).statusCode).toBe(201);
    // Un identifiant inventé ne crée rien.
    expect((await ouvrir('inconnu')).statusCode).toBe(404);
    expect((await ouvrir('os:inconnu')).statusCode).toBe(404);
  });
});
