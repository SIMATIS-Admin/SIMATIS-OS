import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { startPartagePlan } from './partage-minuterie.js';

describe("Plan d'action : passage périodique du partage", () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await setupTestApp();
  });
  afterAll(async () => {
    await t.drop();
  });

  it('relève les retours puis publie, et signale le résultat', async () => {
    const appels: string[] = [];
    const fetch = ((url: string) => {
      appels.push(String(url));
      return Promise.resolve(Response.json({ retours: [] }));
    }) as typeof globalThis.fetch;
    const resultat = await new Promise<unknown>((ok, ko) => {
      const stop = startPartagePlan(t.app.db, {
        url: 'https://site.exemple',
        token: 'x'.repeat(40),
        realWrites: false,
        fetch,
        tickMs: 60_000,
        onResult: (r) => {
          stop();
          ok(r);
        },
        onError: (e) => {
          stop();
          ko(e instanceof Error ? e : new Error(String(e)));
        },
      });
    });
    expect(resultat).toEqual({
      recus: 0,
      appliques: 0,
      propositions: 0,
      refuses: 0,
      publies: 0,
      effaces: 0,
      aBlanc: 0,
    });
    expect(appels).toEqual(['https://site.exemple/api/plan/retours']);
  });

  it('tourne sans site relié, sans rien demander au réseau (miroir par le relais seul)', async () => {
    const appels: string[] = [];
    const fetch = ((url: string) => {
      appels.push(String(url));
      return Promise.resolve(Response.json({ retours: [] }));
    }) as typeof globalThis.fetch;
    const resultat = await new Promise<unknown>((ok, ko) => {
      const stop = startPartagePlan(t.app.db, {
        realWrites: false,
        fetch,
        tickMs: 60_000,
        onResult: (r) => {
          stop();
          ok(r);
        },
        onError: (e) => {
          stop();
          ko(e instanceof Error ? e : new Error(String(e)));
        },
      });
    });
    expect(resultat).toMatchObject({ recus: 0, publies: 0, effaces: 0, aBlanc: 0 });
    expect(appels).toEqual([]);
  });

  it("signale l'erreur d'un site qui refuse, sans planter", async () => {
    const fetch = (() =>
      Promise.resolve(new Response('', { status: 500 }))) as typeof globalThis.fetch;
    const erreur = await new Promise<unknown>((ok) => {
      const stop = startPartagePlan(t.app.db, {
        url: 'https://site.exemple',
        token: 'x'.repeat(40),
        realWrites: false,
        fetch,
        tickMs: 60_000,
        onError: (e) => {
          stop();
          ok(e);
        },
      });
    });
    expect((erreur as Error).message).toMatch(/500/);
  });
});
