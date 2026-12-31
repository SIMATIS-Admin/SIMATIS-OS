import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import {
  appendFile,
  cp,
  mkdir,
  mkdtemp,
  readFile,
  rename,
  rm,
  truncate,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { EnvoiCerveau } from './envoi-cerveau.js';
import { suivrePoste } from './poste.js';
import { battement, tour, tourEnvoi } from './runner.js';

// Vrais dépôts git, dans un dossier temporaire : « github » (nu), le Mac et un autre poste.
let racine: string;
let github: string;
let mac: string;
let autre: string;
let sessions: string;

const git = (dossier: string, ...args: string[]) =>
  execFileSync(
    'git',
    ['-C', dossier, '-c', 'user.name=Test', '-c', 'user.email=test@localhost', ...args],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
  ).trimEnd();
const ecrire = async (dossier: string, chemin: string, texte: string) => {
  await mkdir(path.dirname(path.join(dossier, chemin)), { recursive: true });
  await writeFile(path.join(dossier, chemin), texte);
};
const lire = (dossier: string, chemin: string) => readFile(path.join(dossier, chemin), 'utf8');
const journal = async (dossier: string, ligne: string) => {
  const [titre, ...suite] = (await lire(dossier, 'log.md')).split('\n\n');
  await ecrire(dossier, 'log.md', [titre, `- ${ligne}`, ...suite].join('\n\n'));
};
const publier = (dossier: string, ...fichiers: string[]) => {
  git(dossier, 'add', '--', ...fichiers);
  git(dossier, 'commit', '-qm', 'Ailleurs');
  git(dossier, 'push', '-q', 'origin', 'main');
};
const surGithub = (chemin: string) => git(github, 'show', `main:${chemin}`);
const commits = () => git(github, 'log', '--format=%s', 'main').split('\n');
const dernierContenu = () =>
  git(github, 'show', '--format=', '--name-only', 'main').split('\n').sort();
// Trace laissée par Claude Code : un bloc « tool_use » par fichier écrit.
const trace = async (session: string, fichiers: string[], sousAgent?: string) => {
  const chemin = sousAgent ? `projet/${session}/subagents/${sousAgent}` : `projet/${session}`;
  await ecrire(
    sessions,
    `${chemin}.jsonl`,
    fichiers
      .map(
        (file_path) =>
          `${JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Edit', input: { file_path } }] } })}\n`,
      )
      .join(''),
  );
};
const nouvelEnvoi = () => new EnvoiCerveau(mac, sessions);

// Les dépôts de départ se préparent une fois, puis se copient : chaque test a les siens.
let modele: string;
beforeAll(async () => {
  modele = await mkdtemp(path.join(tmpdir(), 'modele-cerveau-'));
  const [nu, clone] = [path.join(modele, 'github.git'), path.join(modele, 'mac')];
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', nu]);
  execFileSync('git', ['clone', '-q', nu, clone], { stdio: 'ignore' });
  git(clone, 'checkout', '-q', '-B', 'main');
  await ecrire(clone, 'log.md', '# Journal\n\n- Début\n');
  await ecrire(clone, 'brain/note.md', '# Note fictive\n');
  await ecrire(clone, 'brain/autre.md', '# Autre note fictive\n');
  await ecrire(clone, '.gitignore', 'prive/\n');
  publier(clone, 'log.md', 'brain/note.md', 'brain/autre.md', '.gitignore');
  git(clone, 'remote', 'set-url', 'origin', '../github.git');
  await cp(clone, path.join(modele, 'autre'), { recursive: true });
});
afterAll(() => rm(modele, { recursive: true, force: true }));

beforeEach(async () => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  racine = await mkdtemp(path.join(tmpdir(), 'envoi cerveau-'));
  await cp(modele, racine, { recursive: true });
  [github, mac, autre, sessions] = ['github.git', 'mac', 'autre', 'sessions'].map((d) =>
    path.join(racine, d),
  ) as [string, string, string, string];
});
afterEach(async () => {
  vi.restoreAllMocks();
  await rm(racine, { recursive: true, force: true });
});

