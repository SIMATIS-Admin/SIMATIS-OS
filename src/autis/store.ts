import { createHash, randomUUID } from 'node:crypto';
import { mkdir, open, readdir, readFile, rename } from 'node:fs/promises';
import path from 'node:path';

export type Morceau = {
  rang: number;
  mime: string;
  empreinte: string;
  etat: 'attente' | 'en_cours' | 'pret' | 'echec';
  texte: string;
  erreur?: string;
};
export type Envoi = {
  revision?: number;
  etat: 'attente' | 'en_cours' | 'envoye' | 'echec';
  titre: string;
  texte: string;
  empreinte: string;
  precedente?: string;
  chemin?: string;
  erreur?: string;
};
export type Relecture = {
  etat: 'attente' | 'en_cours' | 'corrige' | 'echec' | 'manuelle';
  brut: string;
  erreur?: string;
};
export const relectureEnCours = (n: { relecture?: Relecture }) =>
  n.relecture?.etat === 'attente' || n.relecture?.etat === 'en_cours';
export type NoteAutis = {
  nature?: 'idee' | 'reunion';
  relecture?: Relecture;
  id: string;
  titre: string;
  texte: string;
  revision: number;
  creeLe: string;
  modifieLe: string;
  archive: boolean;
  termine: boolean;
  morceaux: Morceau[];
  sourceVisio?: { empreinte: string };
  envoi?: Envoi;
};
export const empreinte = (texte: string | Buffer) =>
  createHash('sha256').update(texte).digest('hex');
export class ErreurAutis extends Error {
  constructor(
    message: string,
    readonly statut = 400,
  ) {
    super(message);
  }
}
export function verifierId(id: string) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id))
    throw new ErreurAutis('Identifiant de note invalide.');
}

// fsync avant renommage : une note complète remplace la précédente, jamais un JSON tronqué.
export async function ecrireAtomique(fichier: string, contenu: string | Buffer) {
  await mkdir(path.dirname(fichier), { recursive: true });
  const temporaire = `${fichier}.${randomUUID()}.tmp`;
  const f = await open(temporaire, 'wx', 0o600);
  try {
    await f.writeFile(contenu);
    await f.sync();
  } finally {
    await f.close();
  }
  await rename(temporaire, fichier);
  const dossier = await open(path.dirname(fichier), 'r');
  try {
    await dossier.sync();
  } finally {
    await dossier.close();
  }
}

