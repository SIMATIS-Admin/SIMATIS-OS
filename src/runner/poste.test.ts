import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir, userInfo } from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { causeArret } from './arret.js';
import { lireConnexion, macEveille, ouvrirConnexion, suivrePoste } from './poste.js';

const rend = (texte: string) => () => Promise.resolve(texte);
const a = (min: number) => new Date(Date.UTC(2026, 9, 8, 6, min));

describe('macEveille', () => {
  it('un réveil de maintenance, sans affichage, ne compte pas', async () => {
    expect(await macEveille(rend('Current System Capabilities are: CPU Network \n'))).toBe(false);
    expect(
      await macEveille(rend('Current System Capabilities are: CPU Graphics Audio Network \n')),
    ).toBe(true);
  });

  it('réponse illisible ou commande absente : le Mac est tenu pour éveillé', async () => {
    expect(await macEveille(rend(''))).toBe(true);
    expect(await macEveille(() => Promise.reject(new Error('absente')))).toBe(true);
  });
});

describe('lireConnexion', () => {
  it('lit la connexion et la fin de la session', async () => {
    expect(
      await lireConnexion(rend('{"loggedIn":true,"loginExpiresAt":"2030-01-01T00:00:00.000Z"}')),
    ).toEqual({ connecte: true, expireLe: '2030-01-01T00:00:00.000Z' });
    expect(await lireConnexion(rend('{"loggedIn":false}'))).toEqual({ connecte: false });
  });

  it('illisible : dans le doute, connecté', async () => {
    expect(await lireConnexion(rend('pas du json'))).toEqual({ connecte: true });
    expect(await lireConnexion(rend('{"loggedIn":true,"loginExpiresAt":"bientôt"}'))).toEqual({
      connecte: true,
    });
  });
});

describe('ouvrirConnexion', () => {
  it('lance la connexion de Claude ; un second clic remplace la première', async () => {
    const dossier = await mkdtemp(path.join(tmpdir(), 'faux-claude-'));
    const journal = path.join(dossier, 'journal');
    const claude = path.join(dossier, 'claude');
    await writeFile(
      claude,
      `#!/bin/sh\ntrap 'echo fermee >> "${journal}"; exit 0' TERM\necho "$*" >> "${journal}"\nwhile :; do sleep 0.05; done\n`,
      { mode: 0o755 },
    );
    const lignes = async () =>
      (await readFile(journal, 'utf8').catch(() => '')).split('\n').filter(Boolean);
    try {
      ouvrirConnexion(claude);
      await vi.waitFor(async () => expect(await lignes()).toEqual(['auth login --claudeai']));
      ouvrirConnexion(claude);
      await vi.waitFor(async () =>
        expect((await lignes()).sort()).toEqual([
          'auth login --claudeai',
          'auth login --claudeai',
          'fermee',
        ]),
      );
    } finally {
      // Un clic sur une commande absente ferme la précédente et ne fait rien tomber.
      ouvrirConnexion(path.join(dossier, 'absent'));
      await vi.waitFor(async () =>
        expect((await lignes()).filter((l) => l === 'fermee')).toHaveLength(2),
      );
      await rm(dossier, { recursive: true, force: true });
    }
  });
});

describe('ouvrirConnexion, environnement', () => {
  it('donne USER à Claude, comme à la lecture de sa session', async () => {
    const dossier = await mkdtemp(path.join(tmpdir(), 'faux-claude-'));
    const vu = path.join(dossier, 'user');
    const claude = path.join(dossier, 'claude');
    await writeFile(claude, `#!/bin/sh\nprintf %s "$USER" > "${vu}"\n`, { mode: 0o755 });
    const avant = process.env.USER;
    delete process.env.USER;
    try {
      ouvrirConnexion(claude);
      await vi.waitFor(async () => expect(await readFile(vu, 'utf8')).toBe(userInfo().username));
    } finally {
      if (avant !== undefined) process.env.USER = avant;
      await rm(dossier, { recursive: true, force: true });
    }
  });
});

