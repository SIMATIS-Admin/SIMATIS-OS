import { afterAll, beforeAll, expect, it } from 'vitest';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chercherExtraits } from './recherche.js';

let dossier: string;
const fiche = async (chemin: string, texte: string) => {
  await mkdir(path.dirname(path.join(dossier, chemin)), { recursive: true });
  await writeFile(path.join(dossier, chemin), texte);
};
beforeAll(async () => {
  dossier = await mkdtemp(path.join(tmpdir(), 'autis-recherche-'));
  await fiche(
    'brain/jardinage.md',
    '---\ntype: Note\n---\n\n# Le jardin d’été\n\nLes tomates aiment le soleil. Arroser le matin.',
  );
  await fiche('brain/voyage.md', '# Voyage\n\nItinéraire fictif : Lisbonne puis Porto.');
  await fiche('brain/audit.md', 'Un diagnostic commercial réalisé.');
  await fiche('brain/clients/index.md', '# Clients\n\n- Société Quorvalys\n- Atelier Brumelin');
  await fiche('notes.txt', 'tomates ignorées : pas une fiche');
  await fiche('.git/tomates.md', 'tomates ignorées : dossier interne');
  await fiche(
    'brain/long.md',
    `# Mandat Brumelin\n\nPrésentation générale.\n\n## Historique\n\n${'Texte sans rapport. '.repeat(400)}\n\n## Décision\n\nLe tarif des serrures passe au printemps.`,
  );
});
afterAll(async () => {
  await rm(dossier, { recursive: true, force: true });
});
const chemins = async (...questions: string[]) =>
  (await chercherExtraits(dossier, questions)).map((e) => e.chemin);

it('classe la fiche pertinente en tête, avec son titre, et ignore ce qui n’est pas une fiche', async () => {
  const [premier, ...reste] = await chercherExtraits(dossier, ['Que faire avec mes tomates ?']);
  expect(premier).toMatchObject({ chemin: 'brain/jardinage.md', titre: 'Le jardin d’été' });
  expect(reste.map((e) => e.chemin)).not.toContain('notes.txt');
  expect(JSON.stringify(reste)).not.toContain('ignorées');
});
it('rapproche accents, pluriels et féminins', async () => {
  expect(await chemins('Les diagnostics commerciaux ?')).toContain('brain/audit.md');
});
it('réserve une place à l’index du dossier cherché, qui liste les fiches', async () => {
  expect(await chemins('Combien de clients ?')).toEqual(['brain/clients/index.md']);
});
it('prend le passage utile d’une longue fiche, pas seulement son début', async () => {
  const [e] = await chercherExtraits(dossier, ['Quel tarif pour les serrures de Brumelin ?']);
  expect(e!.chemin).toBe('brain/long.md');
  expect(e!.extrait).toContain('Mandat Brumelin');
  expect(e!.extrait).toContain('Le tarif des serrures passe au printemps.');
  expect(e!.extrait.length).toBeLessThanOrEqual(2500);
});
it('complète une relance courte par la question précédente', async () => {
  expect(await chemins('Et ensuite ?')).toEqual([]);
  expect(await chemins('Mon voyage à Lisbonne ?', 'Et ensuite ?')).toContain('brain/voyage.md');
});
it('ne trouve rien sans second cerveau ou sans mot utile', async () => {
  expect(await chercherExtraits(undefined, ['tomates'])).toEqual([]);
  expect(await chercherExtraits(path.join(dossier, 'absent'), ['tomates'])).toEqual([]);
  expect(await chercherExtraits(dossier, ['le la de'])).toEqual([]);
});
