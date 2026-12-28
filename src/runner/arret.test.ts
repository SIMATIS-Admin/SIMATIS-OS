import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir, userInfo } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { claudeEstConnecte, lireStatutClaude, messageArret } from './arret.js';

describe("message d'arrêt d'un moteur", () => {
  it('dit de reconnecter Claude quand Claude est déconnecté', async () => {
    const m = await messageArret('Claude', 1, ' Réécrivez votre message.', () =>
      Promise.resolve(false),
    );
    expect(m).toContain('plus connecté');
    expect(m).toContain('claude auth login');
    expect(m).not.toContain('code 1');
  });

  it('garde le code quand Claude est bien connecté', async () => {
    const m = await messageArret('Claude', 1, ' Réécrivez votre message.', () =>
      Promise.resolve(true),
    );
    expect(m).toBe("Claude s'est arrêté avec le code 1. Réécrivez votre message.");
  });

  it('ne teste pas la connexion pour un autre moteur', async () => {
    const m = await messageArret('Codex', 2, '', () => {
      throw new Error('ne doit pas être appelé');
    });
    expect(m).toBe("Codex s'est arrêté avec le code 2.");
  });

  it('garde le code si le test de connexion échoue', async () => {
    const m = await messageArret('Claude', 1, '', () => Promise.reject(new Error('boom')));
    expect(m).toBe("Claude s'est arrêté avec le code 1.");
  });
});

describe('claudeEstConnecte', () => {
  const sortie = (json: string) => () => Promise.resolve(json);
  it('lit loggedIn dans la réponse de claude auth status', async () => {
    expect(await claudeEstConnecte(sortie('{"loggedIn": false}'))).toBe(false);
    expect(await claudeEstConnecte(sortie('{"loggedIn": true}'))).toBe(true);
  });
  it('répond « connecté » quand la réponse est illisible, pour ne pas accuser à tort', async () => {
    expect(await claudeEstConnecte(sortie('pas du json'))).toBe(true);
  });
});

describe('lireStatutClaude', () => {
  // Sans USER, Claude ne retrouve pas sa session et se dit déconnecté à tort.
  it('donne toujours le nom de l’utilisateur à Claude, même lancé sans lui', async () => {
    const dossier = await mkdtemp(path.join(tmpdir(), 'faux-claude-'));
    const script = path.join(dossier, 'claude');
    await writeFile(script, '#!/bin/sh\nprintf %s "$USER"\n');
    await chmod(script, 0o755);
    const avant = process.env.USER;
    delete process.env.USER;
    try {
      expect(await lireStatutClaude(script)()).toBe(userInfo().username);
    } finally {
      if (avant !== undefined) process.env.USER = avant;
      await rm(dossier, { recursive: true, force: true });
    }
  });
});
