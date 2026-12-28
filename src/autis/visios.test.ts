import { afterEach, beforeEach, expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { NotesAutis } from './store.js';
import { ajouterVisio } from './visios.js';
let dossier: string;
let notes: NotesAutis;
const visio = {
  id: 'b7216363-b54c-48af-a312-144c96586684',
  titre: 'Atelier fictif',
  texte: 'Décisions fictives.',
  debut: new Date('2026-12-01T10:00:00Z'),
};
beforeEach(async () => {
  dossier = await mkdtemp(path.join(tmpdir(), 'autis-visio-'));
  notes = new NotesAutis(dossier);
});
afterEach(async () => {
  await rm(dossier, { recursive: true, force: true });
});
it('réunit les réunions et notes sans doublon ni envoi spontané', async () => {
  await ajouterVisio(notes, visio);
  await ajouterVisio(notes, visio);
  expect(await notes.liste()).toHaveLength(1);
  expect(await notes.lire(visio.id)).toMatchObject({
    texte: visio.texte,
    revision: 1,
    creeLe: visio.debut.toISOString(),
  });
  expect((await notes.lire(visio.id)).envoi).toBeUndefined();
  await ajouterVisio(notes, { ...visio, texte: 'Transcription corrigée à la source.' });
  expect((await notes.lire(visio.id)).texte).toBe('Transcription corrigée à la source.');
});
it('préserve une relecture et une archive lors des mises à jour de réunion', async () => {
  await ajouterVisio(notes, visio);
  await notes.sauver(visio.id, 'Idée relue', 'Ma correction.', 1);
  await notes.modifier(visio.id, (n) => ({ ...n!, archive: true }));
  await ajouterVisio(notes, { ...visio, texte: 'Autre version de la réunion.' });
  expect(await notes.lire(visio.id)).toMatchObject({
    titre: 'Idée relue',
    texte: 'Ma correction.',
    archive: true,
    revision: 2,
  });
});
it('ne remplace jamais une note préexistante portant cet identifiant', async () => {
  await notes.sauver(visio.id, 'Note', 'Texte conservé.', 0);
  await ajouterVisio(notes, visio);
  expect((await notes.lire(visio.id)).texte).toBe('Texte conservé.');
});
it('ajoute la durée à une visio déjà copiée, sans toucher à son texte relu', async () => {
  await ajouterVisio(notes, visio);
  await notes.sauver(visio.id, 'Idée relue', 'Ma correction.', 1);
  await ajouterVisio(notes, { ...visio, secondes: 2700 });
  expect(await notes.lire(visio.id)).toMatchObject({
    titre: 'Idée relue',
    texte: 'Ma correction.',
    revision: 2,
    sourceVisio: { secondes: 2700 },
  });
});
