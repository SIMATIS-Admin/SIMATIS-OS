import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { createInstance } from '../instances/service.js';
import '../pilotage/types-propositions.js';
import { propose } from '../propositions/service.js';
import { deposerSujet, type DepotSujet } from './depot.js';
import { appliquerLot } from './lot.js';
import { sujetsTraites } from './report.js';
import { compterInbox, listInbox } from './service.js';

const INCONNU = '00000000-0000-4000-8000-000000000000';

describe('Inbox : actions en lot', () => {
  let t: TestApp;
  let propre: Instance;
  let mandat: Instance;
  let n = 0;

  const deposer = (i: Instance, extra: Partial<DepotSujet> = {}) =>
    withInstance(t.app.db, i.id, (tx) =>
      deposerSujet(tx, {
        type: 'mail_a_repondre',
        titre: `Sujet fictif ${++n}`,
        origine: 'messagerie',
        source: 'routine',
        sourceId: `cle-${n}`,
        ...extra,
      }),
    );
  const statuts = async (i: Instance, ids: string[]) => {
    const { rows } = await t.owner.pool.query<{ id: string; statut: string }>(
      'select id, statut from sujets where id = any($1)',
      [ids],
    );
    return ids.map((id) => rows.find((r) => r.id === id)?.statut);
  };

  beforeAll(async () => {
    t = await setupTestApp();
    propre = await createInstance(t.owner.db, {
      slug: 'lot-propre',
      nom: 'Propre',
      type: 'propre',
    });
    mandat = await createInstance(t.owner.db, {
      slug: 'lot-mandat',
      nom: 'Mandat',
      type: 'mandat',
    });
  });

  afterAll(async () => {
    await t.drop();
  });

  it('classe plusieurs entrées sans suite', async () => {
    const ids = [await deposer(mandat), await deposer(mandat), await deposer(mandat)].map(
      (s) => s.id,
    );
    const avant = await compterInbox(t.app.db, mandat);
    const r = await appliquerLot(t.app.db, mandat, ids, { action: 'sans_suite' });
    expect(r.faits.sort()).toEqual([...ids].sort());
    expect(r.refuses).toEqual([]);
    expect(await statuts(mandat, ids)).toEqual(['sans_suite', 'sans_suite', 'sans_suite']);
    expect(await compterInbox(t.app.db, mandat)).toBe(avant - 3);
    const liste = await listInbox(t.app.db, mandat, 'sans_suite');
    expect(liste.map((s) => s.id).sort()).toEqual([...ids].sort());
    expect((await listInbox(t.app.db, mandat, 'traites')).map((s) => s.id)).not.toContain(ids[0]);
  });

  it('ne reporte pas une entrée sans suite dans le second cerveau, et garde sa clé', async () => {
    const s = await deposer(mandat, { sourceId: 'cle-gardee' });
    await appliquerLot(t.app.db, mandat, [s.id], { action: 'sans_suite' });
    const reportes = await withInstance(t.app.db, mandat.id, (tx) => sujetsTraites(tx));
    expect(reportes.map((x) => x.id)).not.toContain(s.id);
    const encore = await deposer(mandat, { sourceId: 'cle-gardee' });
    expect(encore.id).toBe(s.id);
    expect(await statuts(mandat, [s.id])).toEqual(['sans_suite']);
  });

  it('répartit un lot entre les espaces du périmètre', async () => {
    const a = await deposer(propre);
    const b = await deposer(mandat);
    const r = await appliquerLot(t.app.db, propre, [a.id, b.id], { action: 'traite' });
    expect(r.faits.sort()).toEqual([a.id, b.id].sort());
    expect(await statuts(propre, [a.id, b.id])).toEqual(['traite', 'traite']);
  });

  it("ne touche pas à l'entrée d'un espace hors périmètre", async () => {
    const a = await deposer(propre);
    const r = await appliquerLot(t.app.db, mandat, [a.id], { action: 'sans_suite' });
    expect(r).toEqual({ faits: [], refuses: [{ id: a.id, raison: 'Entrée introuvable.' }] });
    expect(await statuts(propre, [a.id])).toEqual(['a_traiter']);
  });

  it('refuse une entrée déjà traitée et applique les autres', async () => {
    const a = await deposer(mandat);
    const b = await deposer(mandat);
    await appliquerLot(t.app.db, mandat, [a.id], { action: 'traite' });
    const r = await appliquerLot(t.app.db, mandat, [a.id, b.id], { action: 'sans_suite' });
    expect(r.faits).toEqual([b.id]);
    expect(r.refuses).toEqual([{ id: a.id, raison: 'Entrée déjà traitée.' }]);
    expect(await statuts(mandat, [a.id, b.id])).toEqual(['traite', 'sans_suite']);
  });

  it('refuse une proposition à valider', async () => {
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
    const { rows } = await t.owner.pool.query<{ id: string }>(
      'select id from sujets where proposition_id = $1',
      [p.id],
    );
    const id = rows[0]!.id;
    const r = await appliquerLot(t.app.db, mandat, [id], { action: 'sans_suite' });
    expect(r).toEqual({
      faits: [],
      refuses: [{ id, raison: 'Validez ou écartez la proposition.' }],
    });
  });

  it('remet à traiter les seules entrées données', async () => {
    const ids = [await deposer(mandat), await deposer(mandat), await deposer(mandat)].map(
      (s) => s.id,
    );
    await appliquerLot(t.app.db, mandat, ids, { action: 'sans_suite' });
    const r = await appliquerLot(t.app.db, mandat, ids.slice(0, 2), { action: 'a_traiter' });
    expect(r.faits.sort()).toEqual(ids.slice(0, 2).sort());
    expect(await statuts(mandat, ids)).toEqual(['a_traiter', 'a_traiter', 'sans_suite']);
    const encore = await appliquerLot(t.app.db, mandat, [ids[0]!], { action: 'a_traiter' });
    expect(encore.refuses).toEqual([{ id: ids[0], raison: 'Entrée déjà à traiter.' }]);
  });

  it('modifie priorité et échéance sans toucher au statut', async () => {
    const a = await deposer(mandat);
    const b = await deposer(mandat);
    const echeance = new Date('2027-01-15T09:00:00.000Z');
    await appliquerLot(t.app.db, mandat, [a.id, b.id], { action: 'modifier', priorite: 5 });
    await appliquerLot(t.app.db, mandat, [a.id], { action: 'modifier', echeance });
    const liste = await listInbox(t.app.db, mandat, 'tout');
    expect(liste.find((s) => s.id === a.id)).toMatchObject({
      priorite: 5,
      echeance: echeance.toISOString(),
      statut: 'a_traiter',
    });
    expect(liste.find((s) => s.id === b.id)).toMatchObject({ priorite: 5, echeance: null });
  });

  it('signale un identifiant inconnu et ignore les doublons', async () => {
    const a = await deposer(mandat);
    const r = await appliquerLot(t.app.db, mandat, [a.id, a.id, INCONNU], { action: 'traite' });
    expect(r.faits).toEqual([a.id]);
    expect(r.refuses).toEqual([{ id: INCONNU, raison: 'Entrée introuvable.' }]);
  });
});
