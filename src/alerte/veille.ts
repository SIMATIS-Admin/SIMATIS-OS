// Veille lancée par launchd sur le poste (fr.simatis.alerte-os, toutes les 5 minutes) :
// interroge /health de l'OS hébergé et montre une notification macOS quand il faut agir.
import { execFile } from 'node:child_process';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import type { CopieFichiers } from '../backup-status.js';
import { decider, type Etat, type Notification, type Sante } from './decider.js';

type Fetch = typeof fetch;

// Page de test de connexion d'Apple : répond dès que le poste a internet.
const TEST_INTERNET = 'https://captive.apple.com/hotspot-detect.html';

export async function lireSante(
  urlOs: string,
  f: Fetch = fetch,
  testInternet = TEST_INTERNET,
): Promise<Sante> {
  try {
    const r = await f(new URL('/health', urlOs), { signal: AbortSignal.timeout(10_000) });
    if (!r.ok) throw new Error(`statut ${r.status}`);
    const d = (await r.json()) as {
      backupOk?: boolean;
      lastBackupAt?: string | null;
      backupError?: string | null;
      copieFichiers?: CopieFichiers;
    };
    return {
      joignable: true,
      backupOk: d.backupOk === true,
      lastBackupAt: d.lastBackupAt ?? null,
      backupError: d.backupError ?? null,
      copieFichiers: d.copieFichiers ?? null,
    };
  } catch {
    const internet = await f(testInternet, { signal: AbortSignal.timeout(10_000) }).then(
      (r) => r.ok,
      () => false,
    );
    return { joignable: false, internet };
  }
}

async function lireEtat(fichier: string): Promise<Etat> {
  try {
    return JSON.parse(await readFile(fichier, 'utf8')) as Etat;
  } catch {
    return {};
  }
}

async function ecrireEtat(fichier: string, etat: Etat) {
  await mkdir(path.dirname(fichier), { recursive: true });
  await writeFile(`${fichier}.tmp`, JSON.stringify(etat));
  await rename(`${fichier}.tmp`, fichier);
}

// Texte passé en arguments, jamais dans le script : aucune injection possible.
function notifier(n: Notification): Promise<void> {
  return new Promise((ok) => {
    execFile(
      'osascript',
      [
        '-e',
        'on run argv',
        '-e',
        'display notification (item 1 of argv) with title (item 2 of argv) sound name "Basso"',
        '-e',
        'end run',
        n.message,
        n.titre,
      ],
      () => ok(),
    );
  });
}

async function main() {
  const urlOs = process.env.SIMATIS_URL ?? 'http://127.0.0.1:4300';
  const fichier =
    process.env.ALERTE_ETAT ??
    path.join(homedir(), 'Library/Application Support/SIMATIS OS/alerte-os.json');
  const sante = await lireSante(urlOs);
  const { etat, notifications } = decider(await lireEtat(fichier), sante, Date.now());
  for (const n of notifications) {
    console.log(`${new Date().toISOString()} ${n.titre} : ${n.message}`);
    await notifier(n);
  }
  await ecrireEtat(fichier, etat);
}

if (process.argv[1] && import.meta.url.endsWith(path.basename(process.argv[1]))) {
  await main();
}
