import { execFile } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { readdir, readFile, realpath } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import type { EnvoiNotes } from '../routines/schema.js';
import { dossiersParDefaut } from './conso/releve.js';
import { lireEcritures } from './conso/lecture.js';

const exec = promisify(execFile);

// Ce que l'OS écrit dans le second cerveau (routines, éditeur de notes) part sur GitHub sans attendre
// quelqu'un. Le dossier sert aussi à Marc et à d'autres sessions : seuls les fichiers écrits par l'OS
// sont enregistrés, et rien de ce qui est en cours à côté n'est déplacé ni mis de côté.

const REPRISE_MS = 5 * 60_000;
const ESSAIS = 3;
// Chacun y ajoute ses lignes : en cas d'ajouts des deux côtés, git garde les deux.
const LISTES = ['log.md', 'brain/inbox/index.md', 'brain/idees-en-vrac/index.md'];

// Une session de Claude, dont on lira les écritures une fois finie, ou des fichiers déjà connus.
type Ecriture = { motif: string } & ({ session: string } | { fichiers: string[] });

class EnvoiRefuse extends Error {
  constructor(
    readonly raison: EnvoiNotes['raison'],
    cause?: unknown,
  ) {
    super(raison, { cause });
  }
}

export class EnvoiCerveau {
  private ecritures: Ecriture[];
  private readonly enCours = new Set<string>();
  private readonly attente: string;
  private repriseLe = 0;
  echec: EnvoiNotes | null = null;

  constructor(
    private readonly dossier: string,
    private readonly sessions = dossiersParDefaut().claude,
  ) {
    // Dans .git : gardé d'un démarrage à l'autre, jamais envoyé.
    this.attente = path.join(dossier, '.git', 'simatis-envoi.json');
    this.ecritures = this.relire();
  }

  // Notée avant le lancement : si l'exécuteur est relancé en route, ce qui a été écrit part quand même.
  commencer(session: string, motif: string) {
    this.enCours.add(session);
    this.noter({ session, motif });
  }

  terminer(session: string) {
    this.enCours.delete(session);
  }

  ajouter(fichiers: string[], motif: string) {
    this.noter({ fichiers, motif });
  }

  aEnvoyer(maintenant = new Date()) {
    return maintenant.getTime() >= this.repriseLe && this.pretes().length > 0;
  }

  async passer(maintenant = new Date()): Promise<void> {
    const lot = this.pretes();
    let fichiers: string[] = [];
    try {
      fichiers = [...new Set((await Promise.all(lot.map((e) => this.fichiersDe(e)))).flat())];
      if (fichiers.length)
        await this.envoyer(fichiers, [...new Set(lot.map((e) => e.motif))].join(' ; '));
      this.ecritures = this.ecritures.filter((e) => !lot.includes(e));
      this.echec = null;
      this.garder();
    } catch (err) {
      this.echec = {
        raison: err instanceof EnvoiRefuse ? err.raison : 'dossier',
        nombre: fichiers.length,
        depuis: this.echec?.depuis ?? maintenant.toISOString(),
      };
      this.repriseLe = maintenant.getTime() + REPRISE_MS;
      const cause = err instanceof EnvoiRefuse ? err.cause : err;
      console.error(
        `second cerveau : envoi reporté (${this.echec.raison})`,
        cause instanceof Error ? cause.message : '',
      );
    }
  }

  private pretes() {
    return this.ecritures.filter((e) => !('session' in e && this.enCours.has(e.session)));
  }

  private noter(e: Ecriture) {
    this.ecritures.push(e);
    this.garder();
  }

  private relire(): Ecriture[] {
    try {
      const lu: unknown = JSON.parse(readFileSync(this.attente, 'utf8'));
      return Array.isArray(lu) ? (lu as Ecriture[]) : [];
    } catch {
      return [];
    }
  }

  private garder() {
    try {
      writeFileSync(this.attente, JSON.stringify(this.ecritures));
    } catch (err) {
      // La mémoire suffit tant que l'exécuteur tourne : une routine ne s'arrête pas pour cela.
      console.error('second cerveau : attente non gardée', err instanceof Error ? err.message : '');
    }
  }

  private async fichiersDe(e: Ecriture): Promise<string[]> {
    if ('fichiers' in e) return e.fichiers;
    const chemins = await fichiersEcrits(this.sessions, e.session);
    const racines = [this.dossier, await realpath(this.dossier).catch(() => this.dossier)];
    return chemins.flatMap((chemin) => {
      const dedans = racines
        .map((r) => path.relative(r, chemin))
        .find((r) => r && !r.startsWith('..') && !path.isAbsolute(r));
      return dedans ?? [];
    });
  }

