import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { buildApp } from '../app.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { createInstance } from '../instances/service.js';
import { deposerSujet } from './depot.js';

describe('Inbox : actions en lot (API)', () => {
  let t: TestApp;
  let secretsDir: string;
  let app: ReturnType<typeof buildApp>;
  let i: Instance;
  let n = 0;

  const deposer = async () =>
    withInstance(
      t.app.db,
      i.id,
      async (tx) =>
        (
          await deposerSujet(tx, {
            type: 'mail_a_repondre',
            titre: `Sujet fictif ${++n}`,
            origine: 'messagerie',
            source: 'routine',
            sourceId: `cle-${n}`,
          })
        ).id,
    );
  const post = (payload: unknown, slug = 'lot-api') =>
    app.inject({ method: 'POST', url: `/api/i/${slug}/inbox/lot`, payload: payload as object });

  beforeAll(async () => {
    t = await setupTestApp();
    secretsDir = await mkdtemp(path.join(tmpdir(), 'simatis-lot-'));
    app = buildApp({
      pool: t.app.pool,
      db: t.app.db,
      version: 'test',
      secretsDir,
      realWrites: false,
    });
    i = await createInstance(t.owner.db, { slug: 'lot-api', nom: 'Lot', type: 'mandat' });
  });
  afterAll(async () => {
    await rm(secretsDir, { recursive: true, force: true });
    await t.drop();
  });

  it('classe un lot sans suite puis le remet à traiter', async () => {
    const ids = [await deposer(), await deposer()];
    const r = await post({ ids, action: 'sans_suite' });
    expect(r.statusCode).toBe(200);
    expect(r.json<{ faits: string[] }>().faits.sort()).toEqual([...ids].sort());
    const classes = await app.inject({
      method: 'GET',
      url: '/api/i/lot-api/inbox?filtre=sans_suite',
    });
    expect(
      classes
        .json<{ id: string }[]>()
        .map((s) => s.id)
        .sort(),
    ).toEqual([...ids].sort());
    const retour = await post({ ids: [ids[0]], action: 'a_traiter' });
    expect(retour.json()).toEqual({ faits: [ids[0]], refuses: [] });
  });

  it('change priorité et échéance', async () => {
    const id = await deposer();
    const r = await post({
      ids: [id],
      action: 'modifier',
      priorite: 4,
      echeance: '2027-01-15T09:00:00.000Z',
    });
    expect(r.json()).toEqual({ faits: [id], refuses: [] });
    const liste = await app.inject({ method: 'GET', url: '/api/i/lot-api/inbox' });
    expect(liste.json<{ id: string }[]>().find((s) => s.id === id)).toMatchObject({
      priorite: 4,
      echeance: '2027-01-15T09:00:00.000Z',
    });
  });

  it('refuse un lot mal formé', async () => {
    const id = await deposer();
    const trop = Array.from({ length: 201 }, () => id);
    for (const corps of [
      { ids: [], action: 'traite' },
      { ids: trop, action: 'traite' },
      { ids: ['pas-un-uuid'], action: 'traite' },
      { ids: [id], action: 'supprimer' },
      { ids: [id], action: 'modifier' },
      { ids: [id], action: 'modifier', priorite: 6 },
      { ids: [id], action: 'traite', priorite: 2 },
      { ids: [id], action: 'traite', autre: true },
    ]) {
      const r = await post(corps);
      expect(r.statusCode, JSON.stringify(corps).slice(0, 60)).toBe(400);
      expect(r.json()).toEqual({ error: 'Lot invalide' });
    }
  });

  it('répond 404 pour un espace inconnu', async () => {
    const r = await post({ ids: [await deposer()], action: 'traite' }, 'inconnu');
    expect(r.statusCode).toBe(404);
  });
});
