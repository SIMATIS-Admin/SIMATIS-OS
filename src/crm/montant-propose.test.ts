import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { buildApp } from '../app.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { createInstance } from '../instances/service.js';
import { montantPropose } from './montant-propose.js';
import { opportunites } from './schema.js';

// Le montant d'une nouvelle affaire est proposé d'après les affaires déjà là : le panier moyen, ou
// l'abonnement mensuel moyen. Le pilote valide ou modifie.
describe('Montant proposé', () => {
  let t: TestApp;
  let inst: Instance;
  let vide: Instance;
  let autre: Instance;
  let app: ReturnType<typeof buildApp>;
  beforeAll(async () => {
    t = await setupTestApp();
    inst = await createInstance(t.owner.db, { slug: 'mp-a', nom: 'A', type: 'propre' });
    vide = await createInstance(t.owner.db, { slug: 'mp-vide', nom: 'Vide', type: 'propre' });
    autre = await createInstance(t.owner.db, { slug: 'mp-b', nom: 'B', type: 'propre' });
    app = buildApp({
      pool: t.app.pool,
      db: t.app.db,
      version: 'test',
      secretsDir: '/nonexistent',
      realWrites: false,
    });
  });
  afterAll(async () => {
    await app.close();
    await t.drop();
  });

  const affaire = (
    i: Instance,
    montant: number | null,
    extra: { clos?: 'gagne' | 'perdu'; mode?: 'spot' | 'recurrent' } = {},
  ) =>
    t.owner.db.insert(opportunites).values({
      instanceId: i.id,
      titre: 'Affaire fictive',
      etape: 'rdv',
      montant,
      clos: extra.clos ?? null,
      modeFacturation: extra.mode ?? 'spot',
    });
  const propose = (i: Instance, mode: 'spot' | 'recurrent') =>
    withInstance(t.app.db, i.id, (tx) => montantPropose(tx, mode));

  it('prend la moyenne arrondie des affaires gagnées du même mode', async () => {
    await affaire(inst, 10_000, { clos: 'gagne' });
    await affaire(inst, 15_001, { clos: 'gagne' });
    await affaire(inst, 500, { clos: 'gagne', mode: 'recurrent' });
    await affaire(inst, 99_999, { clos: 'perdu' });
    expect(await propose(inst, 'spot')).toBe(12_501);
    expect(await propose(inst, 'recurrent')).toBe(500);
  });

  it('à défaut de gagnée du même mode, prend la moyenne de toutes les affaires avec un montant', async () => {
    await affaire(autre, 3_000);
    await affaire(autre, 5_000, { clos: 'perdu' });
    expect(await propose(autre, 'recurrent')).toBe(4_000);
  });

  it('ignore les montants vides ou nuls', async () => {
    const seule = await createInstance(t.owner.db, { slug: 'mp-c', nom: 'C', type: 'propre' });
    await affaire(seule, null);
    await affaire(seule, 0);
    await affaire(seule, 8_000);
    expect(await propose(seule, 'spot')).toBe(8_000);
  });

  it('ne propose rien sans affaire, et ignore celles d’une autre instance', async () => {
    expect(await propose(vide, 'spot')).toBeNull();
    expect(await propose(vide, 'recurrent')).toBeNull();
  });

  it('expose la proposition par la route, et refuse un mode inconnu', async () => {
    const ok = await app.inject({
      method: 'GET',
      url: '/api/i/mp-a/pipeline/montant-propose?mode=spot',
    });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toEqual({ montant: 12_501 });
    const videRep = await app.inject({
      method: 'GET',
      url: '/api/i/mp-vide/pipeline/montant-propose?mode=spot',
    });
    expect(videRep.json()).toEqual({ montant: null });
    for (const url of [
      '/api/i/mp-a/pipeline/montant-propose?mode=trimestriel',
      '/api/i/mp-a/pipeline/montant-propose',
    ])
      expect((await app.inject({ method: 'GET', url })).statusCode).toBe(400);
  });
});
