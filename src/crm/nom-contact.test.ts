import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import type { Instance } from '../instances/schema.js';
import { createInstance } from '../instances/service.js';
import { composerNom, decouperNom, separerNom } from './nom-contact.js';
import { contacts } from './schema.js';

describe('decouperNom', () => {
  it.each([
    ['Jeanne DUPONT', 'Jeanne', 'DUPONT'],
    ['DUPONT Jeanne', 'Jeanne', 'DUPONT'],
    ['Mme Jeanne DUPONT', 'Jeanne', 'DUPONT'],
    ['  Jeanne   DUPONT ', 'Jeanne', 'DUPONT'],
    // Deux mots sans majuscules : l'ordre français « prénom nom » fait foi.
    ['Jeanne Dupont', 'Jeanne', 'Dupont'],
    ['Mme Jeanne Dupont', 'Jeanne', 'Dupont'],
    ['Hélène  Morvan', 'Hélène', 'Morvan'],
  ])('sépare « %s » sans doute possible', (nom, prenom, nomFamille) => {
    expect(decouperNom(nom)).toEqual({ prenom, nomFamille });
  });

  it.each([
    ['Jeanne'],
    ['JEAN DUPONT'],
    ['Jean Pierre Dupont'],
    ['De Gaulle'],
    ['Le Roux'],
    ['contact@exemple.fr'],
    ['Service 2'],
    // Pas des personnes : boîtes génériques, services, sociétés, mot répété.
    ['Votre urssaf'],
    ['Groupe Exemple'],
    ['Accueil Mairie'],
    ['Équipe Fictive'],
    ['Annonce Annonce'],
    ['DUPONT'],
    ['Jean Pierre DUPONT'],
    ['Jeanne DUPONT MARTIN'],
    ['M. DUPONT'],
    [''],
    ['   '],
  ])('laisse « %s » sans séparation : cas douteux', (nom) => {
    expect(decouperNom(nom)).toBeNull();
  });
});

// À la création et à la réception, on ne sépare que l'ordre « prénom nom » : le nom complet reste
// exactement celui qui a été saisi.
describe('separerNom', () => {
  it('sépare « Jeanne DUPONT » et garde le nom tel quel', () => {
    expect(separerNom('Jeanne DUPONT')).toEqual({ prenom: 'Jeanne', nomFamille: 'DUPONT' });
    expect(separerNom('  Jeanne   DUPONT ')).toEqual({ prenom: 'Jeanne', nomFamille: 'DUPONT' });
  });

  it('sépare « Jeanne Dupont » d’office et garde le nom tel quel', () => {
    expect(separerNom('Jeanne Dupont')).toEqual({ prenom: 'Jeanne', nomFamille: 'Dupont' });
    expect(separerNom('  Hélène   Morvan ')).toEqual({ prenom: 'Hélène', nomFamille: 'Morvan' });
  });

  it.each([['DUPONT Jeanne'], ['Mme Jeanne DUPONT'], ['De Gaulle'], ['Jeanne']])(
    'ne touche pas à « %s » : le nom complet changerait ou la séparation serait douteuse',
    (nom) => {
      expect(separerNom(nom)).toBeNull();
    },
  );
});

describe('composerNom', () => {
  it('joint prénom et nom de famille, sans espace en trop', () => {
    expect(composerNom('Jeanne', 'Dupont')).toBe('Jeanne Dupont');
    expect(composerNom('Jeanne', null)).toBe('Jeanne');
    expect(composerNom(null, 'Dupont')).toBe('Dupont');
    expect(composerNom('  Jeanne ', ' Dupont  ')).toBe('Jeanne Dupont');
    expect(composerNom(null, undefined)).toBe('');
  });
});

// Le nom complet suit le prénom et le nom de famille ; modifié seul, il rend la séparation fausse.
describe('déclencheur du nom complet', () => {
  let t: TestApp;
  let inst: Instance;
  beforeAll(async () => {
    t = await setupTestApp();
    inst = await createInstance(t.owner.db, { slug: 'nom-a', nom: 'A', type: 'propre' });
  });
  afterAll(async () => {
    await t.drop();
  });

  const creer = async (valeurs: Partial<typeof contacts.$inferInsert>) => {
    const [row] = await t.owner.db
      .insert(contacts)
      .values({ instanceId: inst.id, nom: 'Provisoire', ...valeurs })
      .returning();
    return row!;
  };
  const lire = async (id: string) =>
    (await t.owner.db.select().from(contacts).where(eq(contacts.id, id)))[0]!;

  it('recompose le nom à l’insertion quand le prénom ou le nom de famille sont donnés', async () => {
    const c = await creer({ prenom: 'Alice', nomFamille: 'Fictive' });
    expect(c.nom).toBe('Alice Fictive');
    const seul = await creer({ nomFamille: 'Fictive' });
    expect(seul.nom).toBe('Fictive');
  });

  it('laisse le nom tel quel sans prénom ni nom de famille', async () => {
    const c = await creer({ nom: 'Alice Fictive' });
    expect(c).toMatchObject({ nom: 'Alice Fictive', prenom: null, nomFamille: null });
  });

  it('recompose le nom quand le prénom ou le nom de famille change', async () => {
    const c = await creer({ prenom: 'Alice', nomFamille: 'Fictive' });
    await t.owner.db.update(contacts).set({ prenom: 'Alicia' }).where(eq(contacts.id, c.id));
    expect((await lire(c.id)).nom).toBe('Alicia Fictive');
    await t.owner.db.update(contacts).set({ nomFamille: 'Inventée' }).where(eq(contacts.id, c.id));
    expect((await lire(c.id)).nom).toBe('Alicia Inventée');
  });

  it('vide la séparation quand le nom complet change seul', async () => {
    const c = await creer({ prenom: 'Alice', nomFamille: 'Fictive' });
    await t.owner.db.update(contacts).set({ nom: 'Autre Personne' }).where(eq(contacts.id, c.id));
    expect(await lire(c.id)).toMatchObject({
      nom: 'Autre Personne',
      prenom: null,
      nomFamille: null,
    });
  });

  it('ne touche à rien quand un autre champ change', async () => {
    const c = await creer({ prenom: 'Alice', nomFamille: 'Fictive' });
    await t.owner.db.update(contacts).set({ fonction: 'Directrice' }).where(eq(contacts.id, c.id));
    expect(await lire(c.id)).toMatchObject({
      nom: 'Alice Fictive',
      prenom: 'Alice',
      nomFamille: 'Fictive',
    });
  });

  it('prend le prénom et le nom ensemble quand tout change d’un coup', async () => {
    const c = await creer({ prenom: 'Alice', nomFamille: 'Fictive' });
    await t.owner.db
      .update(contacts)
      .set({ nom: 'Ignoré', prenom: 'Bruno', nomFamille: 'Inventé' })
      .where(eq(contacts.id, c.id));
    expect(await lire(c.id)).toMatchObject({ nom: 'Bruno Inventé', prenom: 'Bruno' });
  });
});
