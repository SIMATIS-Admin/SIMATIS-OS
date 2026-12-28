import { afterAll, beforeAll, expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { fabrique } from '../../test/transfert.js';
import { createInstance } from '../instances/service.js';
import { NotesAutis } from './store.js';
import { importerVisios } from './visios.js';
let t: TestApp;
let dossier: string;
beforeAll(async () => {
  t = await setupTestApp();
  dossier = await mkdtemp(path.join(tmpdir(), 'autis-visios-db-'));
});
afterAll(async () => {
  await t.drop();
  await rm(dossier, { recursive: true, force: true });
});
it('ne copie que les transcriptions terminées de l’instance configurée, sous les règles d’isolation', async () => {
  const a = await createInstance(t.owner.db, {
    slug: 'autis-a',
    nom: 'Carnet fictif A',
    type: 'propre',
  });
  const b = await createInstance(t.owner.db, {
    slug: 'autis-b',
    nom: 'Carnet fictif B',
    type: 'mandat',
  });
  const f = fabrique(t);
  for (const i of [a, b]) {
    const rdv = await f.insere(i, 'rendez_vous', 'event_id, titre, debut, fin, statut', [
      'rdv-fictif',
      'Atelier fictif',
      new Date(),
      new Date(),
      'rdv',
    ]);
    const transcrit = await f.insere(
      i,
      'enregistrements_visio',
      'rendez_vous_id, statut, transcript, resume',
      [rdv, 'transcrit', `Texte fictif ${i.slug}.`, 'Résumé fictif.'],
    );
    // Trois morceaux de trente secondes par piste : le dernier commence à une minute.
    for (const [rang, debutMs] of [0, 30_000, 60_000].entries())
      await f.insere(i, 'morceaux_visio', 'enregistrement_id, piste, rang, debut_ms', [
        transcrit,
        'moi',
        rang,
        debutMs,
      ]);
    await f.insere(i, 'enregistrements_visio', 'rendez_vous_id, statut, transcript', [
      rdv,
      'en_cours',
      'Texte provisoire.',
    ]);
  }
  const notes = new NotesAutis(dossier);
  await importerVisios(t.app.db, notes, a.slug);
  const liste = await notes.liste();
  expect(liste).toHaveLength(1);
  expect(liste[0]?.texte).toBe(
    '## Résumé\n\nRésumé fictif.\n\n## Transcription\n\nTexte fictif autis-a.',
  );
  expect(liste[0]?.envoi).toBeUndefined();
  expect(liste[0]?.sourceVisio?.secondes).toBe(90);
});
