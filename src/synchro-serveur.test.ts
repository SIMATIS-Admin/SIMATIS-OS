import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const run = promisify(execFile);
const SCRIPT = path.resolve('scripts/synchro-serveur.sh');
const ANCIEN = new Date(Date.now() - 10 * 60 * 1000);

describe('synchro-serveur.sh', () => {
  let poste: string;
  let serveur: string;

  const synchro = () =>
    run('sh', [SCRIPT], {
      cwd: poste,
      env: {
        PATH: process.env.PATH,
        SYNCHRO_DESTINATION: serveur,
        SUPPORTS_HOTE: path.join(poste, 'supports'),
      },
    });

  async function support(nom: string, contenu: string, date = ANCIEN) {
    const dossier = path.join(poste, 'supports', nom);
    await mkdir(dossier, { recursive: true });
    await writeFile(path.join(dossier, 'index.html'), contenu);
    await utimes(path.join(dossier, 'index.html'), date, date);
  }

  const surServeur = (nom: string) =>
    readFile(path.join(serveur, 'private/supports', nom, 'index.html'), 'utf8');

  beforeEach(async () => {
    poste = await mkdtemp(path.join(tmpdir(), 'synchro-poste-'));
    serveur = await mkdtemp(path.join(tmpdir(), 'synchro-serveur-'));
    await mkdir(path.join(serveur, 'private/supports'), { recursive: true });
    await mkdir(path.join(serveur, 'secrets'), { recursive: true });
  });
  afterEach(async () => {
    await rm(poste, { recursive: true, force: true });
    await rm(serveur, { recursive: true, force: true });
  });

  it('envoie un support fini et garde la copie du poste', async () => {
    await support('restitution-exemple', 'v1');
    await synchro();
    expect(await surServeur('restitution-exemple')).toBe('v1');
    expect(
      await readFile(path.join(poste, 'supports/restitution-exemple/index.html'), 'utf8'),
    ).toBe('v1');
  });

  it('attend qu’un support en cours d’écriture soit fini', async () => {
    await support('en-cours', 'brouillon', new Date());
    await synchro();
    await expect(stat(path.join(serveur, 'private/supports/en-cours'))).rejects.toThrow();
  });

  it('ne renvoie pas un support que l’OS a supprimé, mais renvoie un support régénéré', async () => {
    await support('restitution-exemple', 'v1');
    await synchro();
    await rm(path.join(serveur, 'private/supports/restitution-exemple'), { recursive: true });
    await synchro();
    await expect(
      stat(path.join(serveur, 'private/supports/restitution-exemple')),
    ).rejects.toThrow();

    const plusTard = new Date(Date.now() - 5 * 60 * 1000);
    await support('restitution-exemple', 'v2', plusTard);
    await utimes(path.join(poste, 'supports/restitution-exemple/.envoye-serveur'), ANCIEN, ANCIEN);
    await synchro();
    expect(await surServeur('restitution-exemple')).toBe('v2');
  });

  it('recopie les limites IA à chaque passage', async () => {
    await mkdir(path.join(poste, 'secrets'));
    await writeFile(path.join(poste, 'secrets/ia-limites.json'), '{"claude":1}');
    await synchro();
    expect(await readFile(path.join(serveur, 'secrets/ia-limites.json'), 'utf8')).toBe(
      '{"claude":1}',
    );
  });

  describe('second cerveau', () => {
    let cerveau: string;
    let copie: string;
    const git = (...args: string[]) =>
      run('git', ['-C', cerveau, '-c', 'user.name=Test', '-c', 'user.email=t@exemple.fr', ...args]);
    const synchroCerveau = () =>
      run('sh', [SCRIPT], {
        cwd: poste,
        env: {
          PATH: process.env.PATH,
          SYNCHRO_DESTINATION: serveur,
          SECOND_CERVEAU_DIR: cerveau,
          SYNCHRO_CERVEAU: copie,
        },
      });

    beforeEach(async () => {
      cerveau = path.join(poste, 'Second Cerveau');
      copie = path.join(serveur, 'second-cerveau');
      await mkdir(cerveau);
      await mkdir(copie);
      await run('git', ['init', '-q', cerveau]);
      await writeFile(path.join(cerveau, 'index.md'), 'v1');
      await writeFile(path.join(cerveau, 'ancienne note.md'), 'à retirer');
      await git('add', '.');
      await git('commit', '-qm', 'notes');
    });

    it('envoie les notes enregistrées, jamais le brouillon ni le dossier git', async () => {
      await writeFile(path.join(cerveau, 'brouillon.md'), 'en cours');
      await synchroCerveau();
      expect((await readdir(copie)).sort()).toEqual(['ancienne note.md', 'index.md']);
    });

    it('suit les modifications et les retraits, sans réécrire les notes inchangées', async () => {
      await synchroCerveau();
      await utimes(path.join(copie, 'index.md'), ANCIEN, ANCIEN);
      await git('rm', '-q', 'ancienne note.md');
      await writeFile(path.join(cerveau, 'nouvelle.md'), 'v1');
      await git('add', 'nouvelle.md');
      await git('commit', '-qm', 'suite');
      await synchroCerveau();
      expect((await readdir(copie)).sort()).toEqual(['index.md', 'nouvelle.md']);
      expect((await stat(path.join(copie, 'index.md'))).mtimeMs).toBe(ANCIEN.getTime());
    });
  });
});
