import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../test/database.js';
import { buildApp } from './app.js';

// Une invitation reçue (Teams, Outlook) donne un identifiant d'événement de plus de 250 caractères.
describe('route rendez-vous avec un identifiant d’invitation très long', () => {
  let t: TestApp;
  let app: ReturnType<typeof buildApp>;

  beforeAll(async () => {
    t = await setupTestApp();
    app = buildApp({ pool: t.app.pool, db: t.app.db, version: 'test' });
  });
  afterAll(async () => {
    await app.close();
    await t.drop();
  });

  it('atteint la route (instance inconnue) au lieu d’une route introuvable', async () => {
    const id = `_${'60q30c1g'.repeat(34)}`;
    const response = await app.inject({ url: `/api/i/inconnue/rendez-vous/${id}` });
    expect(response.statusCode).toBe(404);
    expect(response.json()).toEqual({ error: 'Instance inconnue' });
  });
});
