import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { createInstance } from '../instances/service.js';
import { lendemainOuvre, mettreEnAttente } from './attente.js';
import { deposerSujet, type DepotSujet } from './depot.js';
import { appliquerLot } from './lot.js';
import { compterInbox, listInbox, SujetRefuse } from './service.js';

const HEURE = 3_600_000;

describe('Inbox : mise en attente', () => {
  let t: TestApp;
  let propre: Instance;
  let mandat: Instance;
  let n = 0;

  const deposer = (i: Instance, extra: Partial<DepotSujet> = {}) =>
    withInstance(t.app.db, i.id, (tx) =>
      deposerSujet(tx, {
        type: 'devis',
        titre: `Entrée fictive ${++n}`,
        origine: 'os',
        source: 'essai',
        sourceId: `cle-${n}`,
        ...extra,
      }),
    ).then((s) => s.id);
  const ouvertes = async (i: Instance, id: string) =>
    (await listInbox(t.app.db, i, 'ouvertes')).find((s) => s.id === id);
  const plusTard = (h = 1) => new Date(Date.now() + h * HEURE);

  beforeAll(async () => {
    t = await setupTestApp();
    propre = await createInstance(t.owner.db, {
      slug: 'attente-propre',
      nom: 'Propre',
      type: 'propre',
    });
    mandat = await createInstance(t.owner.db, {
      slug: 'attente-mandat',
      nom: 'Mandat',
      type: 'mandat',
    });
  });
  afterAll(() => t.drop());

  it('sort une entrée de la liste et du compteur jusqu’à son retour', async () => {
    const id = await deposer(mandat);
    const avant = await compterInbox(t.app.db, propre);
    const retour = plusTard();
    expect(await mettreEnAttente(t.app.db, propre, [id], retour)).toEqual({
      faits: [id],
      refuses: [],
    });
    expect(await compterInbox(t.app.db, propre)).toBe(avant - 1);
    expect((await listInbox(t.app.db, mandat, 'tout')).map((s) => s.id)).not.toContain(id);
    expect(await ouvertes(mandat, id)).toMatchObject({
      statut: 'a_traiter',
      revientLe: retour.toISOString(),
    });
  });

  it('la fait revenir seule, sans toucher à l’échéance ni à ce que Claude propose', async () => {
    const echeance = new Date('2027-01-05T11:00:00.000Z');
    const id = await deposer(mandat, { echeance });
    await mettreEnAttente(t.app.db, mandat, [id], plusTard());
    await t.owner.pool.query(
      "update sujets set revient_le = now() - interval '1 minute' where id = $1",
      [id],
    );
    expect((await listInbox(t.app.db, mandat, 'tout')).find((s) => s.id === id)).toMatchObject({
      echeance: echeance.toISOString(),
      tri: null,
    });
  });

  it('lève l’attente', async () => {
    const id = await deposer(mandat);
    await mettreEnAttente(t.app.db, mandat, [id], plusTard());
    await mettreEnAttente(t.app.db, mandat, [id], null);
    expect((await listInbox(t.app.db, mandat, 'tout')).map((s) => s.id)).toContain(id);
  });

  it('refuse une entrée déjà traitée, une entrée d’un autre espace et une date passée', async () => {
    const [close, ailleurs] = [await deposer(mandat), await deposer(propre)];
    await appliquerLot(t.app.db, mandat, [close], { action: 'sans_suite' });
    expect(
      (await mettreEnAttente(t.app.db, mandat, [close, ailleurs], plusTard())).refuses,
    ).toEqual([
      { id: close, raison: 'Entrée déjà traitée.' },
      { id: ailleurs, raison: 'Entrée introuvable.' },
    ]);
    await expect(
      mettreEnAttente(t.app.db, mandat, [await deposer(mandat)], new Date(Date.now() - HEURE)),
    ).rejects.toThrow(new SujetRefuse('Choisissez une date à venir.'));
  });

  it('dit ce qui a été traité dans le mois, par qui et comment', async () => {
    const [recente, ancienne] = [await deposer(mandat), await deposer(mandat)];
    await appliquerLot(t.app.db, mandat, [recente, ancienne], { action: 'traite' });
    await t.owner.pool.query(
      "update sujets set traite_at = now() - interval '31 days' where id = $1",
      [ancienne],
    );
    const closes = await listInbox(t.app.db, mandat, 'closes');
    expect(closes.find((s) => s.id === recente)).toMatchObject({
      traitePar: 'pilote',
      issue: 'fait',
    });
    expect(closes.map((s) => s.id)).not.toContain(ancienne);
  });

  it.each([
    ['un mercredi soir', '2026-12-30T21:00:00Z', '2026-12-31'],
    ['un vendredi', '2026-12-18T09:00:00Z', '2026-12-21'],
    ['un samedi', '2026-12-19T09:00:00Z', '2026-12-21'],
    // Il est déjà jeudi à Paris.
    ['un mercredi à 23 h 30, heure de Londres', '2026-12-16T23:30:00Z', '2026-12-18'],
  ])('lendemain ouvré : %s', (_quand, recu, attendu) => {
    expect(lendemainOuvre(new Date(recu)).toISOString()).toBe(`${attendu}T12:00:00.000Z`);
  });

  it('pose l’échéance au lendemain ouvré quand quelqu’un attend une réponse', async () => {
    const recuLe = new Date('2026-12-18T09:00:00Z');
    const lundi = '2026-12-21T12:00:00.000Z';
    const echeanceDe = async (extra: Partial<DepotSujet>) =>
      (await ouvertes(mandat, await deposer(mandat, { recuLe, ...extra })))?.echeance;
    expect(await echeanceDe({ type: 'mail_a_repondre', origine: 'linkedin' })).toBe(lundi);
    expect(await echeanceDe({ type: 'mail_a_repondre', origine: 'partenaire' })).toBe(lundi);
    expect(
      await echeanceDe({
        type: 'mail_a_repondre',
        origine: 'messagerie',
        source: 'routine',
        sourceId: 'partage:echanges/question-fictive.md',
      }),
    ).toBe(lundi);
    // Une nouvelle sans question, un mail, une date déjà donnée : rien n'est ajouté.
    expect(await echeanceDe({ type: 'autre', origine: 'partenaire' })).toBeNull();
    expect(await echeanceDe({ type: 'mail_a_repondre', origine: 'messagerie' })).toBeNull();
    expect(
      await echeanceDe({
        type: 'mail_a_repondre',
        origine: 'linkedin',
        echeance: new Date('2027-01-08T11:00:00Z'),
      }),
    ).toBe('2027-01-08T11:00:00.000Z');
  });
});
