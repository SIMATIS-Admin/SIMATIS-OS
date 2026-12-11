import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { taches } from '../crm/schema.js';
import { currentInstance } from '../db/columns.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { createInstance } from '../instances/service.js';
import { existe, idsPartageables, lireFiches } from './crm-profil.js';
import { VOIT_DEFAUT } from './schema.js';

// Une tâche interne (le découpage d'un plan d'action) reste dans l'OS de Marc : ni lue par le relais
// (lecture complète ou par identifiants), ni considérée comme partageable.
describe('crm/1 : les tâches internes ne partent pas', () => {
  let t: TestApp;
  let inst: Instance;
  let idPartagee = '';
  let idInterne = '';
  beforeAll(async () => {
    t = await setupTestApp();
    inst = await createInstance(t.owner.db, { slug: 'crm-int', nom: 'A', type: 'propre' });
    await withInstance(t.owner.db, inst.id, async (tx) => {
      const lignes = await tx
        .insert(taches)
        .values([
          { instanceId: currentInstance, titre: 'Relancer un contact fictif', canal: 'email' },
          {
            instanceId: currentInstance,
            titre: 'Préparer le support fictif',
            canal: 'tache',
            interne: true,
          },
        ])
        .returning({ id: taches.id, titre: taches.titre });
      idPartagee = lignes.find((l) => l.titre.startsWith('Relancer'))!.id;
      idInterne = lignes.find((l) => l.titre.startsWith('Préparer'))!.id;
    });
  });
  afterAll(async () => {
    await t.drop();
  });

  const dans = <T>(f: Parameters<typeof withInstance<T>>[2]) =>
    withInstance(t.owner.db, inst.id, f);

  it('lit les tâches ordinaires et jamais les tâches internes', async () => {
    const fiches = await dans((tx) => lireFiches(tx, 'tache', VOIT_DEFAUT));
    expect(fiches.map((f) => f.id)).toEqual([idPartagee]);
  });

  it('une lecture par identifiants ignore aussi la tâche interne', async () => {
    const fiches = await dans((tx) =>
      lireFiches(tx, 'tache', VOIT_DEFAUT, { ids: [idPartagee, idInterne] }),
    );
    expect(fiches.map((f) => f.id)).toEqual([idPartagee]);
  });

  it('ne la déclare pas partageable', async () => {
    expect(await dans((tx) => existe(tx, 'tache', idInterne))).toBe(false);
    expect(await dans((tx) => existe(tx, 'tache', idPartagee))).toBe(true);
    const ids = await dans((tx) => idsPartageables(tx, 'tache', [idPartagee, idInterne]));
    expect([...ids]).toEqual([idPartagee]);
  });
});
