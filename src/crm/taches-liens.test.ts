import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import type { Instance } from '../instances/schema.js';
import { createInstance } from '../instances/service.js';
import { contacts, entreprises, opportunites } from './schema.js';
import { createTache, TacheInvalide, updateTache } from './taches.js';

const deps = { secretsDir: '/nonexistent', realWrites: false };

// Une tâche posée sur une fiche se rattache seule aux deux autres ; un lien retiré à la main reste
// retiré.
describe('Liens d’une tâche', () => {
  let t: TestApp;
  let inst: Instance;
  let autre: Instance;
  beforeAll(async () => {
    t = await setupTestApp();
    inst = await createInstance(t.owner.db, { slug: 'tl-a', nom: 'A', type: 'propre' });
    autre = await createInstance(t.owner.db, { slug: 'tl-b', nom: 'B', type: 'propre' });
  });
  afterAll(async () => {
    await t.drop();
  });

  const societe = async (nom: string, i = inst) =>
    (await t.owner.db.insert(entreprises).values({ instanceId: i.id, nom }).returning())[0]!;
  const personne = async (nom: string, entrepriseId: string | null) =>
    (
      await t.owner.db
        .insert(contacts)
        .values({ instanceId: inst.id, nom, entrepriseId })
        .returning()
    )[0]!;
  const affaire = async (
    titre: string,
    liens: { contactId?: string | null; entrepriseId?: string | null },
    clos?: 'perdu',
    i = inst,
  ) =>
    (
      await t.owner.db
        .insert(opportunites)
        .values({
          instanceId: i.id,
          titre,
          etape: 'rdv',
          contactId: liens.contactId ?? null,
          entrepriseId: liens.entrepriseId ?? null,
          clos: clos ?? null,
        })
        .returning()
    )[0]!;
  const liens = async (id: string) =>
    (
      await t.owner.pool.query<{
        contact_id: string | null;
        entreprise_id: string | null;
        opportunite_id: string | null;
        lien_choisi: boolean;
      }>(
        'select contact_id, entreprise_id, opportunite_id, lien_choisi from taches where id = $1',
        [id],
      )
    ).rows[0]!;

  it('un contact seul reçoit son entreprise et son affaire ouverte', async () => {
    const e = await societe('Société Tâche');
    const c = await personne('Odile Fictive', e.id);
    const a = await affaire('Affaire Odile', { contactId: c.id, entrepriseId: e.id });
    const tache = await createTache(t.app.db, inst, { titre: 'Relancer', contactId: c.id }, deps);
    expect(await liens((tache as { id: string }).id)).toMatchObject({
      contact_id: c.id,
      entreprise_id: e.id,
      opportunite_id: a.id,
    });
  });

  it('une affaire seule reçoit son contact et son entreprise', async () => {
    const e = await societe('Société Affaire Tâche');
    const c = await personne('Paul Fictif', e.id);
    const a = await affaire('Affaire Paul', { contactId: c.id, entrepriseId: e.id });
    const tache = await createTache(
      t.app.db,
      inst,
      { titre: 'Préparer le devis', opportuniteId: a.id },
      deps,
    );
    expect(await liens((tache as { id: string }).id)).toMatchObject({
      contact_id: c.id,
      entreprise_id: e.id,
      opportunite_id: a.id,
    });
  });

  it('sans aucun lien, la tâche n’en reçoit pas', async () => {
    const tache = await createTache(t.app.db, inst, { titre: 'Penser à la facture' }, deps);
    expect(await liens((tache as { id: string }).id)).toMatchObject({
      contact_id: null,
      entreprise_id: null,
      opportunite_id: null,
    });
  });

  it('un contact sans entreprise garde une tâche sans entreprise ni affaire', async () => {
    const c = await personne('Quentin Seul', null);
    const tache = await createTache(t.app.db, inst, { titre: 'Appeler', contactId: c.id }, deps);
    expect(await liens((tache as { id: string }).id)).toMatchObject({
      contact_id: c.id,
      entreprise_id: null,
      opportunite_id: null,
    });
  });

  it('ne rattache jamais une affaire perdue', async () => {
    const e = await societe('Société Perdue');
    const c = await personne('Rita Fictive', e.id);
    await affaire('Affaire perdue', { contactId: c.id, entrepriseId: e.id }, 'perdu');
    const tache = await createTache(t.app.db, inst, { titre: 'Relancer', contactId: c.id }, deps);
    expect((await liens((tache as { id: string }).id)).opportunite_id).toBeNull();
  });

  it('un lien d’affaire retiré à la main reste retiré', async () => {
    const e = await societe('Société Retrait');
    const c = await personne('Samuel Fictif', e.id);
    await affaire('Affaire Samuel', { contactId: c.id, entrepriseId: e.id });
    const { id } = (await createTache(
      t.app.db,
      inst,
      { titre: 'Relancer', contactId: c.id },
      deps,
    )) as { id: string };
    expect((await liens(id)).opportunite_id).not.toBeNull();
    await updateTache(t.app.db, inst, id, { opportuniteId: null }, deps);
    expect(await liens(id)).toMatchObject({ opportunite_id: null, lien_choisi: true });
    await updateTache(t.app.db, inst, id, { titre: 'Relancer vite' }, deps);
    expect((await liens(id)).opportunite_id).toBeNull();
  });

  it('l’affaire d’une tâche se change, jamais vers une autre instance', async () => {
    const e = await societe('Société Changement');
    const c = await personne('Thérèse Fictive', e.id);
    const a = await affaire('Affaire A', { entrepriseId: e.id });
    const { id } = (await createTache(
      t.app.db,
      inst,
      { titre: 'Suivi', contactId: c.id },
      deps,
    )) as {
      id: string;
    };
    await updateTache(t.app.db, inst, id, { opportuniteId: a.id }, deps);
    expect((await liens(id)).opportunite_id).toBe(a.id);
    const etrangere = await affaire('Affaire étrangère', {}, undefined, autre);
    await expect(
      updateTache(t.app.db, inst, id, { opportuniteId: etrangere.id }, deps),
    ).rejects.toBeInstanceOf(TacheInvalide);
  });
});
