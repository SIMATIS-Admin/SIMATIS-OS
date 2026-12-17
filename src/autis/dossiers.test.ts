import { afterEach, beforeEach, expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import Fastify from 'fastify';
import { NotesAutis } from './store.js';
import { registerAutisRoutes } from './routes.js';
import { ajouterVisio } from './visios.js';
const A = 'c7216363-b54c-48af-a312-144c96586684';
const B = 'd7216363-b54c-48af-a312-144c96586684';
const C = 'e7216363-b54c-48af-a312-144c96586684';
const N = 'f7216363-b54c-48af-a312-144c96586684';
let dossier: string;
let notes: NotesAutis;
beforeEach(async () => {
  dossier = await mkdtemp(path.join(tmpdir(), 'autis-dossiers-'));
  notes = new NotesAutis(dossier);
});
afterEach(async () => {
  await rm(dossier, { recursive: true, force: true });
});
it('conserve les sous-dossiers, le titre et le rangement d’une visio après archivage, réimport et redémarrage', async () => {
  await notes.modifierDossier(0, { id: A, nom: 'Visios', parentId: null });
  await notes.modifierDossier(1, { id: B, nom: 'Préparation', parentId: A });
  await ajouterVisio(notes, {
    id: N,
    titre: 'Réunion fictive',
    texte: 'Original',
    debut: new Date(),
  });
  await notes.renommer(N, 'Nom personnel', 1);
  await notes.deplacer(N, B);
  await notes.modifier(N, (n) => ({ ...n!, archive: true }));
  await ajouterVisio(notes, {
    id: N,
    titre: 'Titre agenda',
    texte: 'Mise à jour',
    debut: new Date(),
  });
  const recharge = new NotesAutis(dossier);
  expect((await recharge.dossiers()).dossiers).toEqual([
    { id: A, nom: 'Visios', parentId: null },
    { id: B, nom: 'Préparation', parentId: A },
  ]);
  expect(await recharge.lire(N)).toMatchObject({
    titre: 'Nom personnel',
    texte: 'Original',
    archive: true,
    dossierId: B,
  });
  await notes.deplacer(N, null);
  expect((await notes.lire(N)).dossierId).toBeNull();
});
it('refuse cycles, parents absents, doublons voisins et versions périmées, mais autorise le même nom ailleurs', async () => {
  await notes.modifierDossier(0, { id: A, nom: 'Visios', parentId: null });
  await notes.modifierDossier(1, { id: B, nom: 'Préparation', parentId: A });
  await expect(
    notes.modifierDossier(2, { id: A, nom: 'Visios', parentId: B }),
  ).rejects.toMatchObject({ statut: 400 });
  await expect(
    notes.modifierDossier(2, { id: C, nom: 'Autre', parentId: C }),
  ).rejects.toMatchObject({ statut: 400 });
  await expect(
    notes.modifierDossier(2, { id: C, nom: 'Autre', parentId: N }),
  ).rejects.toMatchObject({ statut: 409 });
  await expect(
    notes.modifierDossier(2, { id: C, nom: ' préparation ', parentId: A }),
  ).rejects.toMatchObject({ statut: 400 });
  await notes.modifierDossier(2, { id: C, nom: 'Préparation', parentId: null });
  await expect(
    notes.modifierDossier(2, { id: A, nom: 'Ancien nom', parentId: null }),
  ).rejects.toMatchObject({ statut: 409 });
  expect((await notes.dossiers()).revision).toBe(3);
});
it('ne supprime jamais un dossier contenant des sous-dossiers ou des notes archivées', async () => {
  await notes.modifierDossier(0, { id: A, nom: 'Visios', parentId: null });
  await notes.modifierDossier(1, { id: B, nom: 'Préparation', parentId: A });
  await notes.sauver(N, 'Note', 'Texte', 0);
  await notes.deplacer(N, B);
  await notes.modifier(N, (n) => ({ ...n!, archive: true }));
  await expect(notes.modifierDossier(2, { id: A, supprimer: true })).rejects.toMatchObject({
    statut: 409,
  });
  await expect(notes.modifierDossier(2, { id: B, supprimer: true })).rejects.toMatchObject({
    statut: 409,
  });
  await notes.deplacer(N, null);
  await notes.modifierDossier(2, { id: B, supprimer: true });
  await expect(notes.deplacer(N, B)).rejects.toMatchObject({ statut: 409 });
  expect((await notes.lire(N)).texte).toBe('Texte');
});
it('sérialise les déplacements et les changements de dossiers sans perdre une écriture', async () => {
  const creations = await Promise.allSettled([
    notes.modifierDossier(0, { id: A, nom: 'Un', parentId: null }),
    notes.modifierDossier(0, { id: B, nom: 'Deux', parentId: null }),
  ]);
  expect(creations.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  await notes.sauver(N, 'Note', 'Texte', 0);
  await Promise.all([notes.deplacer(N, A), notes.sauver(N, 'Titre modifié', 'Texte modifié', 1)]);
  expect(await notes.lire(N)).toMatchObject({
    titre: 'Titre modifié',
    texte: 'Texte modifié',
    dossierId: A,
    revision: 2,
  });
});
it('expose des routes validées pour créer, renommer, déplacer, ranger et supprimer', async () => {
  const app = Fastify();
  registerAutisRoutes(app, notes, () => ({ transcription: false, cerveau: false }));
  try {
    const req = (
      method: 'PUT' | 'POST' | 'DELETE',
      url: string,
      payload: Record<string, unknown>,
    ) => app.inject({ method, url: '/api/autis' + url, payload });
    expect(
      (await req('PUT', `/dossiers/${A}`, { nom: 'Visios', parentId: null, revision: 0 }))
        .statusCode,
    ).toBe(200);
    expect(
      (await req('PUT', `/dossiers/${B}`, { nom: 'Projet fictif', parentId: A, revision: 1 }))
        .statusCode,
    ).toBe(200);
    expect(
      (await req('PUT', `/dossiers/${B}`, { nom: '', parentId: null, revision: 2 })).statusCode,
    ).toBe(400);
    await notes.sauver(N, 'Note', 'Texte', 0);
    expect((await req('POST', `/notes/${N}/dossier`, { dossierId: B })).json()).toMatchObject({
      dossierId: B,
      titre: 'Note',
    });
    expect((await req('POST', `/notes/${N}/archive`, { archive: true })).json()).toMatchObject({
      archive: true,
      dossierId: B,
    });
    expect(
      (await req('POST', `/notes/${N}/titre`, { titre: 'Nouveau titre', revision: 1 })).json(),
    ).toMatchObject({ titre: 'Nouveau titre', dossierId: B, archive: true });
    expect((await req('DELETE', `/dossiers/${B}`, { revision: 2 })).statusCode).toBe(409);
    expect((await req('POST', `/notes/${N}/dossier`, { dossierId: null })).statusCode).toBe(200);
    expect((await req('DELETE', `/dossiers/${B}`, { revision: 2 })).statusCode).toBe(200);
    expect((await app.inject('/api/autis/dossiers')).json()).toMatchObject({
      revision: 3,
      dossiers: [{ id: A }],
    });
    expect((await req('POST', '/notes/../../dossier', { dossierId: A })).statusCode).toBe(404);
  } finally {
    await app.close();
  }
});

it('renomme le dossier d’accueil sans déplacer les prises et conserve son nom après redémarrage et modification des autres dossiers', async () => {
  await notes.sauver(N, 'Prise fictive', 'Texte conservé', 0);
  expect((await notes.lire(N)).dossierId).toBeUndefined();
  await notes.renommerAccueil(0, 'Mon atelier');
  await notes.modifierDossier(1, { id: A, nom: 'Visios', parentId: null });
  expect(await new NotesAutis(dossier).dossiers()).toMatchObject({
    revision: 2,
    nomAccueil: 'Mon atelier',
  });
  expect(await notes.lire(N)).toMatchObject({
    titre: 'Prise fictive',
    texte: 'Texte conservé',
    revision: 1,
  });
  expect((await notes.lire(N)).dossierId).toBeUndefined();
  await expect(notes.renommerAccueil(0, 'Ancien nom')).rejects.toMatchObject({ statut: 409 });
  await expect(notes.renommerAccueil(2, '  ')).rejects.toMatchObject({ statut: 400 });
  await expect(notes.renommerAccueil(2, 'visios')).rejects.toMatchObject({ statut: 400 });
  await expect(
    notes.modifierDossier(2, { id: B, nom: 'MON ATELIER', parentId: null }),
  ).rejects.toMatchObject({ statut: 400 });
});
it('permet de renommer À trier par son API et refuse de supprimer ce dossier permanent même vide', async () => {
  const app = Fastify();
  registerAutisRoutes(app, notes, () => ({ transcription: false, cerveau: false }));
  try {
    const retour = await app.inject({
      method: 'PUT',
      url: '/api/autis/dossiers/accueil',
      payload: { revision: 0, nom: ' Carnet de travail ' },
    });
    expect(retour.statusCode).toBe(200);
    expect(retour.json()).toMatchObject({
      revision: 1,
      nomAccueil: 'Carnet de travail',
      dossiers: [],
    });
    expect(
      (
        await app.inject({
          method: 'DELETE',
          url: '/api/autis/dossiers/accueil',
          payload: { revision: 1 },
        })
      ).statusCode,
    ).toBe(400);
    expect((await app.inject('/api/autis/dossiers')).json()).toMatchObject({
      nomAccueil: 'Carnet de travail',
    });
    expect(
      (
        await app.inject({
          method: 'PUT',
          url: '/api/autis/dossiers/accueil',
          payload: { revision: 1, nom: '' },
        })
      ).statusCode,
    ).toBe(400);
  } finally {
    await app.close();
  }
});