describe('envoi des notes écrites par l’OS', () => {
  it('envoie la note et le journal, et laisse le travail des autres tel quel', async () => {
    await ecrire(mac, 'brain/autre.md', '# En cours de rédaction\n');
    await ecrire(mac, 'brain/brouillon.md', '# Brouillon\n');
    git(mac, 'add', '--', 'brain/brouillon.md');
    await ecrire(mac, 'brain/note.md', '# Note modifiée\n');
    await journal(mac, 'note modifiée');
    const envoi = nouvelEnvoi();
    envoi.ajouter(['brain/note.md', 'log.md'], 'note modifiée dans l’OS');
    await envoi.passer();

    expect(surGithub('brain/note.md')).toBe('# Note modifiée');
    expect(dernierContenu()).toEqual(['brain/note.md', 'log.md']);
    expect(commits()[0]).toBe('OS : note modifiée dans l’OS');
    expect(git(mac, 'status', '--porcelain').split('\n').sort()).toEqual([
      ' M brain/autre.md',
      'A  brain/brouillon.md',
    ]);
    expect(envoi.echec).toBeNull();
  });

  it('envoie une note nouvelle, accents et espaces compris', async () => {
    await ecrire(mac, 'brain/idées/Idée à trier.md', '# Idée\n');
    const envoi = nouvelEnvoi();
    envoi.ajouter(['brain/idées/Idée à trier.md'], 'idée ajoutée');
    await envoi.passer();
    expect(surGithub('brain/idées/Idée à trier.md')).toBe('# Idée');
  });

  it('ne crée pas de commit quand rien n’a changé, ni pour un fichier ignoré par git', async () => {
    await ecrire(mac, 'prive/secret.md', 'x\n');
    const envoi = nouvelEnvoi();
    envoi.ajouter(['brain/note.md', 'prive/secret.md'], 'rien');
    await envoi.passer();
    expect(commits()).toHaveLength(1);
    expect(envoi.echec).toBeNull();
    expect(envoi.aEnvoyer()).toBe(false);
  });

  it('ne publie pas la suppression d’une note déplacée entre-temps', async () => {
    const envoi = nouvelEnvoi();
    envoi.ajouter(['brain/note.md'], 'note modifiée');
    await rename(path.join(mac, 'brain/note.md'), path.join(mac, 'brain/rangee.md'));
    await envoi.passer();
    expect(commits()).toHaveLength(1);
    expect(envoi.echec).toBeNull();
  });
});

describe('ce qu’une routine a écrit', () => {
  it('se lit dans la trace de Claude, sous-agents compris, et rien d’autre ne part', async () => {
    const envoi = nouvelEnvoi();
    envoi.commencer('s1', 'Routine Inbox · Atelier Fictif');
    await ecrire(mac, 'brain/note.md', '# Par la routine\n');
    await ecrire(mac, 'brain/sous.md', '# Par un sous-agent\n');
    await ecrire(mac, 'brain/autre.md', '# Par une autre session, au même moment\n');
    await trace('s1', [path.join(mac, 'brain/note.md'), '/ailleurs/fichier.md']);
    await trace('s1', [path.join(mac, 'brain/sous.md')], 'agent-1');
    await envoi.passer();
    expect(commits()).toHaveLength(1); // La routine travaille encore.

    envoi.terminer('s1');
    await envoi.passer();
    expect(dernierContenu()).toEqual(['brain/note.md', 'brain/sous.md']);
    expect(commits()[0]).toBe('OS : Routine Inbox · Atelier Fictif');
    expect(git(mac, 'status', '--porcelain')).toBe(' M brain/autre.md');
  });

  it('part quand même si l’exécuteur a été relancé pendant la routine', async () => {
    nouvelEnvoi().commencer('s2', 'Routine Inbox · Atelier Fictif');
    await ecrire(mac, 'brain/note.md', '# Avant la coupure\n');
    await trace('s2', [path.join(mac, 'brain/note.md')]);
    const relance = nouvelEnvoi();
    expect(relance.aEnvoyer()).toBe(true);
    await relance.passer();
    expect(surGithub('brain/note.md')).toBe('# Avant la coupure');
    expect(nouvelEnvoi().aEnvoyer()).toBe(false);
  });
});

