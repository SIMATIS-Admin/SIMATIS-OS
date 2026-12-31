import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '../../test/database.js';
import { createDb, type Database } from '../db.js';
import { runMigrations } from '../migrate.js';

const DRIZZLE = fileURLToPath(new URL('../../drizzle', import.meta.url));

describe('Migration 0165 : sections des libellés', () => {
  let testDb: TestDatabase;
  let db: Database;
  let pool: pg.Pool;
  let avant: string;

  beforeAll(async () => {
    testDb = await createTestDatabase();
    ({ db, pool } = createDb(testDb.url));
    avant = await mkdtemp(path.join(tmpdir(), 'simatis-migrations-'));
    await cp(DRIZZLE, avant, { recursive: true });
    const chemin = path.join(avant, 'meta', '_journal.json');
    const journal = JSON.parse(await readFile(chemin, 'utf8')) as { entries: { tag: string }[] };
    journal.entries = journal.entries.filter((e) => e.tag < '0165');
    await writeFile(chemin, JSON.stringify(journal));
  });
  afterAll(async () => {
    await pool.end();
    await testDb.drop();
    await rm(avant, { recursive: true, force: true });
  });

  it('laisse sous « Clients » les libellés reliés, et le reste sous « Autres »', async () => {
    await migrate(db, { migrationsFolder: avant });
    const cree = async (sql: string, valeurs: unknown[]) =>
      (await pool.query<{ id: string }>(`${sql} returning id`, valeurs)).rows[0]!.id;
    const instance = await cree(
      "insert into instances (slug, nom, type) values ('m', 'M', 'propre')",
      [],
    );
    const acme = await cree('insert into entreprises (instance_id, nom) values ($1, $2)', [
      instance,
      'Acme',
    ]);
    const boite = await cree('insert into mail_boites (instance_id, adresse) values ($1, $2)', [
      instance,
      'moi@exemple.example',
    ]);
    for (const [nom, entreprise] of [
      ['Acme', acme],
      ['Presse', null],
    ])
      await cree(
        'insert into mail_libelles (instance_id, boite_id, cle, nom, entreprise_id) values ($1, $2, $3, $3, $4)',
        [instance, boite, nom, entreprise],
      );

    await runMigrations(db);

    const { rows: sections } = await pool.query(
      'select nom, role, pliee from mail_sections where instance_id = $1 order by ordre',
      [instance],
    );
    expect(sections).toEqual([
      { nom: 'Clients', role: 'clients', pliee: false },
      { nom: 'Autres', role: 'autres', pliee: false },
      { nom: 'Archives', role: 'archives', pliee: true },
    ]);
    const { rows: libelles } = await pool.query(
      `select l.nom, s.nom as section from mail_libelles l
        left join mail_sections s on s.id = l.section_id order by l.nom`,
    );
    expect(libelles).toEqual([
      { nom: 'Acme', section: 'Clients' },
      { nom: 'Presse', section: null },
    ]);
  });
});
