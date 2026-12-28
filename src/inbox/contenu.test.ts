import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { createInstance } from '../instances/service.js';
import { demandeAssistant, demanderAssistant, annulerDemandeAssistant } from './assistant.js';
import {
  completerContenu,
  CONTENU_MAX,
  filDuSujet,
  garderContenu,
  lecteurDeFil,
} from './contenu.js';
import { deposerSujet, type DepotSujet } from './depot.js';
import { listInbox } from './service.js';

describe('Inbox : le message entier gardé dans l’entrée', () => {
  let t: TestApp;
  let propre: Instance;
  let mandat: Instance;
  let n = 0;

  const deposer = async (i: Instance, extra: Partial<DepotSujet> = {}) =>
    (
      await withInstance(t.app.db, i.id, (tx) =>
        deposerSujet(tx, {
          type: 'mail_a_repondre',
          titre: `Mail fictif ${++n}`,
          resume: 'Extrait fictif…',
          origine: 'messagerie',
          source: 'routine',
          sourceId: `gmail:fil-${n}`,
          ...extra,
        }),
      )
    ).id;
  const ligne = async (id: string) =>
    (
      await t.owner.pool.query<{ contenu: string | null; updated_at: Date }>(
        'select contenu, updated_at from sujets where id = $1',
        [id],
      )
    ).rows[0]!;
  const garder = (i: Instance, id: string, lire: (fil: string) => Promise<string | null>) =>
    withInstance(t.app.db, i.id, (tx) => garderContenu(tx, id, () => Promise.resolve(lire)));

  beforeAll(async () => {
    t = await setupTestApp();
    propre = await createInstance(t.owner.db, { slug: 'ct-propre', nom: 'Propre', type: 'propre' });
    mandat = await createInstance(t.owner.db, { slug: 'ct-mandat', nom: 'Mandat', type: 'mandat' });
  });
  afterAll(async () => {
    await t.drop();
  });

  it('ne reconnaît un fil que pour un mail déposé par la routine', () => {
    const mail = { type: 'mail_a_repondre', origine: 'messagerie', sourceId: 'gmail:abc' };
    expect(filDuSujet(mail)).toBe('abc');
    expect(filDuSujet({ ...mail, sourceId: 'partage:echanges/x.md' })).toBeNull();
    expect(filDuSujet({ ...mail, origine: 'linkedin' })).toBeNull();
    expect(filDuSujet({ ...mail, type: 'autre' })).toBeNull();
    expect(filDuSujet({ ...mail, sourceId: null })).toBeNull();
  });

  it('range le message entier, une seule fois, sans faire retrier l’entrée', async () => {
    const id = await deposer(mandat);
    const avant = await ligne(id);
    const lire = vi.fn((fil: string) => Promise.resolve(`Message entier du ${fil}`));
    expect(await garder(mandat, id, lire)).toBe(true);
    const apres = await ligne(id);
    expect(apres.contenu).toBe(`Message entier du fil-${n}`);
    expect(apres.updated_at.getTime()).toBe(avant.updated_at.getTime());
    expect(await garder(mandat, id, lire)).toBe(false);
    expect(lire).toHaveBeenCalledTimes(1);
  });

  it('coupe un message démesuré et ne bloque jamais sur une boîte muette', async () => {
    const long = await deposer(mandat);
    await garder(mandat, long, () => Promise.resolve('x'.repeat(CONTENU_MAX + 500)));
    expect((await ligne(long)).contenu).toHaveLength(CONTENU_MAX);

    const id = await deposer(mandat);
    expect(await garder(mandat, id, () => Promise.reject(new Error('Gmail en panne')))).toBe(false);
    expect(await garder(mandat, id, () => Promise.resolve(null))).toBe(false);
    expect(
      await withInstance(t.app.db, mandat.id, (tx) =>
        garderContenu(tx, id, () => Promise.resolve(null)),
      ),
    ).toBe(false);
    expect((await ligne(id)).contenu).toBeNull();
    // Une entrée qui n'est pas un mail de la routine n'interroge pas la boîte.
    const autre = await deposer(mandat, { sourceId: 'partage:echanges/fictif.md' });
    const lire = vi.fn(() => Promise.resolve('x'));
    expect(await garder(mandat, autre, lire)).toBe(false);
    expect(lire).not.toHaveBeenCalled();
  });

  it('sans boîte branchée, il n’y a pas de lecteur', async () => {
    expect(
      await withInstance(t.app.db, mandat.id, (tx) => lecteurDeFil(tx, mandat, '/inexistant')),
    ).toBeNull();
  });

  it('depuis Mon activité, complète l’entrée d’un mandat et la donne en entier à Claude', async () => {
    const id = await deposer(mandat);
    const espaces: string[] = [];
    const lecteur: typeof lecteurDeFil = (_tx, espace) => {
      espaces.push(espace.slug);
      return Promise.resolve(() => Promise.resolve('Bonjour,\nLe message complet.\nCamille'));
    };
    expect(await completerContenu(t.app.db, propre, id, '/inexistant', lecteur)).toBe(true);
    expect(espaces).toEqual(['ct-mandat']);
    expect(
      await completerContenu(
        t.app.db,
        propre,
        '00000000-0000-4000-8000-000000000000',
        '/x',
        lecteur,
      ),
    ).toBe(false);

    await demanderAssistant(t.app.db, propre, 'Réponds', [id], 'entree');
    const vue = await demandeAssistant(t.app.db, propre);
    expect(vue?.entrees[0]).toMatchObject({
      resume: 'Extrait fictif…',
      contenu: 'Bonjour,\nLe message complet.\nCamille',
    });
    await annulerDemandeAssistant(t.app.db, propre);
    // Sur un lot, Claude ne reçoit que l'extrait.
    await demanderAssistant(t.app.db, propre, 'Trie', [id]);
    expect((await demandeAssistant(t.app.db, propre))?.entrees[0]).not.toHaveProperty('contenu');
    await annulerDemandeAssistant(t.app.db, propre);

    const liste = await listInbox(t.app.db, mandat, 'tout');
    expect(liste.find((s) => s.id === id)?.contenu).toMatch(/^Bonjour/);
  });
});
