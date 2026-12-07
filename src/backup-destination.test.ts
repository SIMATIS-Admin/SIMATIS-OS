import { execFile } from 'node:child_process';
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const run = promisify(execFile);

// Faux restic : « cat config » échoue (dépôt introuvable) et chaque appel est noté dans un journal.
async function fauxRestic(dir: string): Promise<string> {
  const journal = path.join(dir, 'appels.log');
  await writeFile(
    path.join(dir, 'restic'),
    `#!/bin/sh\necho "$*" >> "${journal}"\n[ "$1" = "cat" ] && exit 1\nexit 0\n`,
  );
  await chmod(path.join(dir, 'restic'), 0o755);
  return journal;
}

async function ensureRepository(dir: string, extra: Record<string, string>) {
  return run('sh', ['-c', '. backup/common.sh; ensure_repository'], {
    env: {
      PATH: `${dir}:/usr/bin:/bin`,
      POSTGRES_PASSWORD: 'test',
      RESTIC_REPOSITORY: '/backups/restic',
      RESTIC_PASSWORD: 'test',
      ...extra,
    },
  });
}

describe('destination de la sauvegarde', () => {
  let dir: string;

  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'simatis-destination-'));
  });
  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('crée le dépôt local s’il manque (comportement par défaut)', async () => {
    const journal = await fauxRestic(dir);
    await ensureRepository(dir, {});
    expect(await readFile(journal, 'utf8')).toContain('init');
  });

  it('refuse de créer un dépôt dans le dossier du NAS s’il est introuvable', async () => {
    const journal = await fauxRestic(dir);
    await rm(journal, { force: true });
    const echec = await ensureRepository(dir, { SAUVEGARDE_HOTE: '/Volumes/SauvegardesOS' }).then(
      () => null,
      (e: unknown) => e as { stderr: string },
    );
    expect(echec?.stderr).toContain('NAS non monté');
    expect(await readFile(journal, 'utf8')).not.toContain('init');
  });

  it('monte le dossier du NAS à la place du volume local quand SAUVEGARDE_HOTE est défini', async () => {
    const exemple = await readFile('.env.example', 'utf8');
    const compose = await readFile('compose.yaml', 'utf8');
    expect(exemple).toMatch(/^SAUVEGARDE_HOTE=$/m);
    expect(compose).toContain('- ${SAUVEGARDE_HOTE:-backup-local}:/backups');
    expect(compose).toContain('SAUVEGARDE_HOTE: ${SAUVEGARDE_HOTE:-}');
  });
});