export class NotesAutis {
  private files = new Map<string, Promise<unknown>>();
  constructor(
    readonly dossier: string,
    private readonly relire = false,
  ) {}
  chemin(id: string) {
    verifierId(id);
    return path.join(this.dossier, 'notes', `${id}.json`);
  }
  audio(id: string, rang: number) {
    verifierId(id);
    return path.join(this.dossier, 'audio', id, `${rang}.audio`);
  }
  async lire(id: string): Promise<NoteAutis> {
    try {
      return JSON.parse(await readFile(this.chemin(id), 'utf8')) as NoteAutis;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT')
        throw new ErreurAutis('Note introuvable.', 404);
      throw e;
    }
  }
  async liste() {
    await mkdir(path.join(this.dossier, 'notes'), { recursive: true });
    const fichiers = await readdir(path.join(this.dossier, 'notes'));
    const notes = await Promise.all(
      fichiers.filter((f) => /^[0-9a-f-]+\.json$/i.test(f)).map((f) => this.lire(f.slice(0, -5))),
    );
    return notes.sort((a, b) => b.modifieLe.localeCompare(a.modifieLe));
  }
  async modifier(
    id: string,
    action: (note: NoteAutis | null) => Promise<NoteAutis> | NoteAutis,
  ): Promise<NoteAutis> {
    verifierId(id);
    const avant = this.files.get(id) ?? Promise.resolve();
    const courant = avant
      .catch(() => undefined)
      .then(async () => {
        let note: NoteAutis | null;
        try {
          note = await this.lire(id);
        } catch (e) {
          if (e instanceof ErreurAutis && e.statut === 404) note = null;
          else throw e;
        }
        const resultat = await action(note);
        if (resultat !== note) await ecrireAtomique(this.chemin(id), JSON.stringify(resultat));
        return resultat;
      });
    this.files.set(id, courant);
    try {
      return await courant;
    } finally {
      if (this.files.get(id) === courant) this.files.delete(id);
    }
  }
  async sauver(
    id: string,
    titre: string,
    texte: string,
    revision: number,
    nature?: 'idee' | 'reunion',
  ) {
    return this.modifier(id, (n) => {
      const maintenant = new Date().toISOString();
      const note = n ?? {
        id,
        titre: '',
        texte: '',
        revision: 0,
        creeLe: maintenant,
        modifieLe: maintenant,
        archive: false,
        termine: true,
        morceaux: [],
      };
      if (note.revision !== revision)
        throw new ErreurAutis(
          'Cette note a changé sur un autre appareil. Rechargez-la avant de la modifier.',
          409,
        );
      if (note.morceaux.some((m) => m.etat !== 'pret') || !note.termine || relectureEnCours(note))
        throw new ErreurAutis('Terminez la transcription avant de modifier le texte.', 409);
      return {
        ...note,
        nature: note.nature ?? nature,
        titre: titre.trim(),
        texte,
        ...(note.relecture && texte !== note.texte
          ? { relecture: { ...note.relecture, etat: 'manuelle' as const, erreur: undefined } }
          : {}),
        revision: note.revision + 1,
        modifieLe: maintenant,
      };
    });
  }
  async ajouterAudio(id: string, rang: number, mime: string, audio: Buffer) {
    return this.modifier(id, async (n) => {
      if (!n) throw new ErreurAutis('Enregistrez le brouillon avant le son.', 404);
      if (n.archive) throw new ErreurAutis('Restaurez cette note avant de dicter.', 409);
      if (!n.morceaux.length && n.texte.trim())
        throw new ErreurAutis('Créez une nouvelle note pour commencer une dictée.', 409);
      const hash = empreinte(audio);
      const existant = n.morceaux.find((m) => m.rang === rang);
      if (existant) {
        if (existant.empreinte !== hash)
          throw new ErreurAutis('Ce morceau existe déjà avec un autre contenu.', 409);
        return n;
      }
      if (n.termine && n.morceaux.length)
        throw new ErreurAutis('Cette dictée est terminée. Créez une nouvelle note.', 409);
      if (rang !== n.morceaux.length)
        throw new ErreurAutis('Un morceau précédent attend encore son envoi.', 409);
      await ecrireAtomique(this.audio(id, rang), audio);
      return {
        ...n,
        termine: false,
        ...(this.relire ? { relecture: { etat: 'attente' as const, brut: '' } } : {}),
        modifieLe: new Date().toISOString(),
        morceaux: [...n.morceaux, { rang, mime, empreinte: hash, etat: 'attente', texte: '' }],
      };
    });
  }
  async terminer(id: string, nombre: number) {
    return this.modifier(id, (n) => {
      if (!n) throw new ErreurAutis('Note introuvable.', 404);
      if (n.morceaux.length !== nombre)
        throw new ErreurAutis('Tous les morceaux ne sont pas encore sauvegardés.', 409);
      return { ...n, termine: true };
    });
  }
  async envoyer(id: string, revision: number) {
    return this.modifier(id, (n) => {
      if (!n) throw new ErreurAutis('Note introuvable.', 404);
      if (n.revision !== revision)
        throw new ErreurAutis(
          'Enregistrez la dernière version de la note avant de l’envoyer.',
          409,
        );
      if (
        !n.termine ||
        n.morceaux.some((m) => m.etat !== 'pret') ||
        relectureEnCours(n) ||
        n.relecture?.etat === 'echec'
      )
        throw new ErreurAutis('La transcription doit être terminée avant l’envoi.', 409);
      if (!n.texte.trim()) throw new ErreurAutis('La note est vide.');
      if (n.archive) throw new ErreurAutis('Restaurez la note avant de l’envoyer.', 409);
      const titre = n.titre || 'Note dictée';
      const texte = n.texte.trim();
      const hash = empreinte(`${titre}\n${texte}`);
      if (n.envoi?.empreinte === hash && n.envoi.etat !== 'echec')
        return { ...n, envoi: { ...n.envoi, revision: n.revision } };
      if (n.envoi?.etat === 'attente' || n.envoi?.etat === 'en_cours')
        throw new ErreurAutis('Un envoi est déjà en cours.', 409);
      return {
        ...n,
        envoi: {
          etat: 'attente',
          revision: n.revision,
          titre,
          texte,
          empreinte: hash,
          ...(n.envoi?.chemin ? { chemin: n.envoi.chemin, precedente: n.envoi.empreinte } : {}),
        },
      };
    });
  }
}
