import { afterAll, beforeAll, expect, it } from 'vitest';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { RechercheScribe } from './recherche.js';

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
const chercher = (...questions: string[]) => new RechercheScribe(dossier).chercher(questions);
const chemins = async (...questions: string[]) =>
  (await chercher(...questions)).map((e) => e.chemin);

it('classe la fiche pertinente en tête, avec son titre, et ignore ce qui n’est pas une fiche', async () => {
  const [premier, ...reste] = await chercher('Que faire avec mes tomates ?');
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
  const [e] = await chercher('Quel tarif pour les serrures de Brumelin ?');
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
  expect(await new RechercheScribe(undefined).chercher(['tomates'])).toEqual([]);
  const absent = new RechercheScribe(path.join(dossier, 'absent'));
  expect(await absent.chercher(['tomates'])).toEqual([]);
  expect(await chercher('le la de')).toEqual([]);
});
it('suit les fiches ajoutées, modifiées ou retirées entre deux questions', async () => {
  const r = new RechercheScribe(dossier);
  const titres = async () => (await r.chercher(['Les horaires du phare ?'])).map((e) => e.extrait);
  expect(await titres()).toEqual([]);
  await fiche('brain/phare.md', 'Horaires du phare : le matin.');
  expect(await titres()).toEqual(['Horaires du phare : le matin.']);
  await fiche('brain/phare.md', 'Horaires du phare : seulement le soir.');
  expect(await titres()).toEqual(['Horaires du phare : seulement le soir.']);
  await rm(path.join(dossier, 'brain/phare.md'));
  expect(await titres()).toEqual([]);
});
it('préfère la courte fiche qui répond aux longs comptes rendus et au journal', async () => {
  const longue = await mkdtemp(path.join(tmpdir(), 'autis-longues-'));
  try {
    await mkdir(path.join(longue, 'brain'));
    const mention = 'Un mot du phare, de sa visite et du tarif. ';
    const autre = 'Autre sujet abordé longuement ce jour-là. '.repeat(150);
    await writeFile(path.join(longue, 'log.md'), `# Journal\n\n${mention.repeat(300)}`);
    for (let i = 0; i < 7; i++)
      await writeFile(
        path.join(longue, `brain/reunion-${i}.md`),
        `# Réunion ${i}\n\n${(mention + autre).repeat(3)}`,
      );
    await writeFile(
      path.join(longue, 'brain/cap.md'),
      '# Cap fictif\n\nVisite du phare : le tarif est de neuf euros.',
    );
    const trouves = await new RechercheScribe(longue).chercher([
      'Quel est le tarif de la visite du phare ?',
    ]);
    expect(trouves[0]!.chemin).toBe('brain/cap.md');
    expect(trouves.map((e) => e.chemin)).not.toContain('log.md');
  } finally {
    await rm(longue, { recursive: true, force: true });
  }
});
