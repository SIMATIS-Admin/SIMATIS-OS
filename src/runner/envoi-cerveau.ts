import { execFile } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { lstat, readdir, readFile, realpath } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import type { EnvoiNotes } from '../routines/schema.js';
import { dossiersParDefaut } from './conso/releve.js';
import { lireEcritures } from './conso/lecture.js';

const exec = promisify(execFile);

// Ce que l'OS écrit dans le second cerveau (routines, éditeur de notes) part sur GitHub sans attendre
// quelqu'un. Le dossier sert aussi à Marc et à d'autres sessions : ce qu'ils changent ne part qu'une
// fois le dossier au calme, et rien de ce qui est en cours n'est déplacé ni mis de côté.

const REPRISE_MS = 5 * 60_000;
const ESSAIS = 3;
const LECTURE_MS = 60_000;
// Obsidian enregistre à chaque phrase : on attend que plus rien ne bouge pour envoyer un texte fini.
const CALME_MS = 10 * 60_000;
// Au-delà, c'est plus sûrement un dossier glissé ailleurs par erreur que des notes supprimées exprès.
const SUPPRESSIONS_MAX = 10;
// GitHub refuse un fichier plus lourd, et ce refus bloquerait tous les envois suivants.
const TAILLE_MAX = 100_000_000;
// Restent sur le poste : mots de passe et clés, verrou d'un document Office ouvert.
const JAMAIS = /^(\.env|~\$)|\.(pem|key|p12)$/i;
// Chacun y ajoute ses lignes : en cas d'ajouts des deux côtés, git garde les deux.
const LISTES = ['log.md', 'brain/inbox/index.md', 'brain/idees-en-vrac/index.md'];

// Une session de Claude, dont on lira les écritures une fois finie, ou des fichiers déjà connus.
// `aLaMain` : suppressions comprises, car c'est quelqu'un qui les a voulues.
type Ecriture = { motif: string } & ({ session: string } | { fichiers: string[]; aLaMain?: true });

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
  private lectureLe = 0;
  private calme: { empreinte: string; depuis: number } | null = null;
  private refus: EnvoiNotes | null = null;
  private retenues: EnvoiNotes | null = null;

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

  get echec(): EnvoiNotes | null {
    return this.refus ?? this.retenues;
  }

  // Ce qui a changé dans le dossier sans passer par l'OS : notes reprises dans Obsidian, surtout.
  async releverALaMain(maintenant = new Date()): Promise<void> {
    const t = maintenant.getTime();
    if (t < this.lectureLe) return;
    this.lectureLe = t + LECTURE_MS;
    try {
      // Une routine écrit ou un envoi attend : ces fichiers partiront avec eux.
      const fichiers = this.ecritures.length ? null : await this.changes(maintenant);
      if (!fichiers?.length) {
        this.calme = null;
        return;
      }
      const empreinte = JSON.stringify(fichiers);
      if (this.calme?.empreinte !== empreinte) this.calme = { empreinte, depuis: t };
      if (t - this.calme.depuis < CALME_MS) return;
      this.calme = null;
      this.noter({
        fichiers: fichiers.map((f) => f.chemin),
        motif: 'notes modifiées à la main',
        aLaMain: true,
      });
    } catch (err) {
      this.calme = null;
      console.error('second cerveau : dossier illisible', err instanceof Error ? err.message : '');
    }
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
        await this.envoyer(
          fichiers,
          [...new Set(lot.map((e) => e.motif))].join(' ; '),
          new Set(lot.flatMap((e) => ('aLaMain' in e ? e.fichiers : []))),
        );
      this.ecritures = this.ecritures.filter((e) => !lot.includes(e));
      this.refus = null;
      this.garder();
    } catch (err) {
      this.refus = {
        raison: err instanceof EnvoiRefuse ? err.raison : 'dossier',
        nombre: fichiers.length,
        depuis: this.refus?.depuis ?? maintenant.toISOString(),
      };
      this.repriseLe = maintenant.getTime() + REPRISE_MS;
      const cause = err instanceof EnvoiRefuse ? err.cause : err;
      console.error(
        `second cerveau : envoi reporté (${this.refus.raison})`,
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

  // Fichiers changés à la main et prêts à partir ; null si quelqu'un d'autre s'en occupe.
  private async changes(maintenant: Date) {
    const etat = (await this.etat()).filter(
      // Une barre à la fin : un autre dépôt git rangé dans le dossier.
      ({ chemin }) => !JAMAIS.test(path.basename(chemin)) && !chemin.endsWith('/'),
    );
    const occupe =
      (await this.git('branch', '--show-current')) !== 'main' ||
      this.fusionEnCours() ||
      // Déjà préparé pour un commit : une autre session est en train de faire le sien.
      etat.some(({ code }) => !' ?'.includes(code.charAt(0)));
    if (occupe) {
      this.retenir(etat.length ? ['dossier', etat.length] : null, maintenant);
      return null;
    }
    const lus = await Promise.all(
      etat.map(async ({ code, chemin }) => {
        if (code.includes('D')) return { chemin, supprime: true, taille: 0, date: 0 };
        const s = await lstat(path.join(this.dossier, chemin));
        return { chemin, supprime: false, taille: s.size, date: s.mtimeMs };
      }),
    );
    const disparues = lus.filter((f) => f.supprime).length;
    const nouvelles = etat.filter(({ code }) => code === '??').length;
    const lourds = lus.filter((f) => f.taille > TAILLE_MAX).length;
    // Une note déplacée compte comme une disparue et une nouvelle.
    const trop = disparues - nouvelles > SUPPRESSIONS_MAX;
    this.retenir(
      trop ? ['suppressions', disparues] : lourds ? ['volume', lourds] : null,
      maintenant,
    );
    return trop ? null : lus.filter((f) => f.taille <= TAILLE_MAX);
  }

  private retenir(retenue: [EnvoiNotes['raison'], number] | null, maintenant: Date) {
    if (!retenue) {
      this.retenues = null;
      return;
    }
    const [raison, nombre] = retenue;
    const depuis =
      this.retenues?.raison === raison ? this.retenues.depuis : maintenant.toISOString();
    this.retenues = { raison, nombre, depuis };
  }

  private async git(...args: string[]): Promise<string> {
    const { stdout } = await exec(
      'git',
      [
        '-C',
        this.dossier,
        '--literal-pathspecs',
        // Une simple lecture ne doit pas gêner une commande git lancée à côté.
        '--no-optional-locks',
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

  private async envoyer(fichiers: string[], motif: string, supprimables: Set<string>) {
    // Rebase en cours (branche vide), fusion en cours ou autre branche : quelqu'un travaille ici.
    if ((await this.git('branch', '--show-current')) !== 'main' || this.fusionEnCours())
      throw new EnvoiRefuse('dossier');
    const modifies = await this.modifies(fichiers, supprimables);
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

  // Une note écrite par l'OS puis supprimée ou déplacée ne le regarde plus.
  private async modifies(fichiers: string[], supprimables: Set<string>) {
    return (await this.etat(fichiers))
      .filter(({ code, chemin }) => !code.includes('D') || supprimables.has(chemin))
      .map(({ chemin }) => chemin);
  }

  private async etat(fichiers: string[] = []) {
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
      .filter(Boolean)
      .map((l) => ({ code: l.slice(0, 2), chemin: l.slice(3) }));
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
