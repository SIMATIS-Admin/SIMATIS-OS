import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { contacts, entreprises } from '../crm/schema.js';
import { currentInstance } from '../db/columns.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { createInstance } from '../instances/service.js';
import { corrigerSujet, type Correction } from './corriger.js';
import { deposerSujet } from './depot.js';
import type { TriSujet } from './schema.js';
import { listInbox, marquerTraite } from './service.js';
import { proposerTri } from './tri.js';

const INCONNU = '00000000-0000-4000-8000-000000000000';

describe('Inbox : corriger une entrée', () => {
  let t: TestApp;
  let mandat: Instance;
  let autre: Instance;
  let n = 0;

  const deposer = async () =>
    (
      await withInstance(t.app.db, mandat.id, (tx) =>
        deposerSujet(tx, {
          type: 'autre',
          titre: `Entrée fictive ${++n}`,
          origine: 'messagerie',
          source: 'essai',
          sourceId: `cle-${n}`,
        }),
      )
    ).id;
  const deposerProposee = async () => {
    const id = await deposer();
    await withInstance(t.app.db, mandat.id, (tx) =>
      proposerTri(tx, [{ id, decision: 'classer', raison: 'x' }], 'agent'),
    );
    return id;
  };
  const client = (i: Instance, nom: string) =>
    withInstance(t.app.db, i.id, async (tx) => {
      const [e] = await tx
        .insert(entreprises)
        .values({ instanceId: currentInstance, nom: `Société ${nom}` })
        .returning({ id: entreprises.id });
      const [c] = await tx
        .insert(contacts)
        .values({ instanceId: currentInstance, nom, entrepriseId: e!.id })
        .returning({ id: contacts.id });
      return { contactId: c!.id, entrepriseId: e!.id };
    });
  const enBase = async (id: string) =>
    (
      await t.owner.pool.query<{ tri: TriSujet | null; updated_at: Date }>(
        'select tri, updated_at from sujets where id = $1',
        [id],
      )
    ).rows[0]!;
  const corriger = (id: string, m: Correction, i = mandat) => corrigerSujet(t.app.db, i, id, m);

  beforeAll(async () => {
    t = await setupTestApp();
    mandat = await createInstance(t.owner.db, { slug: 'c-un', nom: 'Un', type: 'mandat' });
    autre = await createInstance(t.owner.db, { slug: 'c-deux', nom: 'Deux', type: 'mandat' });
  });
  afterAll(() => t.drop());

  it('corrige titre, nature, échéance et client, et rattache l’entreprise du contact', async () => {
    const id = await deposerProposee();
    const c = await client(mandat, 'Camille Exemple');
    const echeance = new Date('2027-01-20T11:00:00Z');
    expect(
      await corriger(id, {
        titre: '  Devis Acme ',
        type: 'devis',
        echeance,
        contactId: c.contactId,
      }),
    ).toMatchObject({
      titre: 'Devis Acme',
      type: 'devis',
      echeance: echeance.toISOString(),
      contact: { id: c.contactId, nom: 'Camille Exemple' },
      entreprise: { id: c.entrepriseId, nom: 'Société Camille Exemple' },
      // Le pilote a repris l'entrée en main : Claude ne la propose plus.
      tri: null,
    });
    // Retirer le contact garde l'entreprise ; retirer l'entreprise la retire.
    expect(await corriger(id, { contactId: null })).toMatchObject({
      contact: null,
      entreprise: { id: c.entrepriseId },
    });
    expect(await corriger(id, { entrepriseId: null })).toMatchObject({ entreprise: null });
  });

  it('garde l’entreprise choisie en même temps que le contact', async () => {
    const id = await deposer();
    const [a, b] = [await client(mandat, 'Alix Exemple'), await client(mandat, 'Bao Exemple')];
    expect(
      await corriger(id, { contactId: a.contactId, entrepriseId: b.entrepriseId }),
    ).toMatchObject({ contact: { id: a.contactId }, entreprise: { id: b.entrepriseId } });
  });

  it('refuse le contact ou l’entreprise d’un autre espace, sans rien changer', async () => {
    const id = await deposer();
    const ailleurs = await client(autre, 'Dana Exemple');
    await expect(
      corriger(id, { titre: 'Autre titre', contactId: ailleurs.contactId }),
    ).rejects.toThrow('Contact introuvable dans cet espace.');
    await expect(corriger(id, { entrepriseId: ailleurs.entrepriseId })).rejects.toThrow(
      'Entreprise introuvable dans cet espace.',
    );
    const s = (await listInbox(t.app.db, mandat, 'tout')).find((x) => x.id === id);
    expect(s).toMatchObject({ contact: null, entreprise: null });
    expect(s?.titre).not.toBe('Autre titre');
  });

  it('ouvrir une entrée la marque vue, sans la retirer du tri', async () => {
    const id = await deposerProposee();
    const avant = await enBase(id);
    const premiere = await corriger(id, { ouverte: true });
    expect(premiere).toMatchObject({ jamaisOuverte: false, tri: { decision: 'classer' } });
    expect(await enBase(id)).toEqual(avant);
  });

  it('le suivi, le brouillon et la copie non plus ne comptent pas comme une décision', async () => {
    const id = await deposerProposee();
    const avant = await enBase(id);
    expect(await corriger(id, { suivi: true, brouillon: 'Bonjour,' })).toMatchObject({
      suivi: true,
      brouillon: 'Bonjour,',
    });
    expect(await corriger(id, { copiee: true })).toMatchObject({
      reponseCopieeLe: expect.any(String) as string,
    });
    expect(await enBase(id)).toEqual(avant);
    expect(await corriger(id, { copiee: false, brouillon: '  ' })).toMatchObject({
      reponseCopieeLe: null,
      brouillon: null,
    });
  });

  it('garde le brouillon quand l’entrée est décidée, pour le rendre si on la remet', async () => {
    const id = await deposer();
    await corriger(id, { brouillon: 'Bonjour,' });
    expect(await marquerTraite(t.app.db, mandat, id)).toMatchObject({ brouillon: 'Bonjour,' });
  });

  it('ne trouve pas une entrée d’un autre espace, et ne corrige pas une entrée close', async () => {
    const id = await deposer();
    expect(await corriger(id, { suivi: true }, autre)).toBeNull();
    expect(await corriger(INCONNU, { suivi: true })).toBeNull();
    await marquerTraite(t.app.db, mandat, id);
    await expect(corriger(id, { titre: 'Trop tard' })).rejects.toThrow('Sujet déjà traité.');
    // La relire ou la suivre reste possible.
    expect(await corriger(id, { ouverte: true, suivi: true })).toMatchObject({ suivi: true });
  });
});
