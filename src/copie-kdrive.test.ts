import { execFile } from 'node:child_process';
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const run = promisify(execFile);
const SCRIPT = path.resolve('scripts/copie-kdrive.sh');

// Remplace rclone, absent de la CI : copie de vrais dossiers, sans réseau.
const FAUX_RCLONE = `#!/bin/sh
commande=$1; source=$2; cible=$3
[ "\${PANNE:-}" = "$commande" ] && { echo "jeton refusé" >&2; exit 1; }
case "$commande" in
  lsf) cd "$source" && find . -type f ;;
  sync) mkdir -p "$cible" && cp -R "$source/." "$cible/" ;;
  check) : ;;
esac
`;

describe('copie-kdrive.sh', () => {
  let racine: string;
  let stockage: string;
  let kdrive: string;

  const copier = (env: Record<string, string> = {}) =>
    run('sh', [SCRIPT], {
      env: {
        PATH: `${path.join(racine, 'bin')}:${process.env.PATH}`,
        COPIE_STOCKAGE: stockage,
        COPIE_DISTANT: `${kdrive}/`,
        ...env,
      },
    });
  const etat = async () =>
    JSON.parse(await readFile(path.join(stockage, 'etat-copie-kdrive.json'), 'utf8')) as {
      ok: boolean;
      derniereReussiteAt: string | null;
      erreur: string | null;
    };

  beforeEach(async () => {
    racine = await mkdtemp(path.join(tmpdir(), 'copie-kdrive-'));
    stockage = path.join(racine, 'stockage');
    kdrive = path.join(racine, 'kdrive');
    await mkdir(path.join(racine, 'bin'));
    await mkdir(path.join(stockage, 'second-cerveau'), { recursive: true });
    await mkdir(kdrive);
    await writeFile(path.join(racine, 'bin/rclone'), FAUX_RCLONE);
    await chmod(path.join(racine, 'bin/rclone'), 0o755);
    await writeFile(path.join(stockage, 'second-cerveau/index.md'), 'notes');
    await writeFile(path.join(kdrive, 'devis.docx'), 'exemple');
  });
  afterEach(async () => {
    await rm(racine, { recursive: true, force: true });
  });

  it('copie kDrive sur le serveur, le second cerveau dans kDrive, et note la réussite', async () => {
    await copier();
    expect(await readFile(path.join(stockage, 'kdrive/devis.docx'), 'utf8')).toBe('exemple');
    expect(await readFile(path.join(kdrive, 'Second cerveau (copie)/index.md'), 'utf8')).toBe(
      'notes',
    );
    const e = await etat();
    expect(e.ok).toBe(true);
    expect(e.erreur).toBeNull();
    expect(Date.now() - Date.parse(e.derniereReussiteAt ?? '')).toBeLessThan(60_000);
  });

  it('note l’échec sans perdre la date de la dernière réussite', async () => {
    await copier();
    const { derniereReussiteAt } = await etat();
    await expect(copier({ PANNE: 'check' })).rejects.toThrow();
    expect(await etat()).toEqual({
      ok: false,
      derniereReussiteAt,
      erreur: 'La copie des fichiers de kDrive ne correspond pas à l’original.',
    });
  });

  it('ne touche pas à la copie quand kDrive paraît vide', async () => {
    await copier();
    await rm(kdrive, { recursive: true });
    await mkdir(kdrive);
    await rm(path.join(stockage, 'second-cerveau/index.md'));
    await expect(copier()).rejects.toThrow();
    expect((await etat()).erreur).toBe('kDrive paraît vide : copie arrêtée par prudence.');
    expect(await readFile(path.join(stockage, 'kdrive/devis.docx'), 'utf8')).toBe('exemple');
  });

  it('ne vide pas le second cerveau de kDrive quand le dossier du serveur est vide', async () => {
    await copier();
    await rm(path.join(stockage, 'second-cerveau/index.md'));
    await copier();
    expect(await readFile(path.join(kdrive, 'Second cerveau (copie)/index.md'), 'utf8')).toBe(
      'notes',
    );
  });
});
