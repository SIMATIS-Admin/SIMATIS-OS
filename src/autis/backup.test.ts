import { afterEach, expect, it } from 'vitest';
import { mkdtemp, mkdir, writeFile, rm, readFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { tmpdir } from 'node:os';
import path from 'node:path';
const exec = promisify(execFile);
let dossier: string;
afterEach(async () => {
  if (dossier) await rm(dossier, { recursive: true, force: true });
});
it('sauvegarde et vérifie textes et sons sans modifier les originaux, puis détecte une restauration tronquée', async () => {
  dossier = await mkdtemp(path.join(tmpdir(), 'autis-backup-'));
  const source = path.join(dossier, 'source');
  const copie = path.join(dossier, 'copie');
  await mkdir(path.join(source, 'notes'), { recursive: true });
  await mkdir(path.join(source, 'audio/demo'), { recursive: true });
  await writeFile(
    path.join(source, 'notes/demo.json'),
    JSON.stringify({ titre: 'Démonstration', morceaux: [{ rang: 0 }] }),
  );
  await writeFile(path.join(source, 'audio/demo/0.audio'), 'Son fictif');
  await writeFile(path.join(source, 'dossiers.json'), '{"revision":1,"dossiers":[]}');
  await writeFile(
    path.join(source, 'reglages-relecture.json'),
    '{"fournisseur":"anthropic","cles":{"anthropic":"fictive"}}',
    { mode: 0o600 },
  );
  await writeFile(
    path.join(source, 'reglages-scribe.json'),
    '{"revision":1,"cles":{"mistral":"fictive"}}',
    { mode: 0o600 },
  );
  const run = (commande: string) =>
    exec('sh', ['-c', `. backup/autis.sh; ${commande}`, 'sh', source, copie]);
  // macOS fournit shasum ; la production Linux fournit sha256sum.
  const outils = path.join(dossier, 'bin');
  await mkdir(outils);
  await writeFile(path.join(outils, 'sha256sum'), '#!/bin/sh\nexec shasum -a 256 "$@"\n', {
    mode: 0o755,
  });
  await mkdir(path.join(source, 'suppressions'));
  await writeFile(path.join(source, 'suppressions/abcd-1234.json'), '{"id":"abcd-1234"}');
  await writeFile(path.join(source, 'notes/abcd-1234.json'), '{"texte":"Supprimé"}');
  const ancienPath = process.env.PATH;
  process.env.PATH = `${outils}:${ancienPath}`;
  try {
    await run('copier_autis "$1" "$2" && verifier_autis "$2"');
    expect(await readFile(path.join(copie, 'autis/audio/demo/0.audio'), 'utf8')).toBe('Son fictif');
    expect(await readFile(path.join(copie, 'autis/dossiers.json'), 'utf8')).toContain(
      '"revision":1',
    );
    expect(await readFile(path.join(copie, 'autis/reglages-relecture.json'), 'utf8')).toContain(
      'anthropic',
    );
    expect(await readFile(path.join(copie, 'autis/reglages-scribe.json'), 'utf8')).toContain(
      'mistral',
    );
    expect(await readFile(path.join(copie, 'autis/suppressions/abcd-1234.json'), 'utf8')).toContain(
      'abcd-1234',
    );
    await expect(readFile(path.join(copie, 'autis/notes/abcd-1234.json'))).rejects.toMatchObject({
      code: 'ENOENT',
    });
    await writeFile(path.join(copie, 'autis/audio/demo/0.audio'), 'Tronqué');
    await expect(run('verifier_autis "$2"')).rejects.toBeDefined();
    expect(await readFile(path.join(source, 'audio/demo/0.audio'), 'utf8')).toBe('Son fictif');
  } finally {
    process.env.PATH = ancienPath;
  }
});
