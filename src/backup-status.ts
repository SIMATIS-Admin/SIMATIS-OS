import { readFile } from 'node:fs/promises';
import { z } from 'zod';

export type BackupStatus = {
  lastBackupAt: string | null;
  lastRestoreTestAt: string | null;
  backupOk: boolean | null;
  backupError: string | null;
};

const fileSchema = z.object({
  lastBackupAt: z.string().nullable(),
  lastRestoreTestAt: z.string().nullable(),
  ok: z.boolean(),
  lastError: z.string().nullable().optional(),
});

const UNKNOWN: BackupStatus = {
  lastBackupAt: null,
  lastRestoreTestAt: null,
  backupOk: null,
  backupError: null,
};

// Written by the backup container (backup/common.sh). Never throws: /health must always answer.
export async function readBackupStatus(file: string): Promise<BackupStatus> {
  try {
    const parsed = fileSchema.safeParse(JSON.parse(await readFile(file, 'utf8')));
    if (!parsed.success) return UNKNOWN;
    return {
      lastBackupAt: parsed.data.lastBackupAt,
      lastRestoreTestAt: parsed.data.lastRestoreTestAt,
      backupOk: parsed.data.ok,
      backupError: parsed.data.lastError ?? null,
    };
  } catch {
    return UNKNOWN;
  }
}

export type CopieFichiers = {
  ok: boolean;
  derniereReussiteAt: string | null;
  erreur: string | null;
};

const copieSchema = z.object({
  ok: z.boolean(),
  derniereReussiteAt: z.string().nullable(),
  erreur: z.string().nullable(),
});

// Written on the server by scripts/copie-kdrive.sh. Null when that copy is not installed.
export async function readCopieFichiers(file: string): Promise<CopieFichiers | null> {
  try {
    return copieSchema.safeParse(JSON.parse(await readFile(file, 'utf8'))).data ?? null;
  } catch {
    return null;
  }
}
