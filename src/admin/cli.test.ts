import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { messageFictif } from '../../test/message-fictif.js';
import { contacts, entreprises } from '../crm/schema.js';
import { withInstance } from '../db/context.js';
import { getInstanceBySlug } from '../instances/service.js';
import { rangerMessages } from '../messages/copie.js';
import { boiteDe, creerBoite } from '../messages/passage.js';
import { runCommand } from './cli.js';

describe('admin CLI and instance lifecycle', () => {
  let t: TestApp;
  let lines: string[];

  const run = async (...argv: string[]) => {
    lines = [];
    return runCommand(argv, { db: t.owner.db, out: (line) => lines.push(line) });
  };
  const count = async (sql: string, ...params: unknown[]) =>
    (await t.owner.pool.query<{ n: number }>(sql, params)).rows[0]?.n;

  beforeAll(async () => {
    t = await setupTestApp();
  });

  afterAll(async () => {
    await t.drop();
  });

  it('creates an instance, logs it, and lists it', async () => {
    expect(
      await run('instance:create', '--slug', 'alpha', '--nom', 'Alpha', '--type', 'mandat'),
    ).toBe(0);
    expect(
      await run('instance:create', '--slug', 'beta', '--nom', 'Beta', '--type', 'mandat'),
    ).toBe(0);
    expect(await run('instance:list')).toBe(0);
    expect(lines.join('\n')).toMatch(/alpha\s+mandat\s+actif\s+Alpha/);
    expect(
      await count(
        "select count(*)::int as n from journal j join instances i on i.id = j.instance_id where i.slug = 'alpha'",
      ),
    ).toBe(1);
  });

  it('creates a mandate in closing and changes its phase', async () => {
    expect(
      await run(
        'instance:create',
        '--slug',
        'gamma',
        '--nom',
        'Gamma',
        '--type',
        'mandat',
        '--phase',
        'closing',
      ),
    ).toBe(0);
    expect((await getInstanceBySlug(t.owner.db, 'gamma'))?.config.phase).toBe('closing');
    expect(await run('instance:phase', '--slug', 'gamma', '--phase', 'en_cours')).toBe(0);
    expect((await getInstanceBySlug(t.owner.db, 'gamma'))?.config.phase).toBe('en_cours');
    expect(await run('instance:phase', '--slug', 'gamma', '--phase', 'signe')).toBe(1);
    expect(
      await run(
        'instance:create',
        '--slug',
        'delta',
        '--nom',
        'D',
        '--type',
        'prospect',
        '--phase',
        'closing',
      ),
    ).toBe(1);
  });

  it('rejects an invalid slug or type', async () => {
    expect(
      await run('instance:create', '--slug', 'Pas Bon', '--nom', 'X', '--type', 'mandat'),
    ).toBe(1);
    expect(await run('instance:create', '--slug', 'ok', '--nom', 'X', '--type', 'client')).toBe(1);
    expect(lines.join('\n')).toMatch(/Type invalide/);
  });

  it('purges only the business data of one instance, keeps its journal, and archives it', async () => {
    const ids = await t.owner.pool.query<{ id: string; slug: string }>(
      "select id, slug from instances where slug in ('alpha', 'beta')",
    );
    for (const { id } of ids.rows) {
      const [e] = await t.owner.db
        .insert(entreprises)
        .values({ instanceId: id, nom: 'Entreprise' })
        .returning({ id: entreprises.id });
      await t.owner.db
        .insert(contacts)
        .values({ instanceId: id, entrepriseId: e?.id, nom: 'Contact' });
    }

    expect(await run('instance:purge', '--slug', 'alpha')).toBe(1);
    expect(lines.join('\n')).toMatch(/--confirmer/);
    expect(await run('instance:purge', '--slug', 'alpha', '--confirmer')).toBe(0);

    const bySlug = (table: string, slug: string) =>
      count(
        `select count(*)::int as n from ${table} x join instances i on i.id = x.instance_id where i.slug = $1`,
        slug,
      );
    expect(await bySlug('entreprises', 'alpha')).toBe(0);
    expect(await bySlug('contacts', 'alpha')).toBe(0);
    expect(await bySlug('entreprises', 'beta')).toBe(1);
    expect(await bySlug('contacts', 'beta')).toBe(1);
    expect(await bySlug('journal', 'alpha')).toBe(2);
    expect(
      await count(
        "select count(*)::int as n from instances where slug = 'alpha' and statut = 'archive'",
      ),
    ).toBe(1);
  });

  it('purges the kept mail files of this instance only', async () => {
    const dossier = await mkdtemp(path.join(tmpdir(), 'mails-'));
    const boites: string[] = [];
    for (const slug of ['delta', 'epsilon']) {
      await run('instance:create', '--slug', slug, '--nom', slug, '--type', 'mandat');
      const instance = (await getInstanceBySlug(t.owner.db, slug))!;
      await creerBoite(t.app.db, instance, `${slug}@exemple.example`);
      const boite = await withInstance(t.app.db, instance.id, async (tx) => {
        const b = (await boiteDe(tx))!;
        await rangerMessages(tx, b, [messageFictif(`m-${slug}`)], new Date());
        return b.id;
      });
      boites.push(boite);
      await mkdir(path.join(dossier, boite, 'ab'), { recursive: true });
      await writeFile(path.join(dossier, boite, 'ab', 'mail.eml.gz'), 'fictif');
    }
    await t.owner.pool.query('update mail_messages set original_at = now()');
    const purge = ['instance:purge', '--slug', 'delta', '--confirmer'];
    // Without the folder, the files would silently stay behind.
    expect(await run(...purge)).toBe(1);
    expect(lines.join('\n')).toMatch(/MAILS_DIR/);
    lines = [];
    const out = (line: string) => lines.push(line);
    expect(await runCommand(purge, { db: t.owner.db, out, dossierMails: dossier })).toBe(0);
    expect(await readdir(dossier)).toEqual([boites[1]]);
    await rm(dossier, { recursive: true });
  });

  it('prints usage and fails on an unknown command', async () => {
    expect(await run('instance:explode')).toBe(1);
    expect(lines.join('\n')).toMatch(/instance:create/);
  });

  it('opens and closes the per-instance real-write lock, never for a prospect', async () => {
    expect(await run('instance:ecritures', '--slug', 'beta', '--on')).toBe(0);
    expect(lines.join('\n')).toMatch(
      /autorisées pour beta \(effectives seulement avec REAL_WRITES=on\)/,
    );
    const { rows } = await t.owner.pool.query<{ on: boolean }>(
      "select (config->>'ecrituresReelles')::boolean as on from instances where slug = 'beta'",
    );
    expect(rows[0]?.on).toBe(true);
    expect(await run('instance:ecritures', '--slug', 'beta', '--off')).toBe(0);
    expect(await run('instance:ecritures', '--slug', 'beta')).toBe(1);

    expect(
      await run('instance:create', '--slug', 'demo-x', '--nom', 'Démo', '--type', 'prospect'),
    ).toBe(0);
    expect(await run('instance:ecritures', '--slug', 'demo-x', '--on')).toBe(1);
    expect(lines.join('\n')).toMatch(/démo/);
  });

  it('turns an instance brick on and off', async () => {
    expect(await run('instance:module', '--slug', 'beta', '--module', 'site-web', '--on')).toBe(0);
    expect(await run('instance:module', '--slug', 'beta', '--module', 'site-web', '--on')).toBe(0);
    expect(lines.join('\n')).toMatch(/beta : modules site-web/);
    const modules = async () =>
      (
        await t.owner.pool.query<{ m: string[] }>(
          "select config->'modules' as m from instances where slug = 'beta'",
        )
      ).rows[0]?.m;
    expect(await modules()).toEqual(['site-web']);
    expect(await run('instance:module', '--slug', 'beta', '--module', 'site-web', '--off')).toBe(0);
    expect(await modules()).toEqual([]);
    expect(await run('instance:module', '--slug', 'beta', '--module', 'site-web')).toBe(1);
    expect(await run('instance:module', '--slug', 'beta', '--module', 'Site Web', '--on')).toBe(1);
  });
});
