import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { contacts } from '../crm/schema.js';
import { currentInstance } from '../db/columns.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { createInstance } from '../instances/service.js';
import { creerFiche, ecrireChamps, lireFiches } from './crm-profil.js';
import { VOIT_DEFAUT } from './schema.js';

// Le profil crm/1 garde `nom` seul pour les partenaires existants ; le prénom et le nom de famille
// voyagent en plus dans les champs maison `x_prenom` et `x_nom_famille`.
describe('crm/1 : prénom et nom de famille d’un contact', () => {
  let t: TestApp;
  let inst: Instance;
  beforeAll(async () => {
    t = await setupTestApp();
    inst = await createInstance(t.owner.db, { slug: 'crm-nom', nom: 'A', type: 'propre' });
  });
  afterAll(async () => {
    await t.drop();
  });

  const dans = <T>(f: Parameters<typeof withInstance<T>>[2]) =>
    withInstance(t.owner.db, inst.id, f);
  const origine = (id: string) => ({ source: 'partenaire', sourceId: id });
  const ligne = (id: string) =>
    dans(async (tx) => (await tx.select().from(contacts).where(eq(contacts.id, id)))[0]!);

  it('expose x_prenom et x_nom_famille seulement quand ils existent, nom reste le nom complet', async () => {
    await dans(async (tx) => {
      await tx.insert(contacts).values([
        {
          instanceId: currentInstance,
          nom: 'Alice Fictive',
          prenom: 'Alice',
          nomFamille: 'Fictive',
        },
        { instanceId: currentInstance, nom: 'Sans Séparation' },
      ]);
    });
    const fiches = await dans((tx) => lireFiches(tx, 'contact', VOIT_DEFAUT));
    const alice = fiches.find((f) => f.champs.nom === 'Alice Fictive');
    expect(alice?.champs).toMatchObject({
      nom: 'Alice Fictive',
      x_prenom: 'Alice',
      x_nom_famille: 'Fictive',
    });
    const autre = fiches.find((f) => f.champs.nom === 'Sans Séparation');
    expect(autre?.champs).not.toHaveProperty('x_prenom');
    expect(autre?.champs).not.toHaveProperty('x_nom_famille');
  });

  it('crée un contact avec x_prenom et x_nom_famille', async () => {
    const id = await dans((tx) =>
      creerFiche(
        tx,
        'contact',
        { nom: 'Ignoré', x_prenom: 'Bruno', x_nom_famille: 'Inventé' },
        origine('p1'),
      ),
    );
    expect(await ligne(id)).toMatchObject({
      nom: 'Bruno Inventé',
      prenom: 'Bruno',
      nomFamille: 'Inventé',
    });
  });

  it('crée un contact avec nom seul : séparé quand c’est l’ordre « prénom NOM », sinon tel quel', async () => {
    const a = await dans((tx) =>
      creerFiche(tx, 'contact', { nom: 'Chloé FICTIVE' }, origine('p2')),
    );
    expect(await ligne(a)).toMatchObject({
      nom: 'Chloé FICTIVE',
      prenom: 'Chloé',
      nomFamille: 'FICTIVE',
    });
    const b = await dans((tx) => creerFiche(tx, 'contact', { nom: 'FICTIF Denis' }, origine('p3')));
    expect(await ligne(b)).toMatchObject({ nom: 'FICTIF Denis', prenom: null, nomFamille: null });
  });

  it('met à jour le prénom seul, ou le nom complet seul (séparation alors vidée ou refaite)', async () => {
    const id = await dans((tx) =>
      creerFiche(
        tx,
        'contact',
        { nom: 'Émile Fictif', x_prenom: 'Émile', x_nom_famille: 'Fictif' },
        origine('p4'),
      ),
    );
    await dans((tx) => ecrireChamps(tx, 'contact', id, { x_prenom: 'Emilien' }));
    expect(await ligne(id)).toMatchObject({ nom: 'Emilien Fictif', prenom: 'Emilien' });
    await dans((tx) => ecrireChamps(tx, 'contact', id, { nom: 'Quelqu’un Autre' }));
    expect(await ligne(id)).toMatchObject({
      nom: 'Quelqu’un Autre',
      prenom: null,
      nomFamille: null,
    });
    await dans((tx) => ecrireChamps(tx, 'contact', id, { nom: 'Fanny GRAND' }));
    expect(await ligne(id)).toMatchObject({
      nom: 'Fanny GRAND',
      prenom: 'Fanny',
      nomFamille: 'GRAND',
    });
  });
});
