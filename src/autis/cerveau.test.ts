import { afterEach, expect, it } from 'vitest';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ExportCerveauAutis } from './cerveau.js';
import { NotesAutis } from './store.js';
const exec = promisify(execFile);
let dossier: string;
afterEach(async () => {
  if (dossier) await rm(dossier, { recursive: true, force: true });
});
it('synchronise une note, son index et le journal sans doublon et respecte une modification manuelle', async () => {
  dossier = await mkdtemp(path.join(tmpdir(), 'autis-git-'));
  const origine = path.join(dossier, 'origine.git');
  const clone = path.join(dossier, 'cerveau');
  const git = async (...args: string[]) =>
    exec('git', args, {
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: 'Démo',
        GIT_AUTHOR_EMAIL: 'demo@example.test',
        GIT_COMMITTER_NAME: 'Démo',
        GIT_COMMITTER_EMAIL: 'demo@example.test',
      },
    });
  await git('init', '--bare', '--initial-branch=main', origine);
  await git('clone', origine, clone);
  await mkdir(path.join(clone, 'brain/inbox'), { recursive: true });
  await writeFile(path.join(clone, 'brain/inbox/index.md'), '# Inbox\n');
  await writeFile(path.join(clone, 'log.md'), '# Journal des changements\n');
  await git('-C', clone, 'add', '.');
  await git('-C', clone, 'commit', '-m', 'Initialisation fictive');
  await git('-C', clone, 'push', 'origin', 'main');
  const notes = new NotesAutis(path.join(dossier, 'notes'));
  const id = 'b7216363-b54c-48af-a312-144c96586684';
  await notes.sauver(id, 'Idée de démonstration', 'Une note fictive relue.', 0);
  await notes.envoyer(id, 1);
  const exporteur = new ExportCerveauAutis(clone);
  const chemin = await exporteur.envoyer(await notes.lire(id));
  await exporteur.envoyer(await notes.lire(id));
  await notes.modifier(id, (n) => ({ ...n!, envoi: { ...n!.envoi!, etat: 'envoye', chemin } }));
  expect((await readFile(path.join(clone, 'log.md'), 'utf8')).match(/Autis : note/g)).toHaveLength(
    1,
  );
  expect((await git('-C', clone, 'status', '--porcelain')).stdout).toBe('');
  expect((await git('--git-dir', origine, 'show', `main:${chemin}`)).stdout).toContain(
    'Une note fictive relue.',
  );
  await writeFile(
    path.join(clone, chemin),
    (await readFile(path.join(clone, chemin), 'utf8')).replace(
      'Une note fictive relue.',
      'Texte corrigé ailleurs.',
    ),
  );
  await git('-C', clone, 'add', chemin);
  await git('-C', clone, 'commit', '-m', 'Correction manuelle');
  await git('-C', clone, 'push', 'origin', 'main');
  await notes.sauver(id, 'Idée de démonstration', 'Version dans Autis', 1);
  await notes.envoyer(id, 2);
  await expect(exporteur.envoyer(await notes.lire(id))).rejects.toThrow('modifié ailleurs');
  expect(await readFile(path.join(clone, chemin), 'utf8')).toContain('Texte corrigé ailleurs.');
});

it('ramène les fiches poussées par un autre poste, sans jamais croiser un envoi', async () => {
  dossier = await mkdtemp(path.join(tmpdir(), 'autis-git-'));
  const origine = path.join(dossier, 'origine.git');
  const clone = path.join(dossier, 'cerveau');
  const poste = path.join(dossier, 'poste');
  const git = async (...args: string[]) =>
    exec('git', ['-c', 'user.name=Démo', '-c', 'user.email=demo@example.test', ...args]);
  await git('init', '--bare', '--initial-branch=main', origine);
  await git('clone', origine, clone);
  await mkdir(path.join(clone, 'brain/inbox'), { recursive: true });
  await writeFile(path.join(clone, 'brain/inbox/index.md'), '# Inbox\n');
  await writeFile(path.join(clone, 'log.md'), '# Journal des changements\n');
  await git('-C', clone, 'add', '.');
  await git('-C', clone, 'commit', '-m', 'Initialisation fictive');
  await git('-C', clone, 'push', 'origin', 'main');
  await git('clone', origine, poste);
  await writeFile(path.join(poste, 'brain/fiche.md'), 'Fiche fictive venue du poste.');
  await git('-C', poste, 'add', '.');
  await git('-C', poste, 'commit', '-m', 'Fiche fictive');
  await git('-C', poste, 'push', 'origin', 'main');
  const notes = new NotesAutis(path.join(dossier, 'notes'));
  const id = 'b7216363-b54c-48af-a312-144c96586684';
  await notes.sauver(id, 'Idée de démonstration', 'Une note fictive.', 0);
  await notes.envoyer(id, 1);
  const exporteur = new ExportCerveauAutis(clone);
  const fini: string[] = [];
  await Promise.all([
    exporteur.envoyer(await notes.lire(id)).then(() => fini.push('envoi')),
    exporteur.actualiser().then(() => fini.push('mise à jour')),
  ]);
  expect(fini).toEqual(['envoi', 'mise à jour']);
  expect(await readFile(path.join(clone, 'brain/fiche.md'), 'utf8')).toContain('venue du poste');
  // Une mise à jour refusée ne bloque pas les envois suivants.
  await git('-C', clone, 'remote', 'set-url', 'origin', path.join(dossier, 'absent.git'));
  await expect(exporteur.actualiser()).rejects.toThrow();
  await git('-C', clone, 'remote', 'set-url', 'origin', origine);
  await exporteur.actualiser();
  expect((await git('-C', clone, 'status', '--porcelain')).stdout).toBe('');
});
