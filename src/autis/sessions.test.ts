import { afterEach, beforeEach, expect, it } from 'vitest';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import Fastify from 'fastify';
import { NotesAutis } from './store.js';
import { TravailleurAutis } from './worker.js';
import { registerAutisRoutes } from './routes.js';
import { ajouterVisio } from './visios.js';
let dossier: string;
let notes: NotesAutis;
beforeEach(async () => {
  dossier = await mkdtemp(path.join(tmpdir(), 'autis-sessions-'));
  notes = new NotesAutis(dossier);
});
afterEach(async () => {
  await rm(dossier, { recursive: true, force: true });
});
async function prise(titre: string, son: string) {
  const id = randomUUID();
  await notes.sauver(id, titre, '', 0, 'session');
  await notes.ajouterAudio(id, 0, 'audio/mp4', Buffer.from(son));
  await notes.terminer(id, 1);
  const w = new TravailleurAutis(
    notes,
    (sons) => Promise.resolve(sons.map((s) => s.audio.toString()).join(' ')),
    null,
  );
  await w.passer();
  return notes.lire(id);
}
it('fusionne dans l’ordre choisi, copie les audios et conserve les originaux et leurs corrections', async () => {
  const a = await prise('Premier atelier fictif', 'Première prise.');
  const b = await prise('Deuxième atelier fictif', 'Deuxième prise.');
  await notes.sauver(a.id, a.titre, 'Texte relu manuellement.', a.revision);
  const id = randomUUID();
  const sources = [
    { id: b.id, revision: b.revision },
    { id: a.id, revision: a.revision + 1 },
  ];
  const fusion = await notes.fusionner(id, 'Atelier de démonstration', sources);
  expect(fusion.texte).toBe(
    '## Deuxième atelier fictif\n\nDeuxième prise.\n\n## Premier atelier fictif\n\nTexte relu manuellement.',
  );
  expect(fusion.parties?.map((p) => [p.id, p.debut, p.nombre])).toEqual([
    [b.id, 0, 1],
    [a.id, 1, 1],
  ]);
  expect(await readFile(notes.audio(id, 0), 'utf8')).toBe('Deuxième prise.');
  expect(await readFile(notes.audio(id, 1), 'utf8')).toBe('Première prise.');
  expect((await notes.lire(a.id)).texte).toBe('Texte relu manuellement.');
  expect(await notes.fusionner(id, 'Atelier de démonstration', sources)).toEqual(fusion);
  expect((await notes.liste()).length).toBe(3);
  expect(fusion.envoi).toBeUndefined();
  await notes.supprimer(a.id, a.revision + 1);
  expect(await readFile(notes.audio(id, 1), 'utf8')).toBe('Première prise.');
});
it('refuse une fusion sur des versions périmées, en traitement, ou avec des sources répétées', async () => {
  const a = await prise('Atelier fictif', 'Son.');
  const b = await prise('Autre atelier fictif', 'Autre son.');
  await expect(
    notes.fusionner(randomUUID(), 'Fusion', [
      { id: a.id, revision: 0 },
      { id: b.id, revision: b.revision },
    ]),
  ).rejects.toMatchObject({ statut: 409 });
  await expect(
    notes.fusionner(randomUUID(), 'Fusion', [
      { id: a.id, revision: a.revision },
      { id: a.id, revision: a.revision },
    ]),
  ).rejects.toMatchObject({ statut: 400 });
  await notes.continuer(b.id, b.revision);
  await expect(
    notes.fusionner(randomUUID(), 'Fusion', [
      { id: a.id, revision: a.revision },
      { id: b.id, revision: b.revision },
    ]),
  ).rejects.toMatchObject({ statut: 409 });
  expect(await notes.liste()).toHaveLength(2);
});
it('reprend la même session en conservant le texte corrigé et le titre choisi', async () => {
  const a = await prise('Nom initial', 'Texte brut.');
  await notes.sauver(a.id, a.titre, 'Texte corrigé.', a.revision);
  const renomme = await notes.renommer(a.id, 'Session de démonstration', a.revision + 1);
  await notes.continuer(a.id, renomme.revision);
  await notes.ajouterAudio(a.id, 1, 'audio/mp4', Buffer.from('Nouvelle prise.'));
  await notes.terminer(a.id, 2);
  const w = new TravailleurAutis(
    notes,
    (sons) => Promise.resolve(sons.map((s) => s.audio.toString()).join(' ')),
    null,
  );
  await w.passer();
  const suite = await notes.lire(a.id);
  expect(suite.texte).toBe('Texte corrigé.\n\nNouvelle prise.');
  expect(suite.titre).toBe('Session de démonstration');
  await notes.continuer(a.id, suite.revision);
  await notes.ajouterAudio(a.id, 2, 'audio/mp4', Buffer.from('Dernière prise.'));
  await notes.terminer(a.id, 3);
  await w.passer();
  expect((await notes.lire(a.id)).texte).toBe(
    'Texte corrigé.\n\nNouvelle prise.\n\nDernière prise.',
  );
});
it('supprime réellement le texte et l’audio et empêche leur résurrection depuis un ancien appareil', async () => {
  const a = await prise('À supprimer', 'Son fictif');
  await notes.supprimer(a.id, a.revision);
  await expect(readFile(notes.audio(a.id, 0))).rejects.toMatchObject({ code: 'ENOENT' });
  await expect(readFile(notes.chemin(a.id))).rejects.toMatchObject({ code: 'ENOENT' });
  expect(await notes.liste()).toEqual([]);
  await expect(notes.sauver(a.id, 'Ancienne copie', 'Texte', 0)).rejects.toMatchObject({
    statut: 410,
  });
  await expect(
    notes.ajouterAudio(a.id, 0, 'audio/mp4', Buffer.from('Ancien son')),
  ).rejects.toMatchObject({ statut: 410 });
  await notes.supprimer(a.id, a.revision);
  await ajouterVisio(notes, {
    id: a.id,
    titre: 'Réimport fictif',
    texte: 'Ancien transcript',
    debut: new Date(),
  });
  expect(await notes.liste()).toEqual([]);
});
it('protège la suppression par version, confirmation et état ; sert les audios copiés avec leur type', async () => {
  const a = await prise('Atelier fictif', 'Son fictif');
  const app = Fastify();
  registerAutisRoutes(app, notes, () => ({ transcription: true, cerveau: false }));
  const url = `/api/autis/notes/${a.id}`;
  expect(
    (await app.inject({ method: 'DELETE', url, payload: { revision: a.revision } })).statusCode,
  ).toBe(400);
  expect(
    (await app.inject({ method: 'DELETE', url, payload: { confirmer: true, revision: 0 } }))
      .statusCode,
  ).toBe(409);
  const son = await app.inject(`${url}/morceaux/0/audio`);
  expect(son.body).toBe('Son fictif');
  expect(son.headers['content-type']).toBe('audio/mp4');
  expect(son.headers['cache-control']).toBe('no-store');
  await notes.continuer(a.id, a.revision);
  expect(
    (
      await app.inject({
        method: 'DELETE',
        url,
        payload: { confirmer: true, revision: a.revision },
      })
    ).statusCode,
  ).toBe(409);
  await notes.terminer(a.id, 1);
  expect(
    (
      await app.inject({
        method: 'DELETE',
        url,
        payload: { confirmer: true, revision: a.revision },
      })
    ).statusCode,
  ).toBe(200);
  expect((await app.inject(`${url}/morceaux/0/audio`)).statusCode).toBe(410);
  await app.close();
});
it('accepte une capture de plus de trois heures en morceaux sans limite de mille morceaux', async () => {
  const id = randomUUID();
  await notes.sauver(id, 'Session longue fictive', '', 0, 'session');
  for (let rang = 0; rang < 1100; rang++)
    await notes.ajouterAudio(id, rang, 'audio/mp4', Buffer.from('son'));
  const app = Fastify();
  registerAutisRoutes(app, notes, () => ({ transcription: false, cerveau: false }));
  expect(
    (
      await app.inject({
        method: 'POST',
        url: `/api/autis/notes/${id}/terminer`,
        payload: { nombre: 1100 },
      })
    ).statusCode,
  ).toBe(200);
  expect((await notes.lire(id)).morceaux).toHaveLength(1100);
  await app.close();
});