describe('GitHub en avance sur le Mac', () => {
  it('réunit les deux journaux sans perdre une ligne', async () => {
    await journal(autre, 'écrit ailleurs');
    publier(autre, 'log.md');
    await journal(mac, 'écrit ici');
    const envoi = nouvelEnvoi();
    envoi.ajouter(['log.md'], 'note modifiée');
    await envoi.passer();
    expect(surGithub('log.md')).toContain('- écrit ailleurs');
    expect(surGithub('log.md')).toContain('- écrit ici');
    expect(git(mac, 'status', '--porcelain')).toBe('');
  });

  it('passe aussi quand un autre travail est en cours dans le dossier, sans y toucher', async () => {
    await journal(autre, 'écrit ailleurs');
    publier(autre, 'log.md');
    await ecrire(mac, 'brain/autre.md', '# En cours de rédaction\n');
    await ecrire(mac, 'brain/note.md', '# Note modifiée\n');
    const envoi = nouvelEnvoi();
    envoi.ajouter(['brain/note.md'], 'note modifiée');
    await envoi.passer();
    expect(envoi.echec).toBeNull();
    expect(surGithub('brain/note.md')).toBe('# Note modifiée');
    expect(surGithub('log.md')).toContain('- écrit ailleurs');
    expect(await lire(mac, 'brain/autre.md')).toBe('# En cours de rédaction\n');
    expect(git(mac, 'stash', 'list')).toBe('');
  });

  it('attend quand la reprise écraserait un travail en cours', async () => {
    await ecrire(autre, 'brain/autre.md', '# Ailleurs\n');
    publier(autre, 'brain/autre.md');
    await ecrire(mac, 'brain/autre.md', '# En cours de rédaction\n');
    await ecrire(mac, 'brain/note.md', '# Note modifiée\n');
    const envoi = nouvelEnvoi();
    envoi.ajouter(['brain/note.md'], 'note modifiée');
    await envoi.passer();
    expect(envoi.echec).toMatchObject({ raison: 'dossier', nombre: 1 });
    expect(await lire(mac, 'brain/autre.md')).toBe('# En cours de rédaction\n');
    expect(await lire(mac, 'brain/note.md')).toBe('# Note modifiée\n');
  });

  it('même note changée des deux côtés : rien n’est perdu, l’échec est dit', async () => {
    await ecrire(autre, 'brain/note.md', '# Version ailleurs\n');
    publier(autre, 'brain/note.md');
    await ecrire(mac, 'brain/note.md', '# Version du Mac\n');
    const envoi = nouvelEnvoi();
    envoi.ajouter(['brain/note.md'], 'note modifiée');
    await envoi.passer();
    expect(envoi.echec).toMatchObject({ raison: 'conflit', nombre: 1 });
    expect(await lire(mac, 'brain/note.md')).toBe('# Version du Mac\n');
    expect(surGithub('brain/note.md')).toBe('# Version ailleurs');
    expect(existsSync(path.join(mac, '.git', 'MERGE_HEAD'))).toBe(false);
    expect(git(mac, 'status', '--porcelain')).toBe('');
  });
});

