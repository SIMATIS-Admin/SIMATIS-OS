import { afterEach, beforeEach, expect, it } from 'vitest';
import { access, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import Fastify from 'fastify';
import { assemblerEcoute, type Assembler } from './ecoute.js';
import { NotesAutis } from './store.js';
import { registerAutisRoutes } from './routes.js';
import { TravailleurAutis } from './worker.js';

let dossier: string;
let notes: NotesAutis;
beforeEach(async () => {
  dossier = await mkdtemp(path.join(tmpdir(), 'autis-ecoute-'));
  notes = new NotesAutis(dossier);
});
afterEach(async () => {
  await rm(dossier, { recursive: true, force: true });
});
const ecouter = (sons: { audio: Buffer }[]) =>
  Promise.resolve(sons.map((s) => s.audio.toString()).join(' '));
async function prise(nombre = 2, terminer = true) {
  const id = randomUUID();
  await notes.sauver(id, 'Prise fictive', '', 0, 'session');
  for (let rang = 0; rang < nombre; rang++)
    await notes.ajouterAudio(id, rang, 'audio/mp4', Buffer.from(`son${rang}`));
  if (terminer) await notes.terminer(id, nombre);
  return id;
}
// Faux assembleur : le fichier d’écoute est la suite des sons, dix secondes chacun.
const appels: string[][] = [];
beforeEach(() => {
  appels.length = 0;
});
const assembler: Assembler = async (entrees, sortie) => {
  appels.push(entrees);
  const sons = await Promise.all(entrees.map((e) => readFile(e, 'utf8')));
  await mkdir(path.dirname(sortie), { recursive: true });
  await writeFile(sortie, sons.join('|'));
  return entrees.length * 10;
};
const existe = (fichier: string) =>
  access(fichier).then(
    () => true,
    () => false,
  );
const travailleur = (a: Assembler | null = assembler) =>
  new TravailleurAutis(notes, ecouter, null, null, a);

it('réunit une prise terminée et transcrite en un seul son, avec sa durée', async () => {
  const id = await prise(2, false);
  const w = travailleur();
  await w.passer();
  await w.assembler();
  expect(appels).toHaveLength(0);
  await notes.terminer(id, 2);
  await w.assembler();
  await w.assembler();
  expect(appels).toEqual([[notes.audio(id, 0), notes.audio(id, 1)]]);
  expect((await notes.lire(id)).ecoute).toEqual({ nombre: 2, secondes: 20 });
  expect(await readFile(notes.ecoute(id), 'utf8')).toBe('son0|son1');
});
it('refait le son quand la prise est reprise, et ne touche pas une note écrite', async () => {
  const ecrite = randomUUID();
  await notes.sauver(ecrite, 'Écrite', 'Texte fictif', 0);
  const id = await prise(1);
  const w = travailleur();
  await w.passer();
  await w.assembler();
  await notes.continuer(id, (await notes.lire(id)).revision);
  await notes.ajouterAudio(id, 1, 'audio/mp4', Buffer.from('suite'));
  await notes.terminer(id, 2);
  await w.passer();
  await w.assembler();
  expect((await notes.lire(id)).ecoute).toEqual({ nombre: 2, secondes: 20 });
  expect((await notes.lire(ecrite)).ecoute).toBeUndefined();
});
it('ne retente pas sans fin un son impossible à réunir', async () => {
  const id = await prise(1);
  let essais = 0;
  const w = travailleur(() => {
    essais++;
    return Promise.reject(new Error('son abîmé'));
  });
  await w.passer();
  await w.assembler();
  await w.assembler();
  expect(essais).toBe(1);
  expect((await notes.lire(id)).ecoute).toEqual({ nombre: 1, secondes: null });
});
it('ne laisse aucun son derrière une note supprimée, même pendant l’assemblage', async () => {
  const id = await prise(1);
  await travailleur().passer();
  await travailleur().assembler();
  await notes.supprimer(id, (await notes.lire(id)).revision);
  expect(await existe(notes.ecoute(id))).toBe(false);
  const autre = await prise(1);
  await travailleur().passer();
  await travailleur(async (entrees, sortie) => {
    await notes.supprimer(autre, (await notes.lire(autre)).revision);
    return assembler(entrees.slice(1), sortie);
  }).assembler();
  expect(await existe(notes.ecoute(autre))).toBe(false);
});
it('sert le son par morceaux d’octets, comme Safari le demande', async () => {
  const id = await prise(2);
  const app = Fastify();
  registerAutisRoutes(app, notes, () => ({ transcription: true, cerveau: false }));
  const url = `/api/autis/notes/${id}/audio`;
  expect((await app.inject(url)).statusCode).toBe(404);
  const w = travailleur();
  await w.passer();
  await w.assembler();
  const entier = await app.inject(url);
  expect([entier.statusCode, entier.body]).toEqual([200, 'son0|son1']);
  expect(entier.headers).toMatchObject({
    'content-type': 'audio/mp4',
    'accept-ranges': 'bytes',
    'cache-control': 'no-store',
  });
  const lire = async (range: string) => {
    const r = await app.inject({ url, headers: { range } });
    return [r.statusCode, r.body, r.headers['content-range']];
  };
  expect(await lire('bytes=0-1')).toEqual([206, 'so', 'bytes 0-1/9']);
  expect(await lire('bytes=5-')).toEqual([206, 'son1', 'bytes 5-8/9']);
  expect(await lire('bytes=-2')).toEqual([206, 'n1', 'bytes 7-8/9']);
  expect(await lire('bytes=2-900')).toEqual([206, 'n0|son1', 'bytes 2-8/9']);
  expect((await lire('bytes=9-'))[0]).toBe(416);
  // Le morceau seul reste lisible de la même façon : c’est l’écoute de secours.
  const morceau = await app.inject({
    url: `/api/autis/notes/${id}/morceaux/0/audio`,
    headers: { range: 'bytes=0-2' },
  });
  expect([morceau.statusCode, morceau.body]).toEqual([206, 'son']);
  await app.close();
});
it('reconstruit le son absent après une restauration de sauvegarde', async () => {
  const id = await prise(1);
  const w = travailleur();
  await w.passer();
  await w.assembler();
  await rm(notes.ecoute(id));
  const app = Fastify();
  registerAutisRoutes(app, notes, () => ({ transcription: true, cerveau: false }));
  expect((await app.inject(`/api/autis/notes/${id}/audio`)).statusCode).toBe(404);
  await app.close();
  await w.assembler();
  expect(await existe(notes.ecoute(id))).toBe(true);
});
it('assemble une longue prise par lots, sans ouvrir des centaines de fichiers à la fois', async () => {
  const entrees = Array.from({ length: 65 }, (_, i) => path.join(dossier, `${i}.audio`));
  await Promise.all(entrees.map((e, i) => writeFile(e, `<${i}>`)));
  const lots: number[] = [];
  const sortie = path.join(dossier, 'ecoute', 'demo.m4a');
  const secondes = await assemblerEcoute(entrees, sortie, 'ffmpeg-fictif', async (_c, args) => {
    const sources = args.flatMap((a, i) => (a === '-i' ? [args[i + 1]!] : []));
    lots.push(sources.length);
    const contenu = await Promise.all(sources.map((s) => readFile(s, 'utf8')));
    await writeFile(args.at(-1)!, contenu.join(''));
    const suivi = args.indexOf('-progress');
    if (suivi >= 0)
      await writeFile(args[suivi + 1]!, 'out_time_us=1000\nout_time_us=652340000\nprogress=end\n');
    return 0;
  });
  expect(lots).toEqual([30, 30, 5, 1]);
  expect(secondes).toBe(652);
  expect(await readFile(sortie, 'utf8')).toBe(entrees.map((_, i) => `<${i}>`).join(''));
  expect(await readdir(path.dirname(sortie))).toEqual(['demo.m4a']);
});
it('nettoie ses fichiers et échoue franchement si la conversion échoue', async () => {
  const entree = path.join(dossier, '0.audio');
  await writeFile(entree, 'son');
  const sortie = path.join(dossier, 'ecoute', 'demo.m4a');
  await expect(
    assemblerEcoute([entree], sortie, 'ffmpeg-fictif', () => Promise.resolve(1)),
  ).rejects.toThrow();
  expect(await readdir(path.dirname(sortie))).toEqual([]);
});
