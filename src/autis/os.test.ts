import { afterAll, beforeAll, expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import Fastify, { type FastifyInstance } from 'fastify';
import { eq } from 'drizzle-orm';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { createInstance } from '../instances/service.js';
import { contacts, entreprises, opportunites, taches } from '../crm/schema.js';
import { creerLienOS } from './os.js';
import { registerAutisRoutes } from './routes.js';
import { NotesAutis, type NoteAutis } from './store.js';

let t: TestApp;
let dossier: string;
let notes: NotesAutis;
let app: FastifyInstance;
let societe: string;
let personne: string;
let etrangere: string;

beforeAll(async () => {
  t = await setupTestApp();
  dossier = await mkdtemp(path.join(tmpdir(), 'autis-os-'));
  notes = new NotesAutis(dossier);
  const a = await createInstance(t.owner.db, { slug: 'carnet-a', nom: 'A', type: 'propre' });
  const b = await createInstance(t.owner.db, { slug: 'carnet-b', nom: 'B', type: 'mandat' });
  const creer = async (instanceId: string, nom: string) =>
    (
      await t.owner.db
        .insert(entreprises)
        .values({ instanceId, nom, ville: 'Ville-Exemple' })
        .returning()
    )[0]!.id;
  societe = await creer(a.id, 'Fonderie Fictive');
  etrangere = await creer(b.id, 'Fonderie Voisine');
  personne = (
    await t.owner.db
      .insert(contacts)
      .values({ instanceId: a.id, nom: 'Camille Exemple', entrepriseId: societe })
      .returning()
  )[0]!.id;
  await t.owner.db
    .insert(opportunites)
    .values({ instanceId: a.id, titre: 'Affaire fictive', etape: 'rdv', entrepriseId: societe });
  app = Fastify();
  registerAutisRoutes(
    app,
    notes,
    () => ({ transcription: true, cerveau: false, os: 'carnet-a' }),
    undefined,
    null,
    creerLienOS(t.app.db, 'carnet-a'),
  );
});
afterAll(async () => {
  await app.close();
  await t.drop();
  await rm(dossier, { recursive: true, force: true });
});

const note = async (titre = 'Atelier fictif') => {
  const id = randomUUID();
  await notes.sauver(id, titre, 'Texte fictif.', 0);
  return id;
};
const poster = (url: string, payload: object) =>
  app.inject({ method: 'POST', url: `/api/autis${url}`, payload });
const enBase = (titre: string) => t.owner.db.select().from(taches).where(eq(taches.titre, titre));

it('cherche une fiche par son nom, dans le seul espace du carnet', async () => {
  const chercher = async (q: string) =>
    (await app.inject(`/api/autis/fiches?q=${encodeURIComponent(q)}`)).json<unknown>();
  expect(await chercher('fonderie')).toEqual([
    { type: 'entreprise', id: societe, nom: 'Fonderie Fictive', detail: 'Ville-Exemple' },
    // Le contact ressort par le nom de son entreprise.
    { type: 'contact', id: personne, nom: 'Camille Exemple', detail: 'Fonderie Fictive' },
  ]);
  expect(await chercher('camille')).toHaveLength(1);
  // Une lettre ramènerait toute la base.
  expect(await chercher('f')).toEqual([]);
});

it('rattache une note à une fiche, la retrouve depuis la fiche, puis la détache', async () => {
  const id = await note();
  const avant = await notes.lire(id);
  const reponse = await poster(`/notes/${id}/fiche`, { fiche: { type: 'contact', id: personne } });
  expect(reponse.json<NoteAutis>()).toMatchObject({
    fiche: { type: 'contact', id: personne, nom: 'Camille Exemple' },
    // Rattacher n’est pas écrire : une saisie en cours ne doit pas entrer en conflit.
    revision: avant.revision,
  });
  const deLaFiche = async (type: string, fiche: string) =>
    (await app.inject(`/api/autis/fiches/${type}/${fiche}/notes`)).json<unknown>();
  expect(await deLaFiche('contact', personne)).toEqual([
    { id, titre: 'Atelier fictif', creeLe: avant.creeLe, synthese: false },
  ]);
  expect(await deLaFiche('entreprise', societe)).toEqual([]);
  expect((await poster(`/notes/${id}/fiche`, { fiche: null })).json<NoteAutis>().fiche).toBeNull();
  expect(await deLaFiche('contact', personne)).toEqual([]);
});

it('refuse la fiche d’un autre espace ou disparue', async () => {
  const id = await note();
  for (const fiche of [
    { type: 'entreprise', id: etrangere },
    { type: 'contact', id: randomUUID() },
  ]) {
    const r = await poster(`/notes/${id}/fiche`, { fiche });
    expect(r.statusCode).toBe(404);
    expect(r.json<{ error: string }>().error).toContain('fiche');
  }
  expect((await notes.lire(id)).fiche).toBeUndefined();
});

it('crée la tâche dans l’OS, liée à la fiche de la note, à midi heure de Paris', async () => {
  const id = await note();
  await poster(`/notes/${id}/fiche`, { fiche: { type: 'entreprise', id: societe } });
  const r = await poster(`/notes/${id}/taches`, {
    action: 'Appeler la mairie fictive (avant jeudi).',
    titre: 'Appeler la mairie fictive',
    echeance: '2027-01-14',
  });
  expect(r.statusCode).toBe(200);
  const [tache, ...autres] = await enBase('Appeler la mairie fictive');
  expect(autres).toEqual([]);
  expect(r.json<NoteAutis>().taches).toEqual([
    {
      action: 'Appeler la mairie fictive (avant jeudi).',
      id: tache!.id,
      titre: 'Appeler la mairie fictive',
    },
  ]);
  expect(tache).toMatchObject({
    entrepriseId: societe,
    type: 'appel',
    source: 'natif',
    echeance: new Date('2027-01-14T11:00:00.000Z'),
  });
  expect(tache!.opportuniteId).not.toBeNull();
  expect(tache!.notes).toContain('Atelier fictif');
});

it('ne crée jamais deux tâches pour la même action, même sur un double appui', async () => {
  const id = await note();
  const corps = {
    action: 'Commander les lampions',
    titre: 'Commander les lampions',
    echeance: null,
  };
  const reponses = await Promise.all([1, 2, 3].map(() => poster(`/notes/${id}/taches`, corps)));
  expect(reponses.map((r) => r.statusCode)).toEqual([200, 200, 200]);
  expect(await enBase('Commander les lampions')).toHaveLength(1);
  expect((await notes.lire(id)).taches).toHaveLength(1);
});

it('explique une fiche supprimée depuis, sans rien créer', async () => {
  const id = await note();
  await notes.modifier(id, (n) => ({
    ...n!,
    fiche: { type: 'contact', id: randomUUID(), nom: 'Contact disparu' },
  }));
  const r = await poster(`/notes/${id}/taches`, {
    action: 'Prévenir les voisins',
    titre: 'Prévenir les voisins',
    echeance: null,
  });
  expect(r.statusCode).toBe(409);
  expect(r.json<{ error: string }>().error).toContain('Contact disparu');
  expect(await enBase('Prévenir les voisins')).toEqual([]);
  expect((await notes.lire(id)).taches).toBeUndefined();
});

it('dit que l’OS n’est pas relié plutôt que d’échouer sans explication', async () => {
  const seul = Fastify();
  registerAutisRoutes(seul, notes, () => ({ transcription: true, cerveau: false }));
  const r = await seul.inject('/api/autis/fiches?q=fonderie');
  expect(r.statusCode).toBe(503);
  expect(r.json<{ error: string }>().error).toContain('OS');
  await seul.close();
});
