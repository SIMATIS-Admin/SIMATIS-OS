import Fastify, { type FastifyInstance } from 'fastify';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { agendaFictif, evenementFictif, fausseSource } from '../../test/evenement-fictif.js';
import { GoogleError } from '../connecteurs/google/oauth.js';
import { connexions } from '../connexions/schema.js';
import { configureConnexion } from '../connexions/service.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { createInstance } from '../instances/service.js';
import type { AgendaVue } from './lecture.js';
import { registerAgendaRoutes } from './routes.js';
import { agendaEvenements, agendas } from './schema.js';

type Reponse = {
  etat: string;
  erreur?: string;
  agendas: AgendaVue[];
  manquants: { de: string; n: number; premiers: { titre: string; debut: string }[] };
  passage: { vers: string; restants: string[]; total: number; repris: number } | null;
  error?: string;
};
const MOI = 'moi@exemple.example';

describe('Choisir les agendas qui comptent', () => {
  let t: TestApp;
  let app: FastifyInstance;
  let propre: Instance;
  let mandat: Instance;
  let f: ReturnType<typeof fausseSource>;
  const ouvrir = vi.fn(() => Promise.resolve(f.source));

  const appel = async (
    method: 'GET' | 'POST' | 'PATCH',
    quoi: string,
    payload?: object,
    slug = 'pilote',
  ) => {
    const r = await app.inject({
      method,
      url: `/api/i/${slug}/agendas${quoi}`,
      ...(payload ? { payload } : {}),
    });
    return { statut: r.statusCode, ...r.json<Reponse>() };
  };
  const suivis = (r: Reponse) => r.agendas.filter((a) => a.suivi).map((a) => a.nom);
  const idDe = (r: Reponse, nom: string) => r.agendas.find((a) => a.nom === nom)!.id;
  const reglages = async (i = propre) =>
    (await t.owner.db.select().from(connexions).where(eq(connexions.instanceId, i.id)))[0]
      ?.reglages;

  beforeAll(async () => {
    t = await setupTestApp();
    propre = await createInstance(t.owner.db, { slug: 'pilote', nom: 'Pilote', type: 'propre' });
    mandat = await createInstance(t.owner.db, { slug: 'mandat', nom: 'Mandat', type: 'mandat' });
    app = Fastify();
    registerAgendaRoutes(app, { db: t.app.db, secretsDir: '/inexistant', ouvrir });
  });
  afterAll(async () => {
    await app.close();
    await t.drop();
  });
  beforeEach(async () => {
    await t.owner.db.delete(agendas);
    await t.owner.db.delete(connexions);
    f = fausseSource();
    f.etat.agendas = [
      agendaFictif('zoe', { nom: 'Zoé', aMoi: false, droits: 'lecture' }),
      agendaFictif('equipe', { nom: 'Équipe' }),
      agendaFictif(MOI, { nom: 'Marc', principal: true }),
    ];
    for (const i of [propre, mandat])
      await withInstance(t.app.db, i.id, (tx) =>
        configureConnexion(tx, {
          kind: 'agenda',
          fournisseur: 'google-agenda',
          reglages: { calendriers: ['primary'], tamponMin: 30 },
        }),
      );
  });

  it('les miens d’abord, le principal en tête, puis ceux des autres', async () => {
    const r = await appel('GET', '');
    expect(r).toMatchObject({ statut: 200, etat: 'ok' });
    expect(r.agendas.map((a) => [a.nom, a.sorte, a.suivi])).toEqual([
      ['Marc', 'moi', true],
      ['Équipe', 'moi', false],
      ['Zoé', 'relie', false],
    ]);
  });

  it('pas d’agenda branché, espace inconnu', async () => {
    await t.owner.db.delete(connexions);
    expect(await appel('GET', '')).toMatchObject({ etat: 'non_configure', agendas: [] });
    expect((await appel('GET', '', undefined, 'inconnu')).statut).toBe(404);
  });

  it('cocher et décocher, sans jamais tout décocher', async () => {
    const r = await appel('GET', '');
    const coche = await appel('PATCH', `/${idDe(r, 'Équipe')}`, { suivi: true });
    expect(suivis(coche)).toEqual(['Marc', 'Équipe']);
    expect(await reglages()).toMatchObject({ calendriers: ['primary', 'equipe'], tamponMin: 30 });
    const decoche = await appel('PATCH', `/${idDe(r, 'Marc')}`, { suivi: false });
    expect(suivis(decoche)).toEqual(['Équipe']);
    expect(await reglages()).toMatchObject({ calendriers: ['equipe'] });
    const dernier = await appel('PATCH', `/${idDe(r, 'Équipe')}`, { suivi: false });
    expect(dernier).toMatchObject({ statut: 400, error: 'Gardez au moins un agenda coché.' });
    expect(suivis(await appel('GET', ''))).toEqual(['Équipe']);
  });

  it('un agenda d’un autre espace n’est pas à portée', async () => {
    const ailleurs = idDe(await appel('GET', '', undefined, 'mandat'), 'Équipe');
    await appel('GET', '');
    expect((await appel('PATCH', `/${ailleurs}`, { suivi: true })).statut).toBe(404);
    expect((await appel('PATCH', '/pas-un-identifiant', { suivi: true })).statut).toBe(404);
    expect((await appel('PATCH', `/${ailleurs}`, { suivi: 'oui' }, 'mandat')).statut).toBe(400);
  });

  it('mandat : l’agenda coché est copié tout de suite', async () => {
    f.contenu.set('equipe', { evenements: [evenementFictif('un')] });
    const copies = () => t.owner.db.$count(agendaEvenements);
    const r = await appel('GET', '', undefined, 'mandat');
    expect(await copies()).toBe(0);
    await appel('PATCH', `/${idDe(r, 'Équipe')}`, { suivi: true }, 'mandat');
    expect(await copies()).toBe(1);
  });

  it('ajouter un agenda Google par son identifiant, puis le retirer', async () => {
    await appel('GET', '');
    f.etat.agendas.push(agendaFictif('salle@exemple.example', { nom: 'Salle', aMoi: false }));
    const ajoute = await appel('POST', '', { identifiant: ' salle@exemple.example ' });
    expect(suivis(ajoute)).toEqual(['Marc', 'Salle']);
    expect(await reglages()).toMatchObject({ calendriers: ['primary', 'salle@exemple.example'] });
    await appel('PATCH', `/${idDe(ajoute, 'Salle')}`, { suivi: false });
    expect(await reglages()).toMatchObject({ calendriers: ['primary'] });
    // Déjà dans la liste, seulement décoché : le même geste le recoche.
    expect(suivis(await appel('POST', '', { identifiant: 'equipe' }))).toEqual(['Marc', 'Équipe']);
    expect((await appel('POST', '', { identifiant: ' ' })).statut).toBe(400);
  });

  it('passé chez Infomaniak : dit ce que Google avait en plus', async () => {
    const debut = new Date(Date.now() + 86_400_000);
    f.contenu.set(MOI, { evenements: [evenementFictif('un', { debut })] });
    const avant = await appel('GET', '');
    expect(avant.manquants).toMatchObject({ n: 0, premiers: [] });
    expect(avant.passage).toBeNull();
    f = fausseSource('infomaniak');
    f.etat.agendas = [agendaFictif('/calendars/AB1/un/', { nom: 'Marc', principal: true })];
    await withInstance(t.app.db, propre.id, (tx) =>
      configureConnexion(tx, { kind: 'agenda', fournisseur: 'infomaniak-agenda' }),
    );
    await t.owner.db.update(connexions).set({ derniereSynchro: null });
    // L'agenda d'Infomaniak est vide : Google sert encore, et Marc décide.
    const attente = await appel('GET', '');
    expect(attente.passage).toEqual({ vers: 'infomaniak', restants: [], total: 1, repris: 0 });
    expect(attente.manquants.n).toBe(0);
    const apres = await appel('POST', '/passage');
    expect(apres.statut).toBe(200);
    expect(apres.passage).toBeNull();
    expect(apres.manquants).toEqual({
      de: 'google',
      n: 1,
      premiers: [{ titre: 'Point un', debut: debut.toISOString() }],
    });
    expect(await reglages()).toMatchObject({ passageConfirme: true });
  });

  it('chez Infomaniak, pas d’ajout par identifiant Google, et les réglages de Google restent', async () => {
    f = fausseSource('infomaniak');
    f.etat.agendas = [
      agendaFictif('/calendars/AB1/un/', { nom: 'Marc', principal: true }),
      agendaFictif('/calendars/AB1/deux/', { nom: 'Équipe' }),
    ];
    await withInstance(t.app.db, propre.id, (tx) =>
      configureConnexion(tx, {
        kind: 'agenda',
        fournisseur: 'infomaniak-agenda',
        reglages: { calendriers: ['primary', 'x@y'] },
      }),
    );
    const r = await appel('GET', '');
    expect(suivis(await appel('PATCH', `/${idDe(r, 'Équipe')}`, { suivi: true }))).toHaveLength(2);
    expect(await reglages()).toMatchObject({ calendriers: ['primary', 'x@y'] });
    expect((await appel('POST', '', { identifiant: 'z@exemple.example' })).statut).toBe(400);
  });

  it('fournisseur en panne : la liste connue et l’erreur', async () => {
    await appel('GET', '');
    f.source.agendas = () => Promise.reject(new GoogleError('Google 503', 503));
    await t.owner.db.update(connexions).set({ derniereSynchro: new Date(Date.now() - 3_600_000) });
    const r = await appel('GET', '');
    expect(r).toMatchObject({ etat: 'ok', erreur: 'Google 503' });
    expect(r.agendas).toHaveLength(3);
  });
});
