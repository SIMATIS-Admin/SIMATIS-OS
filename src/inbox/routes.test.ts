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
import type { ResultatRangement } from './ranger.js';
import type { SujetVue } from './service.js';

const INCONNU = '00000000-0000-4000-8000-000000000000';
const DEMAIN = () => new Date(Date.now() + 24 * 3_600_000).toISOString();

describe('Routes de l’Inbox : corriger, attente, ranger, remettre', () => {
  let t: TestApp;
  let secretsDir: string;
  let app: ReturnType<typeof buildApp>;
  let mandat: Instance;
  let n = 0;

  const deposer = async () =>
    (
      await withInstance(t.app.db, mandat.id, (tx) =>
        deposerSujet(tx, {
          type: 'autre',
          titre: `Entrée fictive ${++n}`,
          origine: 'os',
          source: 'essai',
          sourceId: `cle-${n}`,
        }),
      )
    ).id;
  const appeler = (method: 'PATCH' | 'POST', chemin: string, payload: object, slug = 'ri-un') =>
    app.inject({ method, url: `/api/i/${slug}/${chemin}`, payload });

  beforeAll(async () => {
    t = await setupTestApp();
    secretsDir = await mkdtemp(path.join(tmpdir(), 'inbox-routes-'));
    app = buildApp({
      pool: t.app.pool,
      db: t.app.db,
      version: 'test',
      secretsDir,
      realWrites: false,
    });
    mandat = await createInstance(t.owner.db, { slug: 'ri-un', nom: 'Un', type: 'mandat' });
    await createInstance(t.owner.db, { slug: 'ri-deux', nom: 'Deux', type: 'mandat' });
  });
  afterAll(async () => {
    await app.close();
    await rm(secretsDir, { recursive: true, force: true });
    await t.drop();
  });

  it('PATCH corriger : corrige, 400 sur un champ inconnu ou vide, 404 ailleurs', async () => {
    const id = await deposer();
    const r = await appeler('PATCH', `sujets/${id}/corriger`, { titre: 'Corrigé', suivi: true });
    expect(r.statusCode).toBe(200);
    expect(r.json<SujetVue>()).toMatchObject({ titre: 'Corrigé', suivi: true });
    for (const corps of [
      {},
      { inconnu: 1 },
      { titre: ' ' },
      { type: 'a_valider' },
      { ouverte: false },
    ]) {
      const refus = await appeler('PATCH', `sujets/${id}/corriger`, corps);
      expect(refus.statusCode).toBe(400);
      expect(refus.json()).toEqual({ error: 'Correction invalide' });
    }
    expect(
      (await appeler('PATCH', `sujets/${id}/corriger`, { suivi: true }, 'ri-deux')).statusCode,
    ).toBe(404);
    expect((await appeler('PATCH', 'sujets/pas-un-id/corriger', { suivi: true })).statusCode).toBe(
      404,
    );
    const lien = await appeler('PATCH', `sujets/${id}/corriger`, { contactId: INCONNU });
    expect(lien.statusCode).toBe(409);
    expect(lien.json()).toEqual({ error: 'Contact introuvable dans cet espace.' });
  });

  it('POST attente : fait revenir plus tard, puis tout de suite', async () => {
    const id = await deposer();
    const r = await appeler('POST', 'inbox/attente', { ids: [id], jusqua: DEMAIN() });
    expect(r.json()).toEqual({ faits: [id], refuses: [] });
    expect((await appeler('POST', 'inbox/attente', { ids: [id], jusqua: null })).json()).toEqual({
      faits: [id],
      refuses: [],
    });
    const hier = await appeler('POST', 'inbox/attente', {
      ids: [id],
      jusqua: '2020-01-01T08:00:00Z',
    });
    expect(hier.statusCode).toBe(409);
    expect(hier.json()).toEqual({ error: 'Choisissez une date à venir.' });
    expect((await appeler('POST', 'inbox/attente', { ids: [id] })).statusCode).toBe(400);
  });

  it('POST ranger puis remettre : un aller-retour complet', async () => {
    const [a, b, c] = [await deposer(), await deposer(), await deposer()];
    const r = await appeler('POST', 'inbox/ranger', {
      lignes: [
        { id: a, rangement: 'tache', titre: 'Rappeler Acme', echeance: DEMAIN() },
        { id: b, rangement: 'attente', jusqua: DEMAIN() },
        { id: c, rangement: 'sans_suite' },
      ],
    });
    expect(r.statusCode).toBe(200);
    const { lot, faits } = r.json<ResultatRangement>();
    expect(faits.sort()).toEqual([a, b, c].sort());
    const retour = await appeler('POST', 'inbox/remettre', { lot });
    expect(retour.json<{ faits: string[] }>().faits.sort()).toEqual([a, b, c].sort());
    expect(retour.json()).toMatchObject({ refuses: [], tachesGardees: 0 });
  });

  it('refuse un rangement ou une remise mal formés', async () => {
    const id = await deposer();
    for (const lignes of [
      [],
      [{ id, rangement: 'jeter' }],
      [{ id, rangement: 'attente' }],
      [{ id, rangement: 'sans_suite', titre: 'x' }],
      Array.from({ length: 201 }, () => ({ id, rangement: 'garder' })),
    ]) {
      const r = await appeler('POST', 'inbox/ranger', { lignes });
      expect(r.statusCode).toBe(400);
      expect(r.json()).toEqual({ error: 'Rangement invalide' });
    }
    for (const corps of [{}, { ids: [] }, { ids: [id], lot: INCONNU }, { lot: 'x' }]) {
      const r = await appeler('POST', 'inbox/remettre', corps);
      expect(r.statusCode).toBe(400);
      expect(r.json()).toEqual({ error: 'Remise invalide' });
    }
  });
});
