import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { empreinte, type NoteAutis } from './store.js';

const exec = promisify(execFile);
const lire = async (f: string, secours = '') => {
  try {
    return await readFile(f, 'utf8');
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return secours;
    throw e;
  }
};
const slug = (s: string) =>
  s
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 50) || 'note';

export class ExportCerveauAutis {
  private suite: Promise<unknown> = Promise.resolve();
  constructor(readonly dossier: string) {}
  // Un envoi et une mise à jour simultanés se disputeraient le même clone.
  private enFile<T>(action: () => Promise<T>): Promise<T> {
    const suivante = this.suite.catch(() => undefined).then(action);
    this.suite = suivante;
    return suivante;
  }
  private async git(...args: string[]) {
    return (
      await exec('git', ['-C', this.dossier, ...args], {
        timeout: 60_000,
        maxBuffer: 1_000_000,
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
      })
    ).stdout.trimEnd();
  }
  /** Ramène les fiches des autres postes. Ne réécrit rien : un envoi à reprendre reste intact. */
  actualiser(): Promise<void> {
    return this.enFile(async () => {
      await this.git('pull', '--ff-only', 'origin', 'main');
    });
  }
  envoyer(note: NoteAutis): Promise<string> {
    return this.enFile(() => this.deposer(note));
  }
  private async deposer(note: NoteAutis): Promise<string> {
    const envoi = note.envoi;
    if (!envoi) throw new Error('Envoi non demandé');
    const titre = envoi.titre.replace(/[\r\n]+/g, ' ');
    const jour = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(
      new Date(note.creeLe),
    );
    const chemin =
      envoi.chemin ?? `brain/inbox/${jour}_autis-${slug(titre)}-${note.id.slice(0, 8)}.md`;
    if (!/^brain\/inbox\/[a-z0-9_-]+\.md$/.test(chemin)) throw new Error('Chemin inattendu');
    const fichiers = [chemin, 'brain/inbox/index.md', 'log.md'];
    const branche = await this.git('branch', '--show-current');
    if (branche !== 'main') throw new Error('Le second cerveau doit être sur main');
    // Ce clone est dédié à Autis. Les deux index concatènent les ajouts concurrents des autres postes.
    const info = await this.git('rev-parse', '--git-path', 'info/attributes');
    await mkdir(path.dirname(path.resolve(this.dossier, info)), { recursive: true });
    const attributs = await lire(path.resolve(this.dossier, info));
    if (!attributs.includes('# Autis'))
      await writeFile(
        path.resolve(this.dossier, info),
        `${attributs}\n# Autis\nlog.md merge=union\nbrain/inbox/index.md merge=union\n`,
      );
    const statut = await this.git('status', '--porcelain');
    if (
      statut
        .split('\n')
        .filter(Boolean)
        .some((l) => !fichiers.includes(l.slice(3)))
    )
      throw new Error('Modifications étrangères dans le clone Autis');
    await this.git('pull', '--rebase', '--autostash', 'origin', 'main');
    const absolu = path.join(this.dossier, chemin);
    const actuel = await lire(absolu);
    const rendu = `---\ntype: Note\nstatus: draft\ndate_created: ${jour}\nsource: autis\nautis_id: ${note.id}\nautis_empreinte: ${envoi.empreinte}\n---\n\n# ${titre}\n\n${envoi.texte}\n`;
    if (actuel && actuel !== rendu) {
      const match = /^---\n([\s\S]*?)\n---\n\n# ([^\n]+)\n\n([\s\S]*)$/.exec(actuel);
      if (
        !match ||
        !match[1]!.includes(`autis_id: ${note.id}`) ||
        !/^status: draft$/m.test(match[1]!)
      )
        throw new Error('La note du second cerveau a été modifiée ailleurs');
      const hash = empreinte(`${match[2]}\n${match[3]!.trimEnd()}`);
      if (!match[1]!.includes(`autis_empreinte: ${hash}`))
        throw new Error('Le texte du second cerveau a été modifié ailleurs');
    }
    await mkdir(path.dirname(absolu), { recursive: true });
    await writeFile(absolu, rendu);
    const indexPath = path.join(this.dossier, 'brain/inbox/index.md');
    const index = await lire(indexPath, '# Inbox\n');
    const lien = `- [${titre.replace(/[[\]]/g, '')}](${path.basename(chemin)}) — note dictée depuis Autis, ${jour}.`;
    if (!index.includes(`](${path.basename(chemin)})`))
      await writeFile(indexPath, `${index.trimEnd()}\n${lien}\n`);
    const journalPath = path.join(this.dossier, 'log.md');
    const journal = await lire(journalPath, '# Journal des changements\n');
    const marque = `autis:${note.id}:${envoi.empreinte}`;
    if (!journal.includes(marque))
      await writeFile(
        journalPath,
        journal.replace(
          /^(# [^\n]+\n)/,
          `$1\n- ${jour} — Autis : note [${titre.replace(/[[\]]/g, '')}](${chemin}) envoyée sur demande. <!-- ${marque} -->\n`,
        ),
      );
    await this.git('add', '--', ...fichiers);
    if (await this.git('diff', '--cached', '--name-only')) {
      await this.git(
        '-c',
        'user.name=Autis',
        '-c',
        'user.email=autis@localhost',
        'commit',
        '-m',
        'Autis : note envoyée sur demande',
      );
    }
    // Une coupure après le commit est reprise ici sans nouvelle note ni deuxième entrée au journal.
    for (let essai = 0; essai < 3; essai++) {
      try {
        await this.git('push', 'origin', 'HEAD:main');
        return chemin;
      } catch (e) {
        if (essai === 2) throw e;
        await this.git('pull', '--rebase', 'origin', 'main');
      }
    }
    throw new Error('Synchronisation incomplète');
  }
}