describe('envoi impossible', () => {
  it('garde les notes, retente après cinq minutes et oublie l’échec une fois passé', async () => {
    await rename(github, `${github}-absent`);
    await ecrire(mac, 'brain/note.md', '# Note modifiée\n');
    const envoi = nouvelEnvoi();
    envoi.ajouter(['brain/note.md'], 'note modifiée');
    const debut = new Date('2026-10-08T08:00:00Z');
    const apres = (minutes: number) => new Date(debut.getTime() + minutes * 60_000);
    await envoi.passer(debut);
    const echec = { raison: 'github', nombre: 1, depuis: debut.toISOString() };
    expect(envoi.echec).toEqual(echec);

    await envoi.passer(apres(5));
    expect(envoi.echec).toEqual(echec);

    await rename(`${github}-absent`, github);
    expect(envoi.aEnvoyer(apres(7))).toBe(false);
    expect(envoi.aEnvoyer(apres(10))).toBe(true);
    await envoi.passer(apres(10));
    expect(envoi.echec).toBeNull();
    expect(surGithub('brain/note.md')).toBe('# Note modifiée');
    expect(commits()).toHaveLength(2);
  });

  it('n’enregistre rien hors de la branche main', async () => {
    git(mac, 'checkout', '-q', '-b', 'essai');
    await ecrire(mac, 'brain/note.md', '# Note modifiée\n');
    const envoi = nouvelEnvoi();
    envoi.ajouter(['brain/note.md'], 'note modifiée');
    await envoi.passer();
    expect(envoi.echec).toMatchObject({ raison: 'dossier' });
    expect(git(mac, 'status', '--porcelain')).toBe(' M brain/note.md');
  });

  it('n’interrompt pas une fusion commencée par quelqu’un d’autre', async () => {
    await ecrire(autre, 'brain/autre.md', '# Ailleurs\n');
    publier(autre, 'brain/autre.md');
    await ecrire(mac, 'brain/autre.md', '# Ici\n');
    git(mac, 'commit', '-qam', 'Ici');
    git(mac, 'fetch', '-q');
    expect(() => git(mac, 'merge', 'origin/main')).toThrow();
    await ecrire(mac, 'brain/note.md', '# Note modifiée\n');
    const envoi = nouvelEnvoi();
    envoi.ajouter(['brain/note.md'], 'note modifiée');
    await envoi.passer();
    expect(envoi.echec).toMatchObject({ raison: 'dossier' });
    expect(existsSync(path.join(mac, '.git', 'MERGE_HEAD'))).toBe(true);
  });

  it('un fichier d’attente illisible n’empêche pas l’exécuteur de démarrer', async () => {
    await appendFile(path.join(mac, '.git', 'simatis-envoi.json'), '{coupé');
    expect(nouvelEnvoi().aEnvoyer()).toBe(false);
  });
});

