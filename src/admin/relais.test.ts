import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { creerClient, relaisSimule, type Client } from 'os-agents-relay';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { createInstance } from '../instances/service.js';
import { rejoindre } from '../partenaires/service.js';
import { runCommand } from './cli.js';

// Every name and value below is fictitious.
describe('admin CLI : bascule du relais d’un partenaire', () => {
  let t: TestApp;
  let secretsDir: string;
  let ancien: ReturnType<typeof relaisSimule>;
  let nouveau: ReturnType<typeof relaisSimule>;
  let lines: string[];
  // Once the server address has been changed by hand, the roles of the two relays are swapped.
  let bascule = false;

  const run = async (cle: string | undefined, ...argv: string[]) => {
    lines = [];
    const code = await runCommand(argv, {
      db: t.owner.db,
      out: (line) => lines.push(line),
      secretsDir,
      realWrites: true,
      relais: {
        url: bascule ? nouveau.url : ancien.url,
        fetch: bascule ? nouveau.fetch : ancien.fetch,
        fetchNouveau: bascule ? ancien.fetch : nouveau.fetch,
        ...(cle ? { nouvelleCleInscription: cle } : {}),
      },
    });
    return { code, texte: lines.join('\n') };
  };

  beforeAll(async () => {
    t = await setupTestApp();
    secretsDir = await mkdtemp(path.join(tmpdir(), 'simatis-cli-relais-'));
    const instance = await createInstance(t.owner.db, {
      slug: 'client-fictif',
      nom: 'Client fictif',
      type: 'mandat',
      config: { ecrituresReelles: true },
    });
    ancien = relaisSimule({ url: 'https://relais-ancien.test' });
    nouveau = relaisSimule({ url: 'https://relais-nouveau.test' });
    const alpes = creerClient({ url: ancien.url, fetch: ancien.fetch });
    await alpes.inscrire({ nom: 'Alpes OS · Essai', cle_inscription: 'cle-de-test' });
    await rejoindre(
      t.app.db,
      instance,
      (await alpes.inviter()).lien,
      { url: ancien.url, secretsDir, realWrites: true, fetch: ancien.fetch },
      'test',
    );
  });

  afterAll(async () => {
    await rm(secretsDir, { recursive: true, force: true });
    await t.drop();
  });

  it('walks through the switch and tells what to change on the server', async () => {
    let r = await run(undefined, 'relais:etat', '--slug', 'client-fictif');
    expect(r.texte).toMatch(/Aucune bascule en cours/);

    r = await run(undefined, 'relais:preparer', '--slug', 'client-fictif', '--url', nouveau.url);
    expect(r.code).toBe(1);
    expect(r.texte).toMatch(/Clé d’inscription/);

    r = await run(
      'cle-de-test',
      'relais:preparer',
      '--slug',
      'client-fictif',
      '--url',
      nouveau.url,
    );
    expect(r.code).toBe(0);
    const lien = lines.find((l) => l.startsWith('http'));
    expect(lien).toBeDefined();
    // The key never appears in what is printed.
    expect(r.texte).not.toMatch(/cle-de-test/);

    r = await run(undefined, 'relais:basculer', '--slug', 'client-fictif');
    expect(r.code).toBe(1);
    expect(r.texte).toMatch(/pas encore rejoint/);

    const christophe: Client = creerClient({ url: nouveau.url, fetch: nouveau.fetch });
    await christophe.rejoindre({ lien: lien ?? '', nom: 'Alpes OS · Essai' });
    r = await run(undefined, 'relais:basculer', '--slug', 'client-fictif');
    expect(r.code).toBe(0);
    expect(r.texte).toContain(`RELAIS_URL=${nouveau.url}`);

    bascule = true;
    r = await run(undefined, 'relais:etat', '--slug', 'client-fictif');
    expect(r.texte).toMatch(/Bascule faite/);
    r = await run(undefined, 'relais:finaliser', '--slug', 'client-fictif');
    expect(r.code).toBe(0);
    r = await run(undefined, 'relais:etat', '--slug', 'client-fictif');
    expect(r.texte).toMatch(/Aucune bascule en cours/);
  });
});
