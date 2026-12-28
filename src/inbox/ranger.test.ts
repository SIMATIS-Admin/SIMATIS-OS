import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { createInstance } from '../instances/service.js';
import '../pilotage/types-propositions.js';
import { propose } from '../propositions/service.js';
import { deposerSujet, type DepotSujet } from './depot.js';
import { ranger, remettre, type LigneARanger } from './ranger.js';
import type { Sujet } from './schema.js';
import { compterInbox, listInbox, marquerTraite, type SujetVue } from './service.js';
import { proposerTri, type PropositionTri } from './tri.js';

const HEURE = 3_600_000;
const INCONNU = '00000000-0000-4000-8000-000000000000';

describe('Inbox : ranger et remettre', () => {
  let t: TestApp;
  let propre: Instance;
  let mandat: Instance;
  let n = 0;
  const deps = { secretsDir: './secrets-absents', realWrites: false };

  const deposer = async (i: Instance, extra: Partial<DepotSujet> = {}) =>
    (
      await withInstance(t.app.db, i.id, (tx) =>
        deposerSujet(tx, {
          type: 'autre',
          titre: `Entrée fictive ${++n}`,
          origine: 'os',
          source: 'essai',
          sourceId: `cle-${n}`,
          ...extra,
        }),
      )
    ).id;
  const proposer = (i: Instance, propositions: PropositionTri[]) =>
    withInstance(t.app.db, i.id, (tx) => proposerTri(tx, propositions, 'agent'));
  const lire = async (id: string): Promise<SujetVue | undefined> => {
    for (const filtre of ['ouvertes', 'closes'] as const) {
      const s = (await listInbox(t.app.db, propre, filtre)).find((x) => x.id === id);
      if (s) return s;
    }
    return undefined;
  };
  const enBase = async (id: string) =>
    (
      await t.owner.pool.query<Pick<Sujet, 'tri' | 'lot'> & { updated_at: Date }>(
        'select tri, lot, updated_at from sujets where id = $1',
        [id],
      )
    ).rows[0]!;
  const tache = async (id: string) =>
    (
      await t.owner.pool.query<{ titre: string; echeance: Date | null }>(
        'select titre, echeance from taches where id = $1',
        [id],
      )
    ).rows[0];
  const range = (lignes: LigneARanger[], i = propre) => ranger(t.app.db, i, lignes, deps);
  const remet = (cible: { ids: string[] } | { lot: string }, i = propre) =>
    remettre(t.app.db, i, cible);

  beforeAll(async () => {
    t = await setupTestApp();
    propre = await createInstance(t.owner.db, { slug: 'r-propre', nom: 'Propre', type: 'propre' });
    mandat = await createInstance(t.owner.db, { slug: 'r-mandat', nom: 'Mandat', type: 'mandat' });
  });
  afterAll(() => t.drop());

  it('applique des rangements différents en un appel, dans plusieurs espaces', async () => {
    const [aTache, sans, original, doublon, attente, garder, fait] = [
      await deposer(mandat),
      await deposer(propre),
      await deposer(mandat),
      await deposer(mandat),
      await deposer(propre),
      await deposer(mandat),
      await deposer(mandat),
    ];
    await proposer(mandat, [
      { id: aTache, decision: 'tache', raison: 'x', echeance: '2027-01-15T08:00:00.000Z' },
      { id: doublon, decision: 'doublon', raison: 'x', doublonDe: original },
      { id: garder, decision: 'classer', raison: 'x' },
    ]);
    const jusqua = new Date(Date.now() + HEURE);
    const r = await range([
      {
        id: aTache,
        rangement: 'tache',
        titre: 'Rappeler Acme',
        echeance: new Date('2027-01-20T11:00:00Z'),
      },
      { id: sans, rangement: 'sans_suite' },
      { id: doublon, rangement: 'sans_suite' },
      { id: attente, rangement: 'attente', jusqua },
      { id: garder, rangement: 'garder' },
      { id: fait, rangement: 'fait' },
    ]);
    expect(r.refuses).toEqual([]);
    expect(r.faits.sort()).toEqual([aTache, sans, doublon, attente, garder, fait].sort());

    const devenue = (await lire(aTache))!;
    expect(devenue).toMatchObject({ statut: 'tache', lot: r.lot, traitePar: 'pilote' });
    expect(await tache(devenue.tacheId!)).toEqual({
      titre: 'Rappeler Acme',
      echeance: new Date('2027-01-20T11:00:00Z'),
    });
    expect(await lire(sans)).toMatchObject({ statut: 'sans_suite', lot: r.lot });
    expect(await lire(doublon)).toMatchObject({ statut: 'sans_suite', lot: r.lot });
    expect(await lire(attente)).toMatchObject({
      statut: 'a_traiter',
      revientLe: jusqua.toISOString(),
      lot: r.lot,
    });
    expect(await lire(fait)).toMatchObject({ statut: 'traite', issue: 'fait', lot: r.lot });
    // Gardée par le pilote : Claude ne la propose plus.
    expect(await lire(garder)).toMatchObject({ statut: 'a_traiter', tri: null, lot: r.lot });
    await proposer(mandat, [{ id: garder, decision: 'classer', raison: 'encore' }]);
    expect((await lire(garder))?.tri).toBeNull();
  });

  it('prend l’échéance que Claude propose, sinon celle de l’entrée', async () => {
    const echeance = new Date('2027-02-01T11:00:00Z');
    const [proposee, sienne] = [await deposer(mandat), await deposer(mandat, { echeance })];
    await proposer(mandat, [
      { id: proposee, decision: 'tache', raison: 'x', echeance: '2027-01-15T08:00:00.000Z' },
    ]);
    await range([
      { id: proposee, rangement: 'tache' },
      { id: sienne, rangement: 'tache' },
    ]);
    const de = async (id: string) => (await tache((await lire(id))!.tacheId!))?.echeance;
    expect(await de(proposee)).toEqual(new Date('2027-01-15T08:00:00Z'));
    expect(await de(sienne)).toEqual(echeance);
  });

  it('refuse une ligne déjà décidée ailleurs et applique les autres', async () => {
    const [prise, libre] = [await deposer(mandat), await deposer(mandat)];
    await marquerTraite(t.app.db, mandat, prise);
    const r = await range([
      { id: prise, rangement: 'sans_suite' },
      { id: libre, rangement: 'sans_suite' },
      { id: INCONNU, rangement: 'sans_suite' },
    ]);
    expect(r.faits).toEqual([libre]);
    expect(r.refuses).toEqual([
      { id: prise, raison: 'Entrée déjà traitée.' },
      { id: INCONNU, raison: 'Entrée introuvable.' },
    ]);
    expect((await lire(prise))?.lot).toBeNull();
  });

  it('refuse une date passée sans rien ranger, et une proposition à valider', async () => {
    const [a, b] = [await deposer(mandat), await deposer(mandat)];
    const hier = new Date(Date.now() - 24 * HEURE);
    await expect(
      range([
        { id: a, rangement: 'sans_suite' },
        { id: b, rangement: 'attente', jusqua: hier },
      ]),
    ).rejects.toThrow('Choisissez une date à venir.');
    expect((await lire(a))?.statut).toBe('a_traiter');

    const p = await withInstance(t.app.db, mandat.id, (tx) =>
      propose(
        tx,
        { instance: mandat, realWrites: false },
        {
          type: 'note.second_cerveau',
          contenu: { titre: 'Note fictive', texte: 'Texte fictif', destination: 'Fiche fictive' },
          auteur: 'os',
        },
      ),
    );
    const s = (await listInbox(t.app.db, mandat, 'tout')).find((x) => x.proposition?.id === p.id)!;
    expect((await range([{ id: s.id, rangement: 'sans_suite' }])).refuses).toEqual([
      { id: s.id, raison: 'Validez ou écartez la proposition.' },
    ]);
  });

  it('remet un rangement entier comme avant', async () => {
    const echeance = new Date('2027-01-08T11:00:00Z');
    const [aTache, sans, attente, garder] = [
      await deposer(mandat, { echeance }),
      await deposer(mandat),
      await deposer(propre),
      await deposer(mandat),
    ];
    await proposer(mandat, [
      { id: aTache, decision: 'tache', raison: 'À faire', echeance: '2027-01-15T08:00:00.000Z' },
      { id: sans, decision: 'classer', raison: 'Publicité' },
      { id: garder, decision: 'classer', raison: 'Ancien' },
    ]);
    const avant = await compterInbox(t.app.db, propre);
    const { lot } = await range([
      { id: aTache, rangement: 'tache', echeance: null },
      { id: sans, rangement: 'sans_suite' },
      { id: attente, rangement: 'attente', jusqua: new Date(Date.now() + HEURE) },
      { id: garder, rangement: 'garder' },
    ]);
    const { tacheId } = (await lire(aTache))!;
    expect(await compterInbox(t.app.db, propre)).toBe(avant - 3);

    const r = await remet({ lot });
    expect(r).toMatchObject({ refuses: [], tachesGardees: 0 });
    expect(r.faits.sort()).toEqual([aTache, sans, attente, garder].sort());
    expect(await compterInbox(t.app.db, propre)).toBe(avant);
    expect(await lire(aTache)).toMatchObject({
      statut: 'a_traiter',
      echeance: echeance.toISOString(),
      tacheId: null,
      lot: null,
      tri: { decision: 'tache', raison: 'À faire' },
    });
    expect(await tache(tacheId!)).toBeUndefined();
    expect((await lire(sans))?.tri).toMatchObject({ decision: 'classer', raison: 'Publicité' });
    expect((await lire(garder))?.tri).toMatchObject({ decision: 'classer', raison: 'Ancien' });
    expect(await lire(attente)).toMatchObject({ revientLe: null, lot: null });
    // Rien de neuf pour la routine : elle ne relit pas ce qui revient.
    const { tri, updated_at } = await enBase(sans);
    expect(tri).toMatchObject({ etat: 'propose', proposeLe: updated_at.toISOString() });
    // Une seconde fois : le rangement n'existe plus.
    expect((await remet({ lot })).faits).toEqual([]);
  });

  it('rend à une entrée en attente sa date de retour et sa proposition', async () => {
    const retour = new Date(Date.now() + 24 * HEURE);
    const [classee, passee] = [await deposer(mandat), await deposer(mandat)];
    await range([{ id: classee, rangement: 'attente', jusqua: retour }]);
    const { lot } = await range([{ id: classee, rangement: 'sans_suite' }]);
    expect((await remet({ lot })).faits).toEqual([classee]);
    expect(await lire(classee)).toMatchObject({
      statut: 'a_traiter',
      revientLe: retour.toISOString(),
    });
    // Revenue d'attente, puis gardée dans la liste : la proposition écartée revient aussi.
    await t.owner.pool.query(
      "update sujets set revient_le = now() - interval '1 hour' where id = $1",
      [passee],
    );
    await proposer(mandat, [{ id: passee, decision: 'classer', raison: 'Ancien' }]);
    const garde = await range([{ id: passee, rangement: 'garder' }]);
    await remet({ lot: garde.lot });
    expect((await lire(passee))?.tri).toMatchObject({ decision: 'classer', raison: 'Ancien' });
  });

  it('garde une tâche modifiée depuis, et la compte', async () => {
    const id = await deposer(mandat);
    const { lot } = await range([{ id, rangement: 'tache' }]);
    const { tacheId } = (await lire(id))!;
    await t.owner.pool.query(
      "update taches set updated_at = created_at + interval '1 hour' where id = $1",
      [tacheId],
    );
    expect(await remet({ lot })).toMatchObject({ faits: [id], tachesGardees: 1 });
    expect(await tache(tacheId!)).toBeDefined();
  });

  it('ne rouvre pas une entrée décidée autrement depuis le rangement', async () => {
    const [gardee, autre] = [await deposer(mandat), await deposer(mandat)];
    const { lot } = await range([
      { id: gardee, rangement: 'garder' },
      { id: autre, rangement: 'sans_suite' },
    ]);
    await marquerTraite(t.app.db, mandat, gardee);
    expect((await remet({ lot })).faits).toEqual([autre]);
    expect((await lire(gardee))?.statut).toBe('traite');
  });

  it('remet une seule entrée, sans que Claude la repropose', async () => {
    const [close, enAttente, ouverte] = [
      await deposer(mandat),
      await deposer(mandat),
      await deposer(mandat),
    ];
    await proposer(mandat, [{ id: close, decision: 'classer', raison: 'x' }]);
    await range([
      { id: close, rangement: 'sans_suite' },
      { id: enAttente, rangement: 'attente', jusqua: new Date(Date.now() + HEURE) },
    ]);
    const r = await remet({ ids: [close, enAttente, ouverte] });
    expect(r.faits.sort()).toEqual([close, enAttente].sort());
    expect(r.refuses).toEqual([{ id: ouverte, raison: 'Entrée déjà à décider.' }]);
    expect(await lire(close)).toMatchObject({ statut: 'a_traiter', tri: null, lot: null });
    expect((await enBase(close)).tri).toMatchObject({ etat: 'ecarte' });
    expect(await lire(enAttente)).toMatchObject({ revientLe: null });
  });

  it('ne reprend pas un message parti', async () => {
    const [reponse, livre, compteRendu] = [
      await deposer(mandat),
      await deposer(mandat),
      await deposer(mandat),
    ];
    await marquerTraite(t.app.db, mandat, reponse, 'reponse');
    await marquerTraite(t.app.db, mandat, livre, 'livre_blanc');
    await marquerTraite(t.app.db, mandat, compteRendu, 'compte_rendu');
    const r = await remet({ ids: [reponse, livre, compteRendu] });
    expect(r.faits).toEqual([compteRendu]);
    expect(r.refuses).toEqual([
      { id: reponse, raison: 'Un message parti ne se reprend pas.' },
      { id: livre, raison: 'Un message parti ne se reprend pas.' },
    ]);
  });

  it('ne touche jamais une entrée d’un autre espace que ceux du pilote', async () => {
    const id = await deposer(propre);
    // Un mandat ne voit que lui.
    expect((await range([{ id, rangement: 'sans_suite' }], mandat)).refuses).toEqual([
      { id, raison: 'Entrée introuvable.' },
    ]);
    const { lot } = await range([{ id, rangement: 'sans_suite' }]);
    expect((await remet({ lot }, mandat)).faits).toEqual([]);
    expect((await remet({ ids: [id] }, mandat)).refuses).toHaveLength(1);
    expect((await lire(id))?.statut).toBe('sans_suite');
  });
});