describe('notes modifiées à la main', () => {
  const debut = new Date('2026-10-08T08:00:00Z');
  const apres = (minutes: number) => new Date(debut.getTime() + minutes * 60_000);
  // L'exécuteur passe toutes les dix secondes ; une lecture par minute suffit à l'imiter.
  const suivre = async (envoi: EnvoiCerveau, de: number, a: number) => {
    for (let m = de; m <= a; m++) {
      await envoi.releverALaMain(apres(m));
      if (envoi.aEnvoyer(apres(m))) await envoi.passer(apres(m));
    }
  };

  it('partent toutes seules quand plus rien ne bouge depuis dix minutes', async () => {
    const envoi = nouvelEnvoi();
    await ecrire(mac, 'brain/note.md', '# Note en cours\n');
    await suivre(envoi, 0, 9);
    await ecrire(mac, 'brain/note.md', '# Note finie, un peu plus longue\n');
    await ecrire(mac, 'brain/idées/Nouvelle idée.md', '# Idée\n');
    await suivre(envoi, 10, 19);
    expect(commits()).toHaveLength(1);

    await suivre(envoi, 20, 20);
    expect(surGithub('brain/note.md')).toBe('# Note finie, un peu plus longue');
    expect(surGithub('brain/idées/Nouvelle idée.md')).toBe('# Idée');
    expect(commits()[0]).toBe('OS : notes modifiées à la main');
    expect(git(mac, 'status', '--porcelain')).toBe('');
    expect(envoi.echec).toBeNull();
  });

  it('une note renommée ou supprimée l’est aussi sur GitHub', async () => {
    await rename(path.join(mac, 'brain/note.md'), path.join(mac, 'brain/rangee.md'));
    await rm(path.join(mac, 'brain/autre.md'));
    await suivre(nouvelEnvoi(), 0, 10);
    expect(git(github, 'ls-tree', '-r', '--name-only', 'main').split('\n').sort()).toEqual([
      '.gitignore',
      'brain/rangee.md',
      'log.md',
    ]);
  });

  it('beaucoup de notes disparues d’un coup : rien ne part, et l’OS le dit', async () => {
    const notes = Array.from({ length: 11 }, (_, i) => `brain/lot/${i}.md`);
    for (const n of notes) await ecrire(mac, n, `# ${n}\n`);
    publier(mac, ...notes);
    await rm(path.join(mac, 'brain/lot'), { recursive: true });
    const envoi = nouvelEnvoi();
    await suivre(envoi, 0, 11);
    expect(surGithub('brain/lot/0.md')).toBe('# brain/lot/0.md');
    expect(envoi.echec).toEqual({
      raison: 'suppressions',
      nombre: 11,
      depuis: debut.toISOString(),
    });

    git(mac, 'checkout', '-q', '--', 'brain/lot');
    await suivre(envoi, 12, 12);
    expect(envoi.echec).toBeNull();
  });

  it('un dossier de notes déplacé n’est pas pris pour une disparition', async () => {
    const notes = Array.from({ length: 11 }, (_, i) => `brain/lot/${i}.md`);
    for (const n of notes) await ecrire(mac, n, `# ${n}\n`);
    publier(mac, ...notes);
    await rename(path.join(mac, 'brain/lot'), path.join(mac, 'brain/range'));
    await suivre(nouvelEnvoi(), 0, 10);
    expect(surGithub('brain/range/3.md')).toBe('# brain/lot/3.md');
  });

  it('un fichier trop lourd pour GitHub reste sur le Mac, le reste part', async () => {
    await ecrire(mac, 'sources/film.mov', '');
    await truncate(path.join(mac, 'sources/film.mov'), 100_000_001);
    await ecrire(mac, 'brain/note.md', '# Note modifiée\n');
    const envoi = nouvelEnvoi();
    await suivre(envoi, 0, 10);
    expect(dernierContenu()).toEqual(['brain/note.md']);
    expect(envoi.echec).toMatchObject({ raison: 'volume', nombre: 1 });
  });

  it('laisse de côté le verrou d’un document Word ouvert', async () => {
    await ecrire(mac, 'Claude outputs/~$contrat.docx', 'x');
    await suivre(nouvelEnvoi(), 0, 10);
    expect(commits()).toHaveLength(1);
  });

  it('n’envoie jamais un fichier de mots de passe ou de clés posé dans le dossier', async () => {
    for (const f of ['.env', 'outils/.env.local', 'outils/serveur.pem', 'outils/serveur.key'])
      await ecrire(mac, f, 'fictif\n');
    await ecrire(mac, 'brain/note.md', '# Note modifiée\n');
    await suivre(nouvelEnvoi(), 0, 10);
    expect(dernierContenu()).toEqual(['brain/note.md']);
  });

  it('attend tant qu’une autre session prépare son propre envoi, et le dit si cela dure', async () => {
    await ecrire(mac, 'brain/note.md', '# Par une session\n');
    git(mac, 'add', '--', 'brain/note.md');
    await ecrire(mac, 'brain/autre.md', '# Aussi\n');
    const envoi = nouvelEnvoi();
    await suivre(envoi, 0, 11);
    expect(commits()).toHaveLength(1);
    expect(git(mac, 'status', '--porcelain').split('\n')).toEqual([
      ' M brain/autre.md',
      'M  brain/note.md',
    ]);
    const echec = { raison: 'dossier', nombre: 2, depuis: debut.toISOString() };
    expect(envoi.echec).toEqual(echec);

    git(mac, 'reset', '-q');
    await suivre(envoi, 12, 22);
    expect(surGithub('brain/note.md')).toBe('# Par une session');
    expect(envoi.echec).toBeNull();
  });

  it('hors de la branche main, rien ne part et l’OS le dit', async () => {
    git(mac, 'checkout', '-q', '-b', 'essai');
    const envoi = nouvelEnvoi();
    await suivre(envoi, 0, 1);
    expect(envoi.echec).toBeNull(); // Aucune note en attente : rien à dire.
    await ecrire(mac, 'brain/note.md', '# Note modifiée\n');
    await suivre(envoi, 2, 13);
    expect(commits()).toHaveLength(1);
    expect(envoi.echec).toMatchObject({ raison: 'dossier', nombre: 1 });
  });

  it('attend la fin d’une routine qui écrit dans le dossier', async () => {
    const envoi = nouvelEnvoi();
    envoi.commencer('s1', 'Routine Inbox');
    await ecrire(mac, 'brain/note.md', '# Moitié de routine\n');
    await suivre(envoi, 0, 11);
    expect(commits()).toHaveLength(1);
  });

  it('un dossier illisible n’empêche pas l’envoi de ce que l’OS a écrit', async () => {
    await rename(path.join(mac, '.git'), path.join(mac, 'git-absent'));
    await expect(nouvelEnvoi().releverALaMain(debut)).resolves.toBeUndefined();
  });
});