  private async git(...args: string[]): Promise<string> {
    const { stdout } = await exec(
      'git',
      [
        '-C',
        this.dossier,
        '--literal-pathspecs',
        '-c',
        'user.name=SIMATIS OS',
        '-c',
        'user.email=os@localhost',
        '-c',
        `core.attributesFile=${this.attributs}`,
        ...args,
      ],
      {
        timeout: 60_000,
        maxBuffer: 10_000_000,
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
      },
    );
    return stdout.trimEnd();
  }

  private get attributs() {
    return path.join(this.dossier, '.git', 'simatis-attributs');
  }

  private async envoyer(fichiers: string[], motif: string) {
    // Rebase en cours (branche vide), fusion en cours ou autre branche : quelqu'un travaille ici.
    if ((await this.git('branch', '--show-current')) !== 'main' || this.fusionEnCours())
      throw new EnvoiRefuse('dossier');
    const modifies = await this.modifies(fichiers);
    if (modifies.length) {
      await this.git('add', '--', ...modifies);
      await this.git('commit', '-q', '-m', `OS : ${motif}`, '--only', '--', ...modifies);
    }
    for (let essai = 1; await this.reste(); essai++) {
      try {
        await this.git('push', '-q', 'origin', 'HEAD:main');
        return;
      } catch (err) {
        // Un autre poste a pu envoyer entre-temps : on reprend ses notes et on recommence.
        if (essai === ESSAIS) throw new EnvoiRefuse('github', err);
      }
    }
  }

  // Une note supprimée ou déplacée depuis ne regarde plus l'OS.
  private async modifies(fichiers: string[]) {
    const etat = await this.git(
      'status',
      '--porcelain',
      '-z',
      '--no-renames',
      '--untracked-files=all',
      '--',
      ...fichiers,
    );
    return etat
      .split('\0')
      .filter((l) => l && !l.slice(0, 2).includes('D'))
      .map((l) => l.slice(3));
  }

  // Reprend d'abord ce que GitHub a de plus, puis dit s'il reste quelque chose à envoyer.
  private async reste() {
    try {
      await this.git('fetch', '-q', 'origin', 'main');
    } catch (err) {
      throw new EnvoiRefuse('github', err);
    }
    if (await this.ecart('HEAD..origin/main')) await this.reprendre();
    return (await this.ecart('origin/main..HEAD')) > 0;
  }

  private async ecart(plage: string) {
    return Number(await this.git('rev-list', '--count', plage));
  }

  // Une fusion, pas un rebase : elle laisse en place les fichiers que d'autres modifient, et n'efface
  // jamais une ligne écrite pendant qu'elle passe. Essayée d'abord hors du dossier, pour qu'une note
  // ouverte ne se remplisse pas de marques de conflit.
  private async reprendre() {
    writeFileSync(this.attributs, LISTES.map((l) => `${l} merge=union\n`).join(''));
    try {
      await this.git('merge-tree', '--write-tree', 'HEAD', 'origin/main');
    } catch (err) {
      throw new EnvoiRefuse((err as { code?: unknown }).code === 1 ? 'conflit' : 'dossier', err);
    }
    try {
      await this.git('merge', '-q', '-m', 'OS : nouveautés de GitHub', 'origin/main');
    } catch (err) {
      if (this.fusionEnCours()) await this.git('merge', '--abort');
      throw new EnvoiRefuse('dossier', err);
    }
  }

  private fusionEnCours() {
    return existsSync(path.join(this.dossier, '.git', 'MERGE_HEAD'));
  }
}

// Claude Code garde une trace par session, et une par sous-agent : <projet>/<session>.jsonl et
// <projet>/<session>/subagents/*.jsonl.
async function fichiersEcrits(racine: string, session: string): Promise<string[]> {
  const chemins: string[] = [];
  for (const projet of await readdir(racine).catch(() => [])) {
    const base = path.join(racine, projet, session);
    const agents = path.join(base, 'subagents');
    chemins.push(
      `${base}.jsonl`,
      ...(await readdir(agents).catch(() => [])).map((f) => path.join(agents, f)),
    );
  }
  const traces = await Promise.all(chemins.map((c) => readFile(c, 'utf8').catch(() => null)));
  const lues = traces.filter((t) => t !== null);
  if (!lues.length) console.error('second cerveau : aucune trace de la session', session);
  return lues.flatMap(lireEcritures);
}
