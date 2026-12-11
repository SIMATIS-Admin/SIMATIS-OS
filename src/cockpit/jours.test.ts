import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { instances } from '../instances/schema.js';
import { createInstance } from '../instances/service.js';
import { lireJour, ecrireJour } from './jours.js';
import type { Programme } from './programme.js';
import { cockpitJours } from './schema.js';

const JOUR = '2026-12-10';

const programme: Programme = {
  jour: JOUR,
  espaceDuJour: 'mon-activite',
  elements: [],
  aPlacer: [],
  debordement: [],
  genereAt: '2026-12-10T06:00:00.000Z',
};

describe('Table des jours du cockpit', () => {
  let t: TestApp;
  let a: string;
  let b: string;

  beforeAll(async () => {
    t = await setupTestApp();
    a = (await createInstance(t.owner.db, { slug: 'jour-a', nom: 'Mandat A', type: 'propre' })).id;
    b = (await createInstance(t.owner.db, { slug: 'jour-b', nom: 'Mandat B', type: 'propre' })).id;
  });

  afterAll(async () => {
    await t.drop();
  });

  // Connexion applicative : le contrôle d'isolation par instance (RLS) s'applique.
  const instance = async (id: string) => {
    const [i] = await t.owner.db.select().from(instances).where(eq(instances.id, id));
    if (!i) throw new Error('instance introuvable');
    return i;
  };

  it('rend null pour un jour jamais écrit', async () => {
    expect(await lireJour(t.app.db, await instance(a), '2026-01-01')).toBeNull();
  });

  it('écrit puis relit le jour, avec séances faites vides par défaut', async () => {
    const ia = await instance(a);
    const ecrit = await ecrireJour(t.app.db, ia, JOUR, { mandatChoisi: 'mon-activite' });
    expect(ecrit.jour).toBe(JOUR);
    expect(ecrit.mandatChoisi).toBe('mon-activite');
    expect(ecrit.programme).toBeNull();
    expect(ecrit.genereAt).toBeNull();
    expect(ecrit.seancesFaites).toEqual([]);

    const relu = await lireJour(t.app.db, ia, JOUR);
    expect(relu).toEqual(ecrit);
  });

  it('une seconde écriture met à jour la ligne sans la dupliquer ni toucher aux autres champs', async () => {
    const ia = await instance(a);
    const avant = await lireJour(t.app.db, ia, JOUR);
    const apres = await ecrireJour(t.app.db, ia, JOUR, {
      programme,
      seancesFaites: ['mails', 'salesnav'],
    });
    expect(apres.id).toBe(avant?.id);
    expect(apres.mandatChoisi).toBe('mon-activite');
    expect(apres.programme).toEqual(programme);
    expect(apres.seancesFaites).toEqual(['mails', 'salesnav']);

    const lignes = await t.owner.db
      .select()
      .from(cockpitJours)
      .where(eq(cockpitJours.instanceId, a));
    expect(lignes).toHaveLength(1);
  });

  it('deux instances, même jour : lignes distinctes, invisibles l’une pour l’autre', async () => {
    const [ia, ib] = [await instance(a), await instance(b)];
    expect(await lireJour(t.app.db, ib, JOUR)).toBeNull();
    const ecrit = await ecrireJour(t.app.db, ib, JOUR, { mandatChoisi: 'jour-b' });
    expect(ecrit.instanceId).toBe(b);
    expect(ecrit.seancesFaites).toEqual([]);
    expect((await lireJour(t.app.db, ia, JOUR))?.mandatChoisi).toBe('mon-activite');
    expect((await lireJour(t.app.db, ib, JOUR))?.mandatChoisi).toBe('jour-b');
    const tout = await t.owner.db.select().from(cockpitJours).where(eq(cockpitJours.jour, JOUR));
    expect(tout).toHaveLength(2);
  });

  it('une écriture sans changement garde la ligne telle quelle', async () => {
    const ia = await instance(a);
    const avant = await lireJour(t.app.db, ia, JOUR);
    const apres = await ecrireJour(t.app.db, ia, JOUR, {});
    expect(apres.id).toBe(avant?.id);
    expect(apres.seancesFaites).toEqual(['mails', 'salesnav']);
  });
});
