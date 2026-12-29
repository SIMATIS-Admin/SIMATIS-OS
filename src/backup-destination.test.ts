import { execFile } from 'node:child_process';
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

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

// Lance la vraie boucle avec un faux backup.sh ; le faux sleep note l'attente et arrête la boucle
// à l'attente normale d'une heure, pour distinguer « continue » de « s'arrête d'elle-même ».
async function lancerBoucle(dir: string, extra: Record<string, string>) {
  const journal = path.join(dir, 'boucle.log');
  await writeFile(journal, '');
  const faux = {
    'backup.sh': `echo backup >> "${journal}"\nexit 1`,
    sleep: `echo "sleep $1" >> "${journal}"\n[ "$1" = 3600 ] && kill $PPID\nexit 0`,
  };
  for (const [nom, corps] of Object.entries(faux)) {
    await writeFile(path.join(dir, nom), `#!/bin/sh\n${corps}\n`);
    await chmod(path.join(dir, nom), 0o755);
  }
  const boucle = (await readFile('backup/loop.sh', 'utf8')).replaceAll(
    '/usr/local/bin/',
    'backup/',
  );
  const code = await run('sh', ['-c', boucle], {
    timeout: 10_000,
    env: {
      PATH: `${dir}:/usr/bin:/bin`,
      POSTGRES_PASSWORD: 'test',
      RESTIC_REPOSITORY: path.join(dir, 'restic-depot'),
      RESTIC_PASSWORD: 'test',
      STATUS_DIR: path.join(dir, 'status'),
      ...extra,
    },
  }).then(
    () => 0,
    (e: unknown) => (e as { code: number | null }).code,
  );
  return { code, appels: (await readFile(journal, 'utf8')).trim().split('\n') };
}

describe('boucle de sauvegarde quand le NAS est monté après le conteneur', () => {
  let dir: string;
  const nas = { SAUVEGARDE_HOTE: '/mnt/sauvegardes-os' };

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'simatis-boucle-'));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('s’arrête en échec si le dépôt du NAS est absent, pour que Docker refasse le montage', async () => {
    const { code, appels } = await lancerBoucle(dir, nas);
    expect(code).toBe(1);
    // La sauvegarde due est quand même tentée : c'est elle qui signale l'échec sur /health.
    expect(appels).toEqual(['sleep 60', 'backup']);
  });

  it('continue si le dépôt du NAS est là, même quand une sauvegarde échoue', async () => {
    await mkdir(path.join(dir, 'restic-depot'));
    await writeFile(path.join(dir, 'restic-depot', 'config'), '');
    const { appels } = await lancerBoucle(dir, nas);
    expect(appels).toEqual(['backup', 'sleep 3600']);
  });

  it('continue sans NAS (volume local) : le dépôt sera créé par la sauvegarde', async () => {
    const { appels } = await lancerBoucle(dir, {});
    expect(appels).toEqual(['backup', 'sleep 3600']);
  });

  it('continue avec un dépôt distant : le dossier de l’hôte ne sert pas', async () => {
    const { appels } = await lancerBoucle(dir, {
      ...nas,
      RESTIC_REPOSITORY: 's3:https://exemple/depot',
    });
    expect(appels).toEqual(['backup', 'sleep 3600']);
  });
});

describe('durée de garde des sauvegardes', () => {
  it('ne dépend pas des dossiers sauvegardés : un dossier de plus n’en laisse aucune à vie', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'simatis-garde-'));
    try {
      const journal = await fauxRestic(dir);
      await writeFile(path.join(dir, 'pg_dump'), '#!/bin/sh\nexit 0\n');
      await chmod(path.join(dir, 'pg_dump'), 0o755);
      const script = (await readFile('backup/backup.sh', 'utf8')).replaceAll(
        '/usr/local/bin/',
        'backup/',
      );
      await run('sh', ['-c', script], {
        env: {
          PATH: `${dir}:/usr/bin:/bin`,
          POSTGRES_PASSWORD: 'test',
          RESTIC_REPOSITORY: '/backups/restic',
          RESTIC_PASSWORD: 'test',
          STATUS_DIR: path.join(dir, 'status'),
        },
      });
      const oubli = (await readFile(journal, 'utf8')).split('\n').find((l) => /^forget/.test(l));
      expect(oubli).toContain('--group-by host,tags');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
