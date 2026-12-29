/* eslint-disable @typescript-eslint/require-await -- Doublure du service IA. */
import { afterAll, beforeAll, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { fabrique } from '../../test/transfert.js';
import { withInstance } from '../db/context.js';
import { createInstance } from '../instances/service.js';
import type { Instance } from '../instances/schema.js';
import {
  ouvrirSession,
  recevoirMorceau,
  clore,
  finaliser,
  lireSession,
  modifierSession,
} from '../visio/enregistrement.js';
import { sessionsAResumer } from '../visio/resume.js';
import { relireVisios } from './visios.js';
let t: TestApp;
let instance: Instance;
let rdv: string;
beforeAll(async () => {
  t = await setupTestApp();
  instance = await createInstance(t.owner.db, {
    slug: 'relecture-demo',
    nom: 'Démo',
    type: 'mandat',
  });
  rdv = await fabrique(t).insere(instance, 'rendez_vous', 'event_id, titre, statut', [
    'os:relecture-demo',
    'Atelier fictif',
    'rdv',
  ]);
});
afterAll(async () => {
  await t.drop();
});
const dans = <T>(fn: Parameters<typeof withInstance<T>>[2]) =>
  withInstance(t.app.db, instance.id, fn);
async function session() {
  return dans(async (tx) => {
    const { id } = await ouvrirSession(tx, rdv);
    await recevoirMorceau(tx, id, {
      piste: 'moi',
      rang: 0,
      // Trop court, un enregistrement ne donne pas de compte rendu.
      debutMs: 120_000,
      mime: 'audio/webm',
      audio: Buffer.from('son fictif'),
      texte: 'Un plandétapes fictif.',
    });
    await clore(tx, id);
    await finaliser(tx, id, true);
    return id;
  });
}
it('conserve le brut, attend la relecture avant le résumé puis utilise le texte corrigé', async () => {
  const id = await session();
  expect((await dans((tx) => sessionsAResumer(tx))).some((s) => s.id === id)).toBe(false);
  await relireVisios(t.app.db, async (brut, contexte) => {
    expect(brut).toBe('Moi : Un plandétapes fictif.');
    expect(contexte).toEqual({ titre: 'Atelier fictif', instance: instance.slug });
    return 'Moi : Un plan d’étapes fictif.';
  });
  const s = await dans((tx) => lireSession(tx, id));
  expect(s?.transcript).toBe('Moi : Un plan d’étapes fictif.');
  expect(s?.transcriptBrut).toBe('Moi : Un plandétapes fictif.');
  expect(s?.morceaux[0]?.texte).toBe('Un plandétapes fictif.');
  expect(s?.relecture?.etat).toBe('corrige');
  expect((await dans((tx) => sessionsAResumer(tx))).some((s) => s.id === id)).toBe(true);
});
it('garde une correction humaine effectuée pendant la relecture IA', async () => {
  const id = await session();
  await relireVisios(t.app.db, async () => {
    await dans((tx) => modifierSession(tx, id, { transcript: 'Texte relu à la main.' }));
    return 'Ancienne réponse IA.';
  });
  const s = await dans((tx) => lireSession(tx, id));
  expect(s?.transcript).toBe('Texte relu à la main.');
  expect(s?.relecture?.etat).toBe('manuelle');
});
