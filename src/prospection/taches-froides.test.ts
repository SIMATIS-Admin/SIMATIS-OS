import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { taches } from '../crm/schema.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { createInstance } from '../instances/service.js';
import { reglageParDefaut } from './campagnes.js';
import {
  prospectionBrouillons,
  prospectionCampagnes,
  type EtatBrouillon,
  type StatutCampagne,
} from './schema.js';
import { relierTachesFroides, titreRelanceFroide } from './taches-froides.js';

let t: TestApp;
let instance: Instance;
beforeAll(async () => {
  t = await setupTestApp();
  instance = await createInstance(t.owner.db, { slug: 'froides', nom: 'Test', type: 'propre' });
});
afterAll(() => t.drop());

const tache = async (titre: string, faite = false) => {
  const [r] = await t.owner.db
    .insert(taches)
    .values({
      instanceId: instance.id,
      titre,
      canal: 'email',
      echeance: new Date(),
      ...(faite ? { faitAt: new Date() } : {}),
    })
    .returning();
  return r!.id;
};
const mail = async (
  contactNom: string,
  touche: number,
  {
    statut = 'relecture',
    etat = 'a_verifier',
  }: { statut?: StatutCampagne; etat?: EtatBrouillon } = {},
) => {
  const [c] = await t.owner.db
    .insert(prospectionCampagnes)
    .values({ instanceId: instance.id, mode: 'froid', statut, reglage: reglageParDefaut() })
    .returning();
  const [b] = await t.owner.db
    .insert(prospectionBrouillons)
    .values({
      instanceId: instance.id,
      campagneId: c!.id,
      contactNom,
      contactEmail: 'fictif@exemple.test',
      touche,
      etat,
    })
    .returning();
  return b!.id;
};
const tacheDe = async (id: string) =>
  (
    await t.owner.db
      .select({ tacheId: prospectionBrouillons.tacheId })
      .from(prospectionBrouillons)
      .where(eq(prospectionBrouillons.id, id))
  )[0]?.tacheId;

it('relie chaque mail à froid en attente à sa tâche, sans jamais deviner', async () => {
  const alice = await tache(titreRelanceFroide(2, 'Alice Fictive'));
  await tache(titreRelanceFroide(2, 'Bruno Fictif'), true);
  await tache(titreRelanceFroide(2, 'Carole Fictive'));
  await tache(titreRelanceFroide(2, 'Carole Fictive'));
  await tache(titreRelanceFroide(2, 'Denis Fictif'));
  await tache(titreRelanceFroide(2, 'Emma Fictive'));
  await tache(titreRelanceFroide(2, 'Farid Fictif'));

  const relie = await mail('Alice Fictive', 2);
  const nonRelies = [
    await mail('Alice Fictive', 3), // une autre touche
    await mail('Bruno Fictif', 2), // tâche déjà faite
    await mail('Carole Fictive', 2), // deux tâches au même titre
    await mail('Denis Fictif', 2), // deux mails pour la même tâche
    await mail('Denis Fictif', 2),
    await mail('Emma Fictive', 2, { statut: 'terminee' }),
    await mail('Farid Fictif', 2, { etat: 'ecarte' }),
  ];

  const relier = () => withInstance(t.app.db, instance.id, (tx) => relierTachesFroides(tx));
  expect(await relier()).toBe(1);
  expect(await tacheDe(relie)).toBe(alice);
  for (const id of nonRelies) expect(await tacheDe(id)).toBeNull();
  // Une tâche déjà reliée n'en prend pas une seconde.
  const second = await mail('Alice Fictive', 2);
  expect(await relier()).toBe(0);
  expect(await tacheDe(second)).toBeNull();
});