it('génère une synthèse uniquement sur demande, sans remplacer la transcription ni envoyer au cerveau', async () => {
  const a = await prise('Brainstorming fictif', 'Une piste à explorer, sans décision.');
  const appels: string[] = [];
  const w = new TravailleurAutis(notes, null, null, (texte, contexte) => {
    appels.push(contexte?.usage ?? 'relecture');
    expect(texte).toBe(a.texte);
    return Promise.resolve('### Décisions explicites\n\nAucune décision explicite.');
  });
  await w.passer();
  expect(appels).toEqual([]);
  const app = Fastify();
  registerAutisRoutes(app, notes, () => ({ transcription: true, cerveau: false, relecture: true }));
  expect(
    (
      await app.inject({
        method: 'POST',
        url: `/api/autis/notes/${a.id}/synthese`,
        payload: { revision: 0 },
      })
    ).statusCode,
  ).toBe(409);
  expect(
    (
      await app.inject({
        method: 'POST',
        url: `/api/autis/notes/${a.id}/synthese`,
        payload: { revision: a.revision },
      })
    ).statusCode,
  ).toBe(200);
  await w.passer();
  const resultat = await notes.lire(a.id);
  expect(appels).toEqual(['synthese']);
  expect(resultat.synthese).toMatchObject({
    etat: 'prete',
    revision: a.revision,
  });
  expect(resultat.synthese?.texte).toContain('Aucune décision explicite');
  expect(resultat.texte).toBe(a.texte);
  expect(resultat.envoi).toBeUndefined();
  await notes.sauver(a.id, a.titre, 'Texte complété.', a.revision);
  expect((await notes.lire(a.id)).synthese?.revision).not.toBe((await notes.lire(a.id)).revision);
  await app.close();
});
it('reprend une synthèse interrompue au redémarrage et conserve le texte après un échec', async () => {
  const a = await prise('Atelier fictif', 'Texte de démonstration.');
  await notes.modifier(a.id, (n) => ({
    ...n!,
    synthese: { etat: 'en_cours', revision: a.revision, texte: '' },
  }));
  const w = new TravailleurAutis(notes, null, null, () =>
    Promise.reject(new Error('Panne fictive')),
  );
  await w.reprendre();
  await w.passer();
  expect((await notes.lire(a.id)).synthese?.etat).toBe('echec');
  expect((await notes.lire(a.id)).texte).toBe(a.texte);
});
