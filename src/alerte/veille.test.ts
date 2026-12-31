import { describe, expect, it } from 'vitest';
import { lireSante } from './veille.js';

const reponse = (status: number, corps: unknown = {}) =>
  new Response(JSON.stringify(corps), { status, headers: { 'content-type': 'application/json' } });

describe('lireSante', () => {
  it('lit l’état des sauvegardes donné par /health', async () => {
    const appels: string[] = [];
    const f = ((url: URL | string) => {
      appels.push(String(url));
      return Promise.resolve(
        reponse(200, {
          status: 'ok',
          backupOk: false,
          lastBackupAt: '2026-12-08T03:00:00Z',
          backupError: 'dépôt restic inaccessible',
          copieFichiers: { ok: true, derniereReussiteAt: '2026-12-08T02:30:00Z', erreur: null },
        }),
      );
    }) as typeof fetch;
    expect(await lireSante('https://serveur.exemple.ts.net', f)).toEqual({
      joignable: true,
      backupOk: false,
      lastBackupAt: '2026-12-08T03:00:00Z',
      backupError: 'dépôt restic inaccessible',
      copieFichiers: { ok: true, derniereReussiteAt: '2026-12-08T02:30:00Z', erreur: null },
    });
    expect(appels).toEqual(['https://serveur.exemple.ts.net/health']);
  });

  it('distingue un OS injoignable d’un poste sans internet', async () => {
    const osEnPanne = ((url: URL | string) =>
      String(url).includes('/health')
        ? Promise.reject(new Error('ECONNREFUSED'))
        : Promise.resolve(reponse(200))) as typeof fetch;
    expect(await lireSante('https://serveur.exemple.ts.net', osEnPanne, 'https://test')).toEqual({
      joignable: false,
      internet: true,
    });

    const horsLigne = (() => Promise.reject(new Error('ENOTFOUND'))) as typeof fetch;
    expect(await lireSante('https://serveur.exemple.ts.net', horsLigne, 'https://test')).toEqual({
      joignable: false,
      internet: false,
    });
  });

  it('compte une réponse d’erreur de l’OS comme injoignable', async () => {
    const f = ((url: URL | string) =>
      Promise.resolve(
        String(url).includes('/health') ? reponse(502) : reponse(200),
      )) as typeof fetch;
    expect(await lireSante('https://serveur.exemple.ts.net', f, 'https://test')).toEqual({
      joignable: false,
      internet: true,
    });
  });
});
