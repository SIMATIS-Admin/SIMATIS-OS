import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { buildApp } from '../app.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { createInstance } from '../instances/service.js';
import { getFiche, updateFiche } from './fiches.js';
import { contacts } from './schema.js';
import { createContact } from './service.js';

const deps = { secretsDir: '/nonexistent', realWrites: false };

// Un contact a un prénom et un nom de famille distincts ; son nom complet reste ce que lit l'OS.
describe('Contacts : prénom et nom de famille', () => {
  let t: TestApp;
  let inst: Instance;
  let app: ReturnType<typeof buildApp>;
  beforeAll(async () => {
    t = await setupTestApp();
    inst = await createInstance(t.owner.db, { slug: 'pn-a', nom: 'A', type: 'propre' });
    app = buildApp({ pool: t.app.pool, db: t.app.db, version: 'test', secretsDir: '/nonexistent' });
  });
  afterAll(async () => {
    await app.close();
    await t.drop();
  });

  const creer = async (input: Parameters<typeof createContact>[2]) =>
    (await createContact(t.app.db, inst, input, deps)) as typeof contacts.$inferSelect;
  const lire = (id: string) =>
    withInstance(
      t.owner.db,
      inst.id,
      async (tx) => (await tx.select().from(contacts).where(eq(contacts.id, id)))[0]!,
    );

  it('crée un contact avec prénom et nom de famille : le nom complet est composé', async () => {
    const c = await creer({ prenom: 'Alice', nomFamille: 'Fictive' });
    expect(c).toMatchObject({ nom: 'Alice Fictive', prenom: 'Alice', nomFamille: 'Fictive' });
  });

  it('accepte un seul des deux : le nom complet est cette valeur', async () => {
    expect(await creer({ nomFamille: 'Fictive' })).toMatchObject({ nom: 'Fictive' });
    expect(await creer({ prenom: 'Alice' })).toMatchObject({ nom: 'Alice' });
  });

  it('sépare un nom complet en ordre usuel et garde le nom tel quel', async () => {
    const c = await creer({ nom: 'Bruno FICTIF' });
    expect(c).toMatchObject({ nom: 'Bruno FICTIF', prenom: 'Bruno', nomFamille: 'FICTIF' });
  });

  it('sépare aussi « Prénom Nom » sans majuscules', async () => {
    const c = await creer({ nom: 'Chloé Fictive' });
    expect(c).toMatchObject({ nom: 'Chloé Fictive', prenom: 'Chloé', nomFamille: 'Fictive' });
  });

  it('laisse sans séparation un nom complet douteux', async () => {
    const c = await creer({ nom: 'Chloé' });
    expect(c).toMatchObject({ nom: 'Chloé', prenom: null, nomFamille: null });
  });

  it('refuse un contact sans aucun nom', async () => {
    await expect(creer({ prenom: '  ', nomFamille: '' })).rejects.toThrow();
  });

  it('la fiche expose le prénom et le nom de famille', async () => {
    const c = await creer({ prenom: 'Denis', nomFamille: 'Inventé' });
    const f = await getFiche(t.app.db, inst, 'contact', c.id);
    expect(f?.fiche).toMatchObject({
      nom: 'Denis Inventé',
      prenom: 'Denis',
      nomFamille: 'Inventé',
    });
  });

  it('modifier le prénom ou le nom de famille recompose le nom complet', async () => {
    const c = await creer({ prenom: 'Émilie', nomFamille: 'Fictive' });
    await updateFiche(t.app.db, inst, 'contact', c.id, { prenom: 'Emma' }, deps);
    expect(await lire(c.id)).toMatchObject({ nom: 'Emma Fictive', prenom: 'Emma' });
    await updateFiche(t.app.db, inst, 'contact', c.id, { nomFamille: 'Inventée' }, deps);
    expect(await lire(c.id)).toMatchObject({ nom: 'Emma Inventée', nomFamille: 'Inventée' });
  });

  it('modifier le nom complet seul vide la séparation, qui serait fausse', async () => {
    const c = await creer({ prenom: 'Félix', nomFamille: 'Fictif' });
    await updateFiche(t.app.db, inst, 'contact', c.id, { nom: 'Autre Personne' }, deps);
    expect(await lire(c.id)).toMatchObject({
      nom: 'Autre Personne',
      prenom: null,
      nomFamille: null,
    });
  });

  it('les routes acceptent le prénom et le nom de famille', async () => {
    const cree = await app.inject({
      method: 'POST',
      url: '/api/i/pn-a/contacts',
      payload: { prenom: 'Gaëlle', nomFamille: 'Fictive' },
    });
    expect(cree.statusCode, cree.body).toBe(201);
    const { id } = cree.json<{ id: string; nom: string }>();
    expect(cree.json<{ nom: string }>().nom).toBe('Gaëlle Fictive');
    const modifie = await app.inject({
      method: 'PATCH',
      url: `/api/i/pn-a/fiches/contact/${id}`,
      payload: { prenom: 'Gabrielle' },
    });
    expect(modifie.statusCode, modifie.body).toBe(200);
    expect(await lire(id)).toMatchObject({ nom: 'Gabrielle Fictive' });
    const vide = await app.inject({
      method: 'POST',
      url: '/api/i/pn-a/contacts',
      payload: { prenom: '', fonction: 'Directeur' },
    });
    expect(vide.statusCode).toBe(400);
  });
});
