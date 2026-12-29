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
import { agendaAJour, heuresPrises, tournerAgendas } from './acces.js';
import { DavError } from './dav.js';
import { lireEvenements } from './lecture.js';
import { agendaEvenements, agendas } from './schema.js';

const H = 3_600_000;
const MAINTENANT = new Date('2027-01-11T08:00:00Z');
const apres = (ms: number) => new Date(MAINTENANT.getTime() + ms);
const FENETRE = { du: new Date('2027-01-01T00:00:00Z'), au: new Date('2027-02-01T00:00:00Z') };

describe('Accès à l’agenda', () => {
  let t: TestApp;
  let propre: Instance;
  let mandat: Instance;
  let f: ReturnType<typeof fausseSource>;
  const ouvrir = vi.fn(() => Promise.resolve(f.source));
  const deps = { secretsDir: '/inexistant', ouvrir };
  const aJour = (maintenant = MAINTENANT, i = propre) =>
    agendaAJour(t.app.db, i, deps, { maintenant });
  const brancher = (i: Instance, reglages = {}, fournisseur = 'google-agenda') =>
    withInstance(t.app.db, i.id, (tx) =>
      configureConnexion(tx, { kind: 'agenda', fournisseur, reglages }),
    );
  const titres = (i = propre) =>
    withInstance(t.app.db, i.id, async (tx) =>
      (await lireEvenements(tx, { ...FENETRE, agendas: 'suivis' })).map((e) => e.titre),
    );
  const connexion = async (i = propre) =>
    (await t.owner.db.select().from(connexions).where(eq(connexions.instanceId, i.id)))[0];

  beforeAll(async () => {
    t = await setupTestApp();
    propre = await createInstance(t.owner.db, { slug: 'pilote', nom: 'Pilote', type: 'propre' });
    mandat = await createInstance(t.owner.db, { slug: 'mandat', nom: 'Mandat', type: 'mandat' });
  });
  afterAll(() => t.drop());
  beforeEach(async () => {
    await t.owner.db.delete(agendas);
    await t.owner.db.delete(connexions);
    ouvrir.mockClear();
    f = fausseSource();
    f.etat.agendas = [agendaFictif('moi@exemple.example', { principal: true })];
    f.contenu.set('moi@exemple.example', { evenements: [evenementFictif('un')] });
    await brancher(propre);
  });

  it('sans agenda branché, ou fictif : rien à lire', async () => {
    await t.owner.db.delete(connexions);
    expect(await aJour()).toEqual({ etat: 'non_configure' });
    await brancher(propre, {}, 'fake');
    expect(await aJour()).toEqual({ etat: 'non_configure' });
    expect(ouvrir).not.toHaveBeenCalled();
  });

  it('la première demande copie, les suivantes lisent la copie pendant dix minutes', async () => {
    expect(await aJour()).toEqual({ etat: 'ok', releveLe: MAINTENANT });
    expect(await titres()).toEqual(['Point un']);
    f.contenu.set('moi@exemple.example', { evenements: [evenementFictif('deux')] });
    expect(await aJour(apres(9 * 60_000))).toEqual({ etat: 'ok', releveLe: MAINTENANT });
    expect(await titres()).toEqual(['Point un']);
    await aJour(apres(11 * 60_000));
    expect(await titres()).toEqual(['Point deux']);
    expect(ouvrir).toHaveBeenCalledTimes(2);
  });

  it('plusieurs demandes en même temps : un seul relevé', async () => {
    const etats = await Promise.all([aJour(), aJour(), aJour()]);
    expect(etats.map((e) => e.etat)).toEqual(['ok', 'ok', 'ok']);
    expect(ouvrir).toHaveBeenCalledTimes(1);
  });

  it('fournisseur muet : la copie sert un jour entier, puis l’état dit de quand elle date', async () => {
    await aJour();
    f.contenu.set('moi@exemple.example', new Error('Google 503'));
    expect(await aJour(apres(2 * H))).toEqual({
      etat: 'ok',
      releveLe: MAINTENANT,
      erreur: 'Google 503',
    });
    // Une panne passagère ne met pas la connexion au rouge : les routines ont de quoi travailler.
    expect(await connexion()).toMatchObject({ etat: 'ok', derniereErreur: 'Google 503' });
    // Un relevé refusé n'est pas retenté à chaque page ouverte.
    await aJour(apres(2 * H + 30_000));
    expect(ouvrir).toHaveBeenCalledTimes(2);
    const tard = await aJour(apres(26 * H));
    expect(tard).toMatchObject({ etat: 'erreur', releveLe: MAINTENANT });
    expect(tard).toHaveProperty(
      'erreur',
      'Agenda pas relu depuis le 11 janvier à 09:00. Google 503',
    );
    expect(await titres()).toEqual(['Point un']);
  });

  it('accès refusé : la connexion passe en erreur aussitôt, la copie sert encore', async () => {
    await aJour();
    for (const refus of [
      new GoogleError('Google 401', 401),
      new DavError('Infomaniak refuse', 401),
    ]) {
      f.contenu.set('moi@exemple.example', refus);
      expect(await aJour(apres(2 * H))).toMatchObject({ etat: 'ok', erreur: refus.message });
      expect((await connexion())?.etat).toBe('erreur');
      await t.owner.db.update(connexions).set({ derniereTentative: null });
    }
  });

  it('jamais lu : l’erreur telle quelle, puis tout revient', async () => {
    f.contenu.set('moi@exemple.example', new Error('Google 401'));
    expect(await aJour()).toEqual({ etat: 'erreur', releveLe: null, erreur: 'Google 401' });
    f.contenu.set('moi@exemple.example', { evenements: [evenementFictif('un')] });
    expect(await aJour(apres(2 * 60_000))).toMatchObject({ etat: 'ok' });
    expect(await connexion()).toMatchObject({ etat: 'ok', derniereErreur: null });
  });

  it('un fournisseur qui traîne ne bloque pas l’écran quand une copie existe', async () => {
    await aJour();
    let finir = () => {};
    const attente = new Promise<void>((resolve) => (finir = resolve));
    ouvrir.mockImplementationOnce(() => attente.then(() => f.source));
    const etat = await agendaAJour(t.app.db, propre, deps, {
      maintenant: apres(H),
      patience: 20,
    });
    expect(etat).toEqual({ etat: 'ok', releveLe: MAINTENANT });
    finir();
    await aJour(apres(H));
    expect((await connexion())?.derniereSynchro).toEqual(apres(H));
  });

  it('les adresses du compte sont retenues, les réglages de Marc aussi', async () => {
    await brancher(propre, { calendriers: ['primary'], tamponMin: 30 });
    await aJour();
    expect((await connexion())?.reglages).toEqual({
      calendriers: ['primary'],
      tamponMin: 30,
      adresses: ['moi@exemple.example'],
    });
  });

  it('dans l’espace d’un mandat, seuls les agendas choisis sont copiés', async () => {
    f.etat.agendas.push(agendaFictif('perso'), agendaFictif('mandat'));
    f.contenu.set('perso', { evenements: [evenementFictif('perso')] });
    f.contenu.set('mandat', { evenements: [evenementFictif('mandat')] });
    await brancher(mandat, { calendriers: ['mandat'] });
    await aJour(MAINTENANT, mandat);
    const copies = () =>
      t.owner.db
        .select({ titre: agendaEvenements.titre })
        .from(agendaEvenements)
        .where(eq(agendaEvenements.instanceId, mandat.id));
    expect(await copies()).toEqual([{ titre: 'Point mandat' }]);
    // Décoché : ce qui en avait été copié s'en va.
    await t.owner.db.update(agendas).set({ suivi: false }).where(eq(agendas.cle, 'mandat'));
    await aJour(apres(H), mandat);
    expect(await copies()).toEqual([]);
    // Chez Marc, tous sont copiés : l'écran les montre, même sans les compter.
    await aJour();
    expect(await titres()).toEqual(['Point un']);
    expect(
      await t.owner.db.$count(agendaEvenements, eq(agendaEvenements.instanceId, propre.id)),
    ).toBe(3);
  });

  it('heures prises : ni ce qui laisse libre, ni ce que Marc a décliné, ni les agendas non suivis', async () => {
    f.etat.agendas.push(agendaFictif('pierre'));
    f.contenu.set('pierre', { evenements: [evenementFictif('pierre')] });
    f.contenu.set('moi@exemple.example', {
      evenements: [
        evenementFictif('pris', { idOs: 'os:1' }),
        evenementFictif('libre', { occupe: false }),
        evenementFictif('decline', { maReponse: 'non' }),
        evenementFictif('sans-reponse', {
          maReponse: 'attente',
          debut: new Date('2027-01-13T09:00:00Z'),
        }),
      ],
    });
    await aJour();
    const prises = await withInstance(t.app.db, propre.id, (tx) => heuresPrises(tx, FENETRE));
    expect(prises).toEqual([
      { debut: new Date('2027-01-12T09:00:00Z'), fin: new Date('2027-01-12T10:00:00Z') },
      { debut: new Date('2027-01-13T09:00:00Z'), fin: new Date('2027-01-13T10:00:00Z') },
    ]);
  });

  it('la minuterie passe partout, un espace en panne n’arrête pas les autres', async () => {
    await brancher(mandat);
    ouvrir.mockImplementationOnce(() => Promise.reject(new Error('Secrets illisibles')));
    const pannes: string[] = [];
    await tournerAgendas(t.app.db, deps, (_e, slug) => pannes.push(slug), MAINTENANT);
    expect(pannes).toHaveLength(1);
    expect((await titres(propre)).length + (await titres(mandat)).length).toBe(1);
  });
});