describe('dans l’exécuteur', () => {
  const os = () => {
    const presences: { etat?: { notes?: unknown } }[] = [];
    const demandes = [
      {
        id: '00000000-0000-4000-8000-000000000001',
        instance: 'fictif',
        nom: 'Atelier Fictif',
        routine: 'inbox',
        libelle: 'Inbox',
        skill: 'alimenter-inbox',
        cerveau: true,
      },
    ];
    const fetch = ((url: string, init?: RequestInit) => {
      if (url.endsWith('/presence')) presences.push(JSON.parse(init?.body as string) as object);
      const reponse = url.endsWith('/demandes')
        ? demandes.splice(0)
        : url.endsWith('/demarrer')
          ? { tokenId: 't1', token: 'jeton-fictif' }
          : { ok: true };
      return Promise.resolve(Response.json(reponse));
    }) as unknown as typeof globalThis.fetch;
    return { presences, fetch };
  };
  const options = (faux: ReturnType<typeof os>) => ({
    base: 'http://os.test',
    token: 'runner',
    claude: 'claude-fictif',
    cerveau: mac,
    envoi: nouvelEnvoi(),
    fetch: faux.fetch,
    suivi: suivrePoste(),
    eveille: () => Promise.resolve(true),
    connexion: () => Promise.resolve({ connecte: true }),
    poste: () => Promise.resolve({ nom: 'poste', claude: '2.1', skills: ['alimenter-inbox'] }),
    // Un arrêt en erreur ne change rien : ce que la routine a déjà écrit doit partir.
    lancer: async (_c: string, args: string[]) => {
      await ecrire(mac, 'brain/note.md', '# Par la routine\n');
      await trace(args[args.indexOf('--session-id') + 1] ?? '', [path.join(mac, 'brain/note.md')]);
      return 1;
    },
  });

  it('une routine finie voit ses notes partir au passage suivant', async () => {
    const o = options(os());
    await tour(o);
    await tourEnvoi({ ...o, eveille: () => Promise.resolve(false) });
    expect(commits()).toHaveLength(1); // Réveil de maintenance : le réseau n'est pas fiable.
    await tourEnvoi(o);
    expect(surGithub('brain/note.md')).toBe('# Par la routine');
    expect(commits()[0]).toBe('OS : Routine Inbox · Atelier Fictif');
  });

  it('une note modifiée à la main part avec les passages de l’exécuteur', async () => {
    const o = options(os());
    await ecrire(mac, 'brain/note.md', '# À la main\n');
    await tourEnvoi(o, new Date('2026-10-08T08:00:00Z'));
    expect(commits()).toHaveLength(1);
    await tourEnvoi(o, new Date('2026-10-08T08:10:00Z'));
    expect(surGithub('brain/note.md')).toBe('# À la main');
  });

  it('un envoi impossible est dit à l’OS avec le signe de vie, puis retiré', async () => {
    const faux = os();
    const o = options(faux);
    await tour(o);
    await rename(github, `${github}-absent`);
    await tourEnvoi(o);
    await battement(o);
    expect(faux.presences.at(-1)?.etat?.notes).toMatchObject({ raison: 'github', nombre: 1 });
    await rename(`${github}-absent`, github);
    await tourEnvoi(o, new Date(Date.now() + 5 * 60_000));
    await battement(o);
    expect(faux.presences.at(-1)?.etat).toMatchObject({ claude: 'ok' });
    expect(faux.presences.at(-1)?.etat?.notes).toBeUndefined();
  });
});