describe('causeArret', () => {
  it.each([
    ['OAuth session expired and could not be refreshed', 'deconnecte'],
    ['Invalid API key · Please run /login', 'deconnecte'],
    ['API Error: 401 {"type":"authentication_error"}', 'deconnecte'],
    ["You've hit your limit · resets 3pm", 'limite'],
    ['5-hour limit reached ∙ resets 11pm', 'limite'],
    ['Claude AI usage limit reached|1798440000', 'limite'],
    ['API Error: Connection error.', 'reseau'],
    ['TypeError: fetch failed', 'reseau'],
    ['getaddrinfo ENOTFOUND api.anthropic.com', 'reseau'],
    ['Your claude.ai login expired. Run /login to sign in again.', 'deconnecte'],
    ['This login reached its time limit.', 'deconnecte'],
    ["You're out of extra usage · resets 3pm", 'limite'],
    ['Repeated 529 Overloaded errors', 'reseau'],
    ['Request timed out. Check your internet connection and proxy settings', 'reseau'],
    ['Server is temporarily limiting requests (not your usage limit)', 'reseau'],
    ["You're out of usage credits", 'limite'],
    ['Your org is out of usage', 'limite'],
    ['API Error: 500 Internal server error', 'reseau'],
    ['Un outil a rendu une erreur.', null],
    ['', null],
  ])('« %s » : %s', (sortie, attendu) => {
    expect(causeArret(sortie)).toBe(attendu);
  });
});

describe('suivrePoste', () => {
  it('garde le début de la déconnexion, puis repasse à « ok » à la reconnexion', () => {
    const s = suivrePoste();
    expect(s.etat()).toBeUndefined();
    s.session({ connecte: false }, a(0));
    s.session({ connecte: false }, a(5));
    expect(s.etat()).toEqual({ claude: 'deconnecte', depuis: a(0).toISOString() });
    s.session({ connecte: true, expireLe: 'x' }, a(6));
    expect(s.etat()).toEqual({ claude: 'ok', depuis: a(6).toISOString(), expireLe: 'x' });
  });

  it('après une panne, rien ne part pendant 10 minutes, puis un essai est permis', () => {
    const s = suivrePoste();
    s.session({ connecte: true }, a(0));
    s.panne('limite', a(1));
    expect(s.enPause(a(10))).toBe(true);
    expect(s.enPause(a(11))).toBe(false);
    expect(s.etat()?.claude).toBe('limite');
    s.panne('limite', a(11));
    expect(s.etat()?.depuis).toBe(a(1).toISOString());
    s.reussite(a(25));
    expect(s.etat()).toEqual({ claude: 'ok', depuis: a(25).toISOString() });
  });

  it('déconnecté puis reconnecté : la pause tombe aussitôt', () => {
    const s = suivrePoste();
    s.panne('limite', a(0));
    s.session({ connecte: false }, a(1));
    s.session({ connecte: true, expireLe: 'nouvelle' }, a(2));
    expect(s.enPause(a(2))).toBe(false);
    expect(s.etat()?.claude).toBe('ok');
  });

  it('une réponse illisible de Claude n’est pas une nouvelle session', () => {
    const s = suivrePoste();
    s.session({ connecte: true, expireLe: 'ancienne' }, a(0));
    s.panne('deconnecte', a(1));
    s.session({ connecte: true }, a(2));
    expect(s.etat()?.claude).toBe('deconnecte');
    expect(s.enPause(a(2))).toBe(true);
    // Et l'ancienne session, relue ensuite, n'en est toujours pas une.
    s.session({ connecte: true, expireLe: 'ancienne' }, a(3));
    expect(s.etat()?.claude).toBe('deconnecte');
  });

  it('plus rien à faire après la pause : l’état ne reste pas en panne tout le week-end', () => {
    const s = suivrePoste();
    s.panne('limite', a(0));
    s.fileVide(a(5));
    expect(s.etat()?.claude).toBe('limite');
    s.fileVide(a(11));
    expect(s.etat()?.claude).toBe('ok');
  });

  it('session refusée par Claude : une file vide ne la rétablit pas', () => {
    const s = suivrePoste();
    s.session({ connecte: true, expireLe: 'ancienne' }, a(0));
    s.panne('deconnecte', a(1));
    s.fileVide(a(30));
    expect(s.etat()?.claude).toBe('deconnecte');
  });

  it('déconnecté pour de bon : une file vide n’y change rien', () => {
    const s = suivrePoste();
    s.session({ connecte: false }, a(0));
    s.fileVide(a(30));
    expect(s.etat()?.claude).toBe('deconnecte');
  });

  it('session refusée alors que Claude se dit connecté : seule une nouvelle session la rétablit', () => {
    const s = suivrePoste();
    s.session({ connecte: true, expireLe: 'ancienne' }, a(0));
    s.panne('deconnecte', a(1));
    s.session({ connecte: true, expireLe: 'ancienne' }, a(2));
    expect(s.etat()?.claude).toBe('deconnecte');
    s.session({ connecte: true, expireLe: 'nouvelle' }, a(3));
    expect(s.etat()?.claude).toBe('ok');
    expect(s.enPause(a(3))).toBe(false);
  });
});
