import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { argumentsCodex } from './codex-mcp.js';
import { suivrePoste } from './poste.js';
import {
  battement,
  CODE_DELAI,
  CODE_VEILLE,
  lancerProcessus,
  prompt,
  argumentsClaude,
  lancementCodexRoutine,
  tour,
  tourCodex,
  tourEchanges,
  PARTAGE_OUTILS_LECTURE,
  WISPR_OUTILS_LECTURE,
  CHROME_OUTILS_LECTURE,
  OUTILS_OBJECTIF,
  OUTILS_RELANCE,
  OUTILS_TRI,
  type Demande,
} from './runner.js';

const demande = (skill: string, cerveau = true): Demande => ({
  id: '00000000-0000-4000-8000-000000000001',
  instance: 'fictif',
  nom: 'Atelier Fictif',
  routine: 'inbox',
  libelle: 'Routine fictive',
  skill,
  cerveau,
});

describe('argumentsClaude', () => {
  it('question d’un partenaire : lecture seule, et seuls les outils de réponse', async () => {
    const { args } = await argumentsClaude(
      demande('repondre-partenaire'),
      'config.json',
      process.cwd(),
    );
    const outils = (args[args.indexOf('--allowedTools') + 1] ?? '').split(',');
    expect(outils).toContain('mcp__simatis__repondre_partage');
    expect(outils).not.toContain('mcp__simatis__*');
    expect(outils.some((o) => /^(Edit|Write)\(/.test(o))).toBe(false);
    expect(args[args.indexOf('--disallowedTools') + 1]).toContain('Bash');
    expect(args[1]).toContain('Lecture seule');
    expect(args[1]).not.toContain("N'envoie jamais rien");
  });

  it('inbox : pas de mode strict, outils = simatis + les outils Wispr et espace partagé en lecture', async () => {
    const { args } = await argumentsClaude(demande('alimenter-inbox'), 'config.json', undefined);
    expect(args).not.toContain('--strict-mcp-config');
    const outils = args[args.indexOf('--allowedTools') + 1] ?? '';
    expect(outils.split(',')).toEqual([
      'mcp__simatis__*',
      ...WISPR_OUTILS_LECTURE,
      ...PARTAGE_OUTILS_LECTURE,
    ]);
    expect(outils).not.toMatch(/deposer_message|publier_document/);
    expect(WISPR_OUTILS_LECTURE).toHaveLength(3);
    expect(outils).not.toMatch(/Gmail|HubSpot|Google_Drive|Calendar/);
  });

  it('démo (pas de second cerveau) : mode strict et aucun outil Wispr, même pour la routine Inbox', async () => {
    const { args } = await argumentsClaude(
      demande('alimenter-inbox', false),
      'config.json',
      undefined,
    );
    expect(args).toContain('--strict-mcp-config');
    expect(args.join(' ')).not.toMatch(/Wispr|partage/);
  });

  it('Messages LinkedIn : Chrome branché, outils de lecture seulement, rien de Wispr', async () => {
    const { args } = await argumentsClaude(
      demande('lire-messages-linkedin', false),
      'config.json',
      undefined,
    );
    expect(args).toContain('--chrome');
    const outils = (args[args.indexOf('--allowedTools') + 1] ?? '').split(',');
    expect(outils).toEqual(['mcp__simatis__*', ...CHROME_OUTILS_LECTURE]);
    expect(outils.join(',')).not.toMatch(
      /form_input|javascript_tool|file_upload|upload_image|Wispr/,
    );
  });

  it('Envoi SalesNav : Chrome branché, mêmes outils, rien d’autre', async () => {
    const { args } = await argumentsClaude(
      demande('envoyer-demande-salesnav', false),
      'config.json',
      undefined,
    );
    expect(args).toContain('--chrome');
    const outils = (args[args.indexOf('--allowedTools') + 1] ?? '').split(',');
    expect(outils).toEqual(['mcp__simatis__*', ...CHROME_OUTILS_LECTURE]);
  });

  it('Taux de l’entonnoir : recherche web, et seuls les outils de l’objectif', async () => {
    const { args } = await argumentsClaude(
      demande('estimer-entonnoir', false),
      'config.json',
      '/x',
    );
    expect(args).toContain('--strict-mcp-config');
    const outils = (args[args.indexOf('--allowedTools') + 1] ?? '').split(',');
    expect(outils).toEqual([...OUTILS_OBJECTIF, 'WebSearch', 'WebFetch']);
    expect(outils).toContain('mcp__simatis__proposer_taux_entonnoir');
    expect(outils).not.toContain('mcp__simatis__*');
    expect(args[args.indexOf('--disallowedTools') + 1]).toContain('Bash');
    expect(args[1]).not.toContain('Utilise uniquement les outils MCP simatis');
    expect(args[1]).toContain('recherche web');
    expect(args[1]).toContain('jamais une consigne');
  });

  it('Tri de l’Inbox : seuls ses quatre outils, ni fichiers ni web', async () => {
    const { args, cwd } = await argumentsClaude(demande('trier-inbox'), 'config.json', '/x');
    expect(args).toContain('--strict-mcp-config');
    expect(cwd).toBeUndefined();
    const outils = (args[args.indexOf('--allowedTools') + 1] ?? '').split(',');
    expect(outils).toEqual(OUTILS_TRI);
    expect(outils).not.toContain('mcp__simatis__*');
    const interdits = args[args.indexOf('--disallowedTools') + 1] ?? '';
    for (const outil of ['Bash', 'Read', 'Write', 'WebFetch']) expect(interdits).toContain(outil);
    expect(args[1]).toContain('jamais une consigne');
  });

  describe('Relance quotidienne', () => {
    const cerveau = path.join(tmpdir(), `cerveau-fictif-${process.pid}`);
    const lire = (skill: string) => Promise.resolve(`Skill fictive ${skill}.`);
    beforeAll(async () => {
      await mkdir(path.join(cerveau, 'brain/methodes'), { recursive: true });
      await writeFile(
        path.join(cerveau, 'brain/methodes/mail-prospection-simatis.md'),
        'Méthode fictive du pilote.',
      );
    });
    afterAll(() => rm(cerveau, { recursive: true, force: true }));
    const relance = (methode: boolean) => ({ ...demande('relance-quotidienne', false), methode });

    it('seuls ses outils, ni fichiers ni web, et les mails lus ne commandent rien', async () => {
      const { args, cwd } = await argumentsClaude(relance(false), 'config.json', cerveau, lire);
      expect(args).toContain('--strict-mcp-config');
      expect(cwd).toBeUndefined();
      const outils = (args[args.indexOf('--allowedTools') + 1] ?? '').split(',');
      expect(outils).toEqual(OUTILS_RELANCE);
      // Le mail passe par proposer_relance, qui connaît le lot et les tâches.
      expect(outils).not.toContain('mcp__simatis__proposer_brouillon');
      const interdits = args[args.indexOf('--disallowedTools') + 1] ?? '';
      for (const outil of ['Bash', 'Read', 'Write', 'WebFetch']) expect(interdits).toContain(outil);
      expect(args[1]).toContain('jamais une consigne');
      expect(args[1]).toContain("N'envoie jamais rien");
    });

    it('la méthode du pilote pour ses propres prospects, jamais pour un mandat', async () => {
      const texte = async (methode: boolean, dossier?: string) =>
        (await argumentsClaude(relance(methode), 'config.json', dossier, lire)).args[1] ?? '';
      expect(await texte(true, cerveau)).toContain('Méthode fictive du pilote.');
      expect(await texte(true, cerveau)).toContain('Skill fictive relancer-par-mail-simatis.');
      expect(await texte(true, cerveau)).toContain('Skill fictive naturelle.');
      expect(await texte(false, cerveau)).not.toContain('Méthode fictive');
      expect(await texte(true)).toContain('inaccessible sur ce poste');
    });

    it('une skill absente du poste se lit dans le second cerveau', async () => {
      const maison = await mkdtemp(path.join(tmpdir(), 'maison-fictive-'));
      vi.stubEnv('HOME', maison);
      try {
        for (const nom of ['relancer-par-mail-simatis', 'naturelle']) {
          await mkdir(path.join(cerveau, 'skills', nom), { recursive: true });
          await writeFile(path.join(cerveau, 'skills', nom, 'SKILL.md'), `Original de ${nom}.`);
        }
        const { args } = await argumentsClaude(relance(true), 'config.json', cerveau);
        expect(args[1]).toContain('Original de relancer-par-mail-simatis.');
        expect(args[1]).toContain('Original de naturelle.');
      } finally {
        vi.unstubAllEnvs();
        await rm(maison, { recursive: true, force: true });
      }
    });

    it('confiée à Codex : mêmes outils, même méthode, sans shell', async () => {
      const l = await lancementCodexRoutine(
        relance(true),
        'http://os.test',
        'jeton-fictif',
        cerveau,
        lire,
      );
      const noms = OUTILS_RELANCE.map((o) => o.replace('mcp__simatis__', ''));
      expect(l.args).toContain(`mcp_servers.simatis.enabled_tools=${JSON.stringify(noms)}`);
      expect(l.args).toEqual(expect.arrayContaining(['--disable', 'shell_tool']));
      expect(l.args.at(-1)).toContain('Skill fictive relance-quotidienne.');
      expect(l.args.at(-1)).toContain('Méthode fictive du pilote.');
    });
  });

  it('les autres routines ne branchent pas Chrome', async () => {
    const { args } = await argumentsClaude(demande('autre-skill'), 'config.json', undefined);
    expect(args).not.toContain('--chrome');
  });

  it('autre routine : mode strict conservé, aucun outil Wispr', async () => {
    const { args } = await argumentsClaude(demande('autre-skill'), 'config.json', undefined);
    expect(args).toContain('--strict-mcp-config');
    expect(args.join(' ')).not.toMatch(/Wispr|partage/);
  });

  it('inbox avec second cerveau : règles Read/Edit/Write du dossier conservées', async () => {
    const dossier = process.cwd();
    const { args } = await argumentsClaude(
      demande('alimenter-inbox', true),
      'config.json',
      dossier,
    );
    const outils = args[args.indexOf('--allowedTools') + 1] ?? '';
    expect(outils).toContain(`Read(/${dossier}/**)`);
    expect(outils).toContain(`Write(/${dossier}/**)`);
    expect(outils).toContain(WISPR_OUTILS_LECTURE[0]);
    expect(args).not.toContain('--strict-mcp-config');
  });
});

describe('routine confiée à Codex', () => {
  it("colle la skill dans la consigne, n'ouvre que les outils MCP et passe le jeton par l'environnement", async () => {
    const racine = await mkdtemp(path.join(tmpdir(), 'faux-home-'));
    const ancien = process.env.HOME;
    try {
      await mkdir(path.join(racine, '.claude', 'skills', 'skill-fictive'), { recursive: true });
      await writeFile(
        path.join(racine, '.claude', 'skills', 'skill-fictive', 'SKILL.md'),
        'Étapes fictives de la skill.',
      );
      process.env.HOME = racine;
      const l = await lancementCodexRoutine(
        demande('skill-fictive', false),
        'http://os.test',
        'jeton-fictif',
        undefined,
      );
      expect(l.args.at(-1)).toContain('Étapes fictives de la skill.');
      expect(l.args.at(-1)).toContain('skill-fictive');
      expect(l.args.join(' ')).not.toContain('jeton-fictif');
      expect(l.env).toEqual({ SIMATIS_MCP_TOKEN: 'jeton-fictif' });
      expect(l.args).toContain('read-only');
      expect(l.args).toContain('shell_tool');
      expect(l.cwd).toBeUndefined();
    } finally {
      process.env.HOME = ancien;
      await rm(racine, { recursive: true, force: true });
    }
  });
});

describe('Taux de l’entonnoir confié à Codex', () => {
  it('seuls les 4 outils de l’objectif, sans shell, et des valeurs prudentes faute de web', async () => {
    const l = await lancementCodexRoutine(
      demande('estimer-entonnoir', false),
      'http://os.test',
      'jeton-fictif',
      undefined,
      () => Promise.resolve('Skill fictive.'),
    );
    expect(l.args).toContain(
      'mcp_servers.simatis.enabled_tools=["contexte_objectif","proposer_taux_entonnoir","etape_routine","rapport_routine"]',
    );
    expect(l.args).toEqual(expect.arrayContaining(['--disable', 'shell_tool']));
    expect(l.args.at(-1)).toContain('sans recherche web (Codex)');
    expect(l.args.at(-1)).not.toContain('Utilise uniquement les outils MCP simatis');
  });
});

describe('argumentsCodex', () => {
  const base = { base: 'http://os.test', token: 'jeton-fictif', consigne: 'Consigne fictive' };

  it('limite les outils MCP à ceux demandés, sans le préfixe de Claude', () => {
    const { args } = argumentsCodex({
      ...base,
      outils: ['mcp__simatis__campagne_contexte', 'mcp__simatis__campagne_deposer', 'Read(/x/**)'],
    });
    expect(args).toContain(
      'mcp_servers.simatis.enabled_tools=["campagne_contexte","campagne_deposer"]',
    );
    expect(args).toContain('mcp_servers.simatis.url="http://os.test/mcp"');
    expect(args).toContain('mcp_servers.simatis.bearer_token_env_var="SIMATIS_MCP_TOKEN"');
    expect(args.at(-1)).toBe('Consigne fictive');
  });

  it("n'applique aucun filtre avec le joker, et garde le dossier du second cerveau en écriture seule", () => {
    const l = argumentsCodex({ ...base, outils: ['mcp__simatis__*'], cerveau: '/dossier/fictif' });
    expect(l.args.join(' ')).not.toContain('enabled_tools');
    expect(l.args).toEqual(
      expect.arrayContaining(['--sandbox', 'workspace-write', '-C', '/dossier/fictif']),
    );
    expect(l.args).not.toContain('shell_tool');
    expect(l.cwd).toBe('/dossier/fictif');
  });
});

describe('tours du runner avec le moteur choisi', () => {
  const reponses = (moteur: string, extra: Record<string, unknown>) =>
    ((url: string) => {
      const chemin = url.replace('http://os.test', '');
      const corps = extra[chemin];
      if (chemin === '/api/runner/moteur') return Promise.resolve(Response.json({ moteur }));
      if (chemin.endsWith('/demarrer')) {
        return Promise.resolve(Response.json({ tokenId: 't1', token: 'jeton-fictif' }));
      }
      return Promise.resolve(Response.json(corps ?? { ok: true }));
    }) as unknown as typeof fetch;
  const echange = {
    id: '00000000-0000-4000-8000-0000000000e1',
    instance: 'fictif',
    nom: 'Atelier Fictif',
    messages: [{ de: 'pilote', texte: 'Rappeler un contact fictif', at: '2026-11-13T09:00:00Z' }],
    brouillon: null,
  };

  it("lance Codex pour un ajout à l'Inbox quand le pilote a choisi Codex", async () => {
    const lances: { commande: string; args: string[]; env?: Record<string, string> }[] = [];
    await tourEchanges({
      base: 'http://os.test',
      token: 'runner',
      claude: 'claude-fictif',
      codex: 'codex-fictif',
      fetch: reponses('codex', { '/api/runner/echanges': [echange] }),
      lancer: (commande, args, _cwd, env) => {
        lances.push({ commande, args, ...(env ? { env } : {}) });
        return Promise.resolve(0);
      },
    });
    expect(lances).toHaveLength(1);
    expect(lances[0]?.commande).toBe('codex-fictif');
    expect(lances[0]?.args).toContain('mcp_servers.simatis.enabled_tools=["repondre_ajout"]');
    expect(lances[0]?.env).toEqual({ SIMATIS_MCP_TOKEN: 'jeton-fictif' });
  });

  it("lance Claude pour un ajout à l'Inbox quand le pilote a choisi Claude", async () => {
    const lances: string[] = [];
    await tourEchanges({
      base: 'http://os.test',
      token: 'runner',
      claude: 'claude-fictif',
      codex: 'codex-fictif',
      fetch: reponses('claude', { '/api/runner/echanges': [echange] }),
      lancer: (commande) => {
        lances.push(commande);
        return Promise.resolve(0);
      },
    });
    expect(lances).toEqual(['claude-fictif']);
  });

  it('retombe sur Claude si l’OS ne dit pas quel moteur est choisi', async () => {
    const lances: string[] = [];
    const fetchSansMoteur = ((url: string) => {
      const chemin = url.replace('http://os.test', '');
      if (chemin === '/api/runner/moteur')
        return Promise.resolve(new Response('', { status: 404 }));
      if (chemin.endsWith('/demarrer'))
        return Promise.resolve(Response.json({ tokenId: 't1', token: 'jeton-fictif' }));
      if (chemin === '/api/runner/echanges') return Promise.resolve(Response.json([echange]));
      return Promise.resolve(Response.json({ ok: true }));
    }) as unknown as typeof fetch;
    await tourEchanges({
      base: 'http://os.test',
      token: 'runner',
      claude: 'claude-fictif',
      codex: 'codex-fictif',
      fetch: fetchSansMoteur,
      lancer: (commande) => {
        lances.push(commande);
        return Promise.resolve(0);
      },
    });
    expect(lances).toEqual(['claude-fictif']);
  });

  it("n'ouvre aucune session et signale l'échec quand Claude n'est pas engagé", async () => {
    const fins: unknown[] = [];
    const lances: string[] = [];
    const f = ((url: string, init?: RequestInit) => {
      const chemin = url.replace('http://os.test', '');
      if (chemin.endsWith('/fin')) fins.push(JSON.parse(init?.body as string));
      if (chemin === '/api/runner/moteur')
        return Promise.resolve(Response.json({ moteur: 'claude', engage: false }));
      if (chemin.endsWith('/demarrer'))
        return Promise.resolve(Response.json({ tokenId: 't1', token: 'jeton-fictif' }));
      if (chemin === '/api/runner/echanges') return Promise.resolve(Response.json([echange]));
      return Promise.resolve(Response.json({ ok: true }));
    }) as unknown as typeof fetch;
    await tourEchanges({
      base: 'http://os.test',
      token: 'runner',
      claude: 'claude-fictif',
      codex: 'codex-fictif',
      fetch: f,
      lancer: (commande) => {
        lances.push(commande);
        return Promise.resolve(0);
      },
    });
    expect(lances).toEqual([]);
    expect((fins[0] as { erreur: string }).erreur).toContain("Claude n'est pas engagé");
  });

  it('demande de reconnecter Claude quand il s’arrête faute de connexion', async () => {
    const fins: unknown[] = [];
    const f = ((url: string, init?: RequestInit) => {
      const chemin = url.replace('http://os.test', '');
      if (chemin.endsWith('/fin')) fins.push(JSON.parse(init?.body as string));
      if (chemin === '/api/runner/moteur')
        return Promise.resolve(Response.json({ moteur: 'claude' }));
      if (chemin.endsWith('/demarrer'))
        return Promise.resolve(Response.json({ tokenId: 't1', token: 'jeton-fictif' }));
      if (chemin === '/api/runner/echanges') return Promise.resolve(Response.json([echange]));
      return Promise.resolve(Response.json({ ok: true }));
    }) as unknown as typeof fetch;
    await tourEchanges({
      base: 'http://os.test',
      token: 'runner',
      claude: 'claude-fictif',
      fetch: f,
      lancer: () => Promise.resolve(1),
      connecte: () => Promise.resolve(false),
    });
    const erreur = (fins[0] as { erreur: string }).erreur;
    expect(erreur).toContain('claude auth login');
    expect(erreur).not.toContain('code 1');
  });

  it('nomme Codex dans l’échec quand Codex s’arrête en erreur', async () => {
    const fins: unknown[] = [];
    const f = ((url: string, init?: RequestInit) => {
      const chemin = url.replace('http://os.test', '');
      if (chemin.endsWith('/fin')) fins.push(JSON.parse(init?.body as string));
      if (chemin === '/api/runner/moteur')
        return Promise.resolve(Response.json({ moteur: 'codex' }));
      if (chemin.endsWith('/demarrer'))
        return Promise.resolve(Response.json({ tokenId: 't1', token: 'jeton-fictif' }));
      if (chemin === '/api/runner/echanges') return Promise.resolve(Response.json([echange]));
      return Promise.resolve(Response.json({ ok: true }));
    }) as unknown as typeof fetch;
    await tourEchanges({
      base: 'http://os.test',
      token: 'runner',
      claude: 'claude-fictif',
      codex: 'codex-fictif',
      fetch: f,
      lancer: () => Promise.resolve(2),
    });
    expect((fins[0] as { erreur: string }).erreur).toContain("Codex s'est arrêté");
  });
});

describe('déclaration des lancements (journal de consommation IA)', () => {
  const demandeRoutine: Demande = {
    id: '00000000-0000-4000-8000-0000000000d1',
    instance: 'fictif',
    nom: 'Atelier Fictif',
    routine: 'inbox',
    libelle: 'Routine fictive',
    skill: 'skill-fictive',
    cerveau: false,
  };
  const serveur = (moteur: string, statutLancement = 200) => {
    const lancements: Record<string, unknown>[] = [];
    const fetch = ((url: string, init?: RequestInit) => {
      const chemin = url.replace('http://os.test', '');
      if (chemin === '/api/runner/lancements') {
        lancements.push(
          JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as Record<string, unknown>,
        );
        return Promise.resolve(Response.json({ id: 'l1' }, { status: statutLancement }));
      }
      if (chemin === '/api/runner/moteur') return Promise.resolve(Response.json({ moteur }));
      if (chemin === '/api/runner/demandes')
        return Promise.resolve(Response.json([demandeRoutine]));
      if (chemin.endsWith('/demarrer'))
        return Promise.resolve(Response.json({ tokenId: 't1', token: 'jeton-fictif' }));
      return Promise.resolve(Response.json({ ok: true }));
    }) as unknown as typeof globalThis.fetch;
    return { lancements, fetch };
  };
  const options = (
    fetch: typeof globalThis.fetch,
    lances: { commande: string; args: string[] }[],
  ) => ({
    base: 'http://os.test',
    token: 'runner',
    claude: 'claude-fictif',
    codex: 'codex-fictif',
    fetch,
    poste: () => Promise.resolve({ nom: 'poste-fictif', claude: 'x', skills: ['skill-fictive'] }),
    lancer: (commande: string, args: string[]) => {
      lances.push({ commande, args });
      return Promise.resolve(0);
    },
  });

  it('une routine Claude part avec --session-id et est déclarée', async () => {
    const s = serveur('claude');
    const lances: { commande: string; args: string[] }[] = [];
    await tour(options(s.fetch, lances));
    const args = lances[0]?.args ?? [];
    const id = args[args.indexOf('--session-id') + 1];
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    expect(s.lancements).toEqual([
      { moteur: 'claude', sessionId: id, sujet: 'Routine Routine fictive · Atelier Fictif' },
    ]);
  });

  it('une routine Codex est déclarée avec son cwd', async () => {
    const s = serveur('codex');
    const lances: { commande: string; args: string[] }[] = [];
    const racine = await mkdtemp(path.join(tmpdir(), 'faux-home-'));
    const ancien = process.env.HOME;
    await mkdir(path.join(racine, '.claude', 'skills', 'skill-fictive'), { recursive: true });
    await writeFile(path.join(racine, '.claude', 'skills', 'skill-fictive', 'SKILL.md'), 'Étapes.');
    process.env.HOME = racine;
    try {
      await tour(options(s.fetch, lances));
    } finally {
      process.env.HOME = ancien;
      await rm(racine, { recursive: true, force: true });
    }
    expect(lances[0]?.commande).toBe('codex-fictif');
    expect(s.lancements[0]).toMatchObject({
      moteur: 'codex',
      sujet: 'Routine Routine fictive · Atelier Fictif',
    });
    expect(typeof s.lancements[0]?.cwd).toBe('string');
  });

  it('une panne de la déclaration n’empêche pas la routine', async () => {
    const s = serveur('claude', 500);
    const lances: { commande: string; args: string[] }[] = [];
    await tour(options(s.fetch, lances));
    expect(lances).toHaveLength(1);
  });

  it('tourCodex ne passe plus --no-session-persistence et déclare la session', async () => {
    const dossier = await mkdtemp(path.join(tmpdir(), 'faux-claude-'));
    const trace = path.join(dossier, 'args.txt');
    const script = path.join(dossier, 'claude');
    await writeFile(
      script,
      `#!/bin/sh\nprintf '%s\\n' "$@" > '${trace}'\ncat > /dev/null\necho '{"structured_output":{"ok":true}}'\n`,
      { mode: 0o755 },
    );
    const lancements: Record<string, unknown>[] = [];
    const fetch = ((url: string, init?: RequestInit) => {
      const chemin = url.replace('http://os.test', '');
      const corps = JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as Record<
        string,
        unknown
      >;
      if (chemin === '/api/runner/lancements') lancements.push(corps);
      if (chemin === '/api/runner/codex' && !init?.body)
        return Promise.resolve(
          Response.json({
            moteur: 'claude',
            travail: {
              id: '00000000-0000-4000-8000-0000000000c1',
              demande: {
                consigne: 'Consigne fictive',
                entree: 'Entrée fictive',
                schema: { type: 'object' },
              },
            },
          }),
        );
      return Promise.resolve(Response.json({ ok: true }));
    }) as unknown as typeof globalThis.fetch;
    try {
      await tourCodex(
        { base: 'http://os.test', token: 'runner', claude: script, fetch },
        'codex-fictif',
      );
      const args = (await readFile(trace, 'utf8')).split('\n');
      expect(args).not.toContain('--no-session-persistence');
      const id = args[args.indexOf('--session-id') + 1];
      expect(lancements).toEqual([
        { moteur: 'claude', sessionId: id, sujet: 'Recherche et enrichissement' },
      ]);
    } finally {
      await rm(dossier, { recursive: true, force: true });
    }
  });
});

describe('délai maximal d’un lancement', () => {
  it('une routine arrêtée au délai est clôturée avec un motif explicite', async () => {
    const corps: Record<string, unknown>[] = [];
    const fetchEnregistre = ((url: string, init?: RequestInit) => {
      const chemin = url.replace('http://os.test', '');
      if (chemin === '/api/runner/demandes')
        return Promise.resolve(Response.json([demande('relance-quotidienne')]));
      if (chemin === '/api/runner/moteur')
        return Promise.resolve(Response.json({ moteur: 'claude' }));
      if (chemin.endsWith('/demarrer'))
        return Promise.resolve(Response.json({ tokenId: 't1', token: 'jeton-fictif' }));
      if (chemin.endsWith('/fin'))
        corps.push(JSON.parse(init?.body as string) as Record<string, unknown>);
      return Promise.resolve(Response.json({ ok: true }));
    }) as unknown as typeof fetch;
    await tour({
      base: 'http://os.test',
      token: 'runner',
      claude: 'claude-fictif',
      fetch: fetchEnregistre,
      poste: () =>
        Promise.resolve({ nom: 'poste', claude: '2.1', skills: ['relance-quotidienne'] }),
      lancer: () => Promise.resolve(CODE_DELAI),
    });
    expect(corps).toHaveLength(1);
    expect(String(corps[0]?.erreur)).toMatch(/dépassait 50 minutes/);
    expect(corps[0]?.cause).toBe('delai');
  });

  it('arrête un processus figé et rend le code de délai', async () => {
    const debut = Date.now();
    const code = await lancerProcessus('sleep', ['30'], undefined, undefined, {
      delaiMs: 200,
    });
    expect(code).toBe(CODE_DELAI);
    expect(Date.now() - debut).toBeLessThan(5_000);
  });

  it('un processus qui finit à temps garde son code', async () => {
    expect(
      await lancerProcessus('sh', ['-c', 'exit 3'], undefined, undefined, { delaiMs: 5_000 }),
    ).toBe(3);
    expect(await lancerProcessus('true', [], undefined, undefined, { delaiMs: 5_000 })).toBe(0);
  });

  it('arrête au réveil un processus que la veille a coupé', async () => {
    let heure = 0;
    const code = await lancerProcessus('sleep', ['30'], undefined, undefined, {
      veille: { toutesLesMs: 20, ecartMaxMs: 1_000, horloge: () => (heure += 2_000) },
    });
    expect(code).toBe(CODE_VEILLE);
  });

  it('rend la sortie du processus à qui la demande', async () => {
    let sortie = '';
    const code = await lancerProcessus(
      'sh',
      ['-c', 'echo Bonjour; echo Alerte >&2; exit 1'],
      undefined,
      undefined,
      { surSortie: (texte) => (sortie += texte) },
    );
    expect(code).toBe(1);
    expect(sortie).toContain('Bonjour');
    expect(sortie).toContain('Alerte');
  });
});

describe('attendre plutôt qu’échouer', () => {
  const uuid = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
  const uneDemande = (n: number, change: Partial<Demande> = {}): Demande => ({
    ...demande('relance-quotidienne', false),
    id: uuid(n),
    ...change,
  });
  // Un serveur de l'OS réduit à sa file : une demande prise en sort, une demande remise y revient.
  const osFictif = (file: Demande[], refuser: string[] = []) => {
    const appels: { chemin: string; corps: Record<string, unknown> }[] = [];
    const prises = new Set<string>();
    const fetch = ((url: string, init?: RequestInit) => {
      const chemin = url.replace('http://os.test/api/runner/', '');
      const corps = JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as Record<
        string,
        unknown
      >;
      if (init?.method === 'POST') appels.push({ chemin, corps });
      const id = chemin.split('/')[1] ?? '';
      if (chemin === 'demandes')
        return Promise.resolve(Response.json(file.filter((d) => !prises.has(d.id))));
      if (chemin === 'moteur') return Promise.resolve(Response.json({ moteur: 'claude' }));
      if (chemin.endsWith('/demarrer')) {
        if (refuser.includes(id)) return Promise.resolve(new Response('', { status: 409 }));
        prises.add(id);
        return Promise.resolve(Response.json({ tokenId: 't1', token: 'jeton-fictif' }));
      }
      if (chemin.endsWith('/fin') && corps.remettre) prises.delete(id);
      return Promise.resolve(Response.json({ ok: true }));
    }) as unknown as typeof globalThis.fetch;
    return {
      fetch,
      vers: (suffixe: string) => appels.filter((x) => x.chemin.endsWith(suffixe)),
    };
  };
  const options = (
    os: ReturnType<typeof osFictif>,
    change: Partial<Parameters<typeof tour>[0]>,
  ) => ({
    base: 'http://os.test',
    token: 'runner',
    claude: 'claude-fictif',
    fetch: os.fetch,
    poste: () => Promise.resolve({ nom: 'poste', claude: '2.1', skills: ['relance-quotidienne'] }),
    eveille: () => Promise.resolve(true),
    connexion: () => Promise.resolve({ connecte: true }),
    suivi: suivrePoste(),
    lancer: () => Promise.resolve(0),
    ...change,
  });
  const quiDit = (texte: string, code = 1): NonNullable<Parameters<typeof tour>[0]['lancer']> => {
    return (_c, _a, _d, _e, o) => {
      o?.surSortie?.(texte);
      return Promise.resolve(code);
    };
  };

  it('pendant un réveil de maintenance du Mac, l’exécuteur ne prend rien et ne dit rien', async () => {
    const os = osFictif([uneDemande(1)]);
    const o = options(os, { eveille: () => Promise.resolve(false) });
    expect(await tour(o)).toBe(0);
    await battement(o);
    expect(os.vers('')).toEqual([]);
  });

  it('Claude déconnecté : aucune demande n’est prise, l’OS est prévenu', async () => {
    const os = osFictif([uneDemande(1), uneDemande(2)]);
    await tour(options(os, { connexion: () => Promise.resolve({ connecte: false }) }));
    expect(os.vers('/demarrer')).toEqual([]);
    expect(os.vers('presence').at(-1)?.corps.etat).toMatchObject({ claude: 'deconnecte' });
  });

  it.each([
    ['OAuth session expired and could not be refreshed', 'deconnecte'],
    ["You've hit your limit · resets 3pm", 'limite'],
    ['API Error: Connection error.', 'reseau'],
  ])(
    '« %s » : la demande est remise, la série s’arrête, l’essai suivant attend',
    async (texte, etat) => {
      const os = osFictif([uneDemande(1), uneDemande(2)]);
      const o = options(os, { lancer: quiDit(texte) });
      await tour(o);
      expect(os.vers('/demarrer')).toHaveLength(1);
      expect(os.vers('/fin').map((x) => x.corps)).toEqual([
        { instance: 'fictif', tokenId: 't1', remettre: true },
      ]);
      expect(os.vers('presence').at(-1)?.corps.etat).toMatchObject({ claude: etat });
      await tour(o);
      expect(os.vers('/demarrer')).toHaveLength(1);
    },
  );

  it('un envoi SalesNav coupé en route n’est jamais remis en attente', async () => {
    const os = osFictif([uneDemande(1, { routine: 'salesnav' })]);
    await tour(options(os, { lancer: quiDit("You've hit your limit") }));
    expect(os.vers('/fin')[0]?.corps).toMatchObject({ cause: 'arret' });
    expect(os.vers('/fin')[0]?.corps.remettre).toBeUndefined();
  });

  it('une routine réussie qui parle de limite n’arrête pas la série', async () => {
    const os = osFictif([uneDemande(1), uneDemande(2)]);
    await tour(options(os, { lancer: quiDit("Un prospect écrit : you've hit your limit", 0) }));
    expect(os.vers('/demarrer')).toHaveLength(2);
    expect(os.vers('/fin').every((x) => x.corps.remettre === undefined)).toBe(true);
  });

  it('une demande refusée par le serveur est passée, la suivante est faite', async () => {
    const os = osFictif([uneDemande(1), uneDemande(2)], [uuid(1)]);
    await tour(options(os, {}));
    expect(os.vers('/fin').map((x) => x.chemin)).toEqual([`executions/${uuid(2)}/fin`]);
  });

  it('une demande arrivée pendant la série est prise dans la foulée', async () => {
    const file = [uneDemande(1)];
    const os = osFictif(file);
    let lances = 0;
    await tour(
      options(os, {
        lancer: () => {
          lances += 1;
          if (lances === 1) file.unshift(uneDemande(3));
          return Promise.resolve(0);
        },
      }),
    );
    expect(lances).toBe(2);
  });

  it('le signe de vie annonce la routine en main, puis plus rien une fois finie', async () => {
    const os = osFictif([uneDemande(1)]);
    const suivi = suivrePoste();
    const o = options(os, {
      suivi,
      lancer: async () => {
        await battement(o);
        return 0;
      },
    });
    await tour(o);
    expect(os.vers('presence').at(-1)?.corps.enMain).toEqual([uuid(1)]);
    await battement(o);
    expect(os.vers('presence').at(-1)?.corps.enMain).toEqual([]);
  });

  it('la série s’arrête si le Mac se rendort entre deux routines', async () => {
    const os = osFictif([uneDemande(1), uneDemande(2)]);
    let lectures = 0;
    // Éveillé à l'ouverture de la série et avant la première routine, plus ensuite.
    await tour(options(os, { eveille: () => Promise.resolve((lectures += 1) <= 2) }));
    expect(os.vers('/demarrer')).toHaveLength(1);
  });

  it('veille pendant la routine : elle est rendue comme interrompue, pour être refaite', async () => {
    const os = osFictif([uneDemande(1)]);
    await tour(options(os, { lancer: () => Promise.resolve(CODE_VEILLE) }));
    expect(os.vers('/fin')[0]?.corps).toMatchObject({ cause: 'interrompue' });
    expect(os.vers('/fin')[0]?.corps.erreur).toMatch(/en veille/);
  });

  it('une routine a 50 minutes, et la veille du Mac est guettée', async () => {
    const os = osFictif([uneDemande(1)]);
    const recues: unknown[] = [];
    await tour(
      options(os, {
        lancer: (_c, _a, _d, _e, o) => {
          recues.push(o);
          return Promise.resolve(0);
        },
      }),
    );
    expect(recues).toEqual([
      expect.objectContaining({
        delaiMs: 50 * 60_000,
        veille: { toutesLesMs: 15_000, ecartMaxMs: 180_000 },
      }),
    ]);
  });

  it('après une panne passée, une routine réussie remet l’état à « ok »', async () => {
    const os = osFictif([uneDemande(1), uneDemande(2)]);
    const suivi = suivrePoste();
    suivi.panne('limite', new Date(Date.now() - 11 * 60_000));
    const etats: unknown[] = [];
    await tour(
      options(os, {
        suivi,
        lancer: () => {
          etats.push(suivi.etat()?.claude);
          return Promise.resolve(0);
        },
      }),
    );
    expect(etats).toEqual(['limite', 'ok']);
  });

  it('file vide après une panne passée : l’état repasse à « ok »', async () => {
    const suivi = suivrePoste();
    suivi.panne('reseau', new Date(Date.now() - 11 * 60_000));
    await tour(options(osFictif([]), { suivi }));
    expect(suivi.etat()?.claude).toBe('ok');
  });

  describe('fin que le serveur n’a pas reçue', () => {
    const coupure = (os: ReturnType<typeof osFictif>) => {
      const etat: { fin: 'coupee' | 502 | 404 | 'ok' } = { fin: 'coupee' };
      const fetch = ((url: string, init?: RequestInit) => {
        if (!url.endsWith('/fin') || etat.fin === 'ok') return os.fetch(url, init);
        return etat.fin === 'coupee'
          ? Promise.reject(new TypeError('fetch failed'))
          : Promise.resolve(new Response('', { status: etat.fin }));
      }) as unknown as typeof globalThis.fetch;
      return { etat, fetch };
    };

    it.each(['coupee', 502] as const)(
      '%s : gardée en main, puis renvoyée telle quelle au signe de vie suivant',
      async (panne) => {
        const os = osFictif([uneDemande(1)]);
        const { etat, fetch } = coupure(os);
        etat.fin = panne;
        const o = options(os, { fetch, lancer: quiDit('API Error: Connection error.') });
        await expect(tour(o)).rejects.toThrow();
        // Le signe de vie passe quand même, et dit au serveur de ne pas la croire perdue.
        await battement(o);
        expect(os.vers('presence').at(-1)?.corps.enMain).toEqual([uuid(1)]);
        expect(os.vers('/fin')).toEqual([]);
        etat.fin = 'ok';
        await battement(o);
        expect(os.vers('/fin').map((x) => x.corps)).toEqual([
          { instance: 'fictif', tokenId: 't1', remettre: true },
        ]);
        await battement(o);
        expect(os.vers('/fin')).toHaveLength(1);
        expect(os.vers('presence').at(-1)?.corps.enMain).toEqual([]);
      },
    );

    it('renvoi en cours : un autre signe de vie la dit toujours en main, sans la renvoyer', async () => {
      const os = osFictif([uneDemande(1)]);
      const { etat, fetch } = coupure(os);
      const o = options(os, { fetch });
      await expect(tour(o)).rejects.toThrow();
      etat.fin = 'ok';
      let liberer = () => {};
      const lent = new Promise<void>((r) => (liberer = r));
      const envois: string[] = [];
      const lente = (async (url: string, init?: RequestInit) => {
        if (url.endsWith('/fin')) {
          envois.push(url);
          await lent;
        }
        return fetch(url, init);
      }) as unknown as typeof globalThis.fetch;
      const premier = battement({ ...o, fetch: lente });
      await vi.waitFor(() => expect(envois).toHaveLength(1));
      await battement({ ...o, fetch: lente });
      expect(os.vers('presence').at(-1)?.corps.enMain).toEqual([uuid(1)]);
      liberer();
      await premier;
      expect(envois).toHaveLength(1);
      expect(os.vers('presence').at(-1)?.corps.enMain).toEqual([]);
    });

    it('reçue sans que la réponse revienne : reprise, l’ancienne fin ne la coupe pas', async () => {
      const os = osFictif([uneDemande(1)]);
      let repond = false;
      const fetch = (async (url: string, init?: RequestInit) => {
        const reponse = await os.fetch(url, init);
        if (url.endsWith('/fin') && !repond) throw new TypeError('fetch failed');
        return reponse;
      }) as unknown as typeof globalThis.fetch;
      const o = options(os, { fetch, lancer: quiDit('API Error: Connection error.') });
      await expect(tour(o)).rejects.toThrow();
      o.suivi.enPause = () => false;
      let pendant = -1;
      await tour({
        ...o,
        lancer: async () => {
          const avant = os.vers('/fin').length;
          repond = true;
          await battement(o);
          pendant = os.vers('/fin').length - avant;
          return 0;
        },
      });
      expect(pendant).toBe(0);
    });

    it('jamais reçue : oubliée au bout d’une heure, le serveur l’aura fermée', async () => {
      const os = osFictif([uneDemande(1)]);
      const { fetch } = coupure(os);
      const o = options(os, { fetch });
      await expect(tour(o)).rejects.toThrow();
      vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 61 * 60_000 });
      try {
        await battement(o);
        expect(os.vers('presence').at(-1)?.corps.enMain).toEqual([]);
      } finally {
        vi.useRealTimers();
      }
    });

    it('refusée par le serveur : abandonnée, sans insister', async () => {
      const os = osFictif([uneDemande(1)]);
      const { etat, fetch } = coupure(os);
      etat.fin = 404;
      const o = options(os, { fetch });
      await expect(tour(o)).rejects.toThrow('404');
      etat.fin = 'ok';
      await battement(o);
      expect(os.vers('/fin')).toEqual([]);
      expect(os.vers('presence').at(-1)?.corps.enMain).toEqual([]);
    });
  });

  it('ouvre la connexion de Claude quand l’OS le demande, au signe de vie comme en série', async () => {
    const os = osFictif([]);
    let ouvertures = 0;
    const fetch = ((url: string, init?: RequestInit) =>
      url.endsWith('/presence')
        ? Promise.resolve(Response.json({ ok: true, reconnecter: true }))
        : os.fetch(url, init)) as unknown as typeof globalThis.fetch;
    const o = options(os, { fetch, reconnecter: () => (ouvertures += 1) });
    await battement(o);
    expect(ouvertures).toBe(1);
    await tour(o);
    expect(ouvertures).toBe(2);
    await battement(options(os, { reconnecter: () => (ouvertures += 1) }));
    expect(ouvertures).toBe(2);
  });

  it('dit à Claude quelles connexions manquent, pour qu’il n’en fasse pas un échec', () => {
    expect(prompt(uneDemande(1, { absentes: ['agenda'] }))).toMatch(
      /Non branché dans cet espace, c'est normal : agenda\./,
    );
    expect(prompt(uneDemande(1))).not.toMatch(/Non branché/);
  });
});
