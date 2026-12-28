import { createHash, randomUUID } from 'node:crypto';
import { access, mkdir, open, readdir, readFile, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import {
  lireDossiers,
  ecrireDossiers,
  verifierArbre,
  VERROU_DOSSIERS,
  type DossierAutis,
} from './dossiers.js';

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
/**
 * Vrai tant que la note porte le nom donné à la création. « Note dictée sur Mac » en est absente :
 * l’application attend la fin de la relecture pour écrire le texte, un titre la retarderait.
 */
export const nomAutomatique = (n: { titre: string; creeLe: string }) => {
  const jour = new Date(n.creeLe).toLocaleDateString('fr-FR', { timeZone: 'Europe/Paris' });
  return (
    ['Note', 'Session', 'Réunion', 'Idée'].some((nature) => n.titre === `${nature} du ${jour}`) ||
    ['', 'Note vocale'].includes(n.titre)
  );
};
/** Fiche de l’OS à laquelle la note est rattachée ; `nom` évite une lecture à chaque affichage. */
export type FicheAutis = { type: 'entreprise' | 'contact'; id: string; nom: string };
export type NoteAutis = {
  fiche?: FicheAutis | null;
  /** Tâches créées dans l’OS ; `action` est la ligne de la synthèse, qui empêche les doublons. */
  taches?: { action: string; id: string; titre: string }[];
  dossierId?: string | null;
  nature?: 'idee' | 'reunion' | 'session';
  parties?: { id: string; titre: string; creeLe: string; debut: number; nombre: number }[];
  fusion?: string;
  baseCapture?: { nombre: number; texte: string };
  synthese?: {
    etat: 'attente' | 'en_cours' | 'prete' | 'echec';
    revision: number;
    texte: string;
    erreur?: string;
  };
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
  /** Son d’un seul tenant, réuni après la prise. `secondes` est null si la réunion a échoué. */
  ecoute?: { nombre: number; secondes: number | null };
  sourceVisio?: { empreinte: string; secondes?: number };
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
  /** Dérivé des morceaux, donc absent des sauvegardes : il se reconstruit. */
  ecoute(id: string) {
    verifierId(id);
    return path.join(this.dossier, 'ecoute', `${id}.m4a`);
  }
  private async effacerFichiers(id: string) {
    await rm(this.chemin(id), { force: true });
    await rm(path.dirname(this.audio(id, 0)), { recursive: true, force: true });
    await rm(this.ecoute(id), { force: true });
  }
  private suppression(id: string) {
    verifierId(id);
    return path.join(this.dossier, 'suppressions', `${id}.json`);
  }
  private async verifierNonSupprimee(id: string) {
    try {
      await access(this.suppression(id));
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return;
      throw e;
    }
    throw new ErreurAutis('Cet enregistrement a été supprimé sur un appareil.', 410);
  }
  async lire(id: string): Promise<NoteAutis> {
    await this.verifierNonSupprimee(id);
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
    return this.lirePlusieurs(
      fichiers.filter((f) => /^[0-9a-f-]+\.json$/i.test(f)).map((f) => f.slice(0, -5)),
    );
  }
  /** Une note supprimée entre-temps est simplement absente du résultat. */
  async lirePlusieurs(ids: string[]) {
    const notes = await Promise.all(
      ids.map(async (id) => {
        try {
          return await this.lire(id);
        } catch (e) {
          if (e instanceof ErreurAutis && [404, 410].includes(e.statut)) return null;
          throw e;
        }
      }),
    );
    return notes
      .filter((n): n is NoteAutis => n !== null)
      .sort((a, b) => b.modifieLe.localeCompare(a.modifieLe));
  }
  private async exclusif<T>(ids: string[], action: () => Promise<T>): Promise<T> {
    ids.forEach(verifierId);
    const avant = ids.map((id) => this.files.get(id) ?? Promise.resolve());
    const courant = Promise.allSettled(avant).then(action);
    ids.forEach((id) => this.files.set(id, courant));
    try {
      return await courant;
    } finally {
      ids.forEach((id) => {
        if (this.files.get(id) === courant) this.files.delete(id);
      });
    }
  }
  async modifier(
    id: string,
    action: (note: NoteAutis | null) => Promise<NoteAutis> | NoteAutis,
  ): Promise<NoteAutis> {
    return this.exclusif([id], async () => {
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
  }
  async sauver(
    id: string,
    titre: string,
    texte: string,
    revision: number,
    nature?: 'idee' | 'reunion' | 'session',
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
  dossiers() {
    return lireDossiers(this.dossier);
  }
  async renommerAccueil(revision: number, nom: string) {
    return this.exclusif([VERROU_DOSSIERS], async () => {
      const etat = await this.dossiers();
      if (etat.revision !== revision)
        throw new ErreurAutis('Les dossiers ont changé. Actualisez puis réessayez.', 409);
      nom = nom.trim();
      if (!nom || nom.length > 100)
        throw new ErreurAutis('Donnez un nom de 1 à 100 caractères au dossier.');
      verifierArbre(etat.dossiers, nom);
      const suivant = { ...etat, revision: etat.revision + 1, nomAccueil: nom };
      await ecrireDossiers(this.dossier, suivant);
      return suivant;
    });
  }
  async modifierDossier(revision: number, dossier: DossierAutis | { id: string; supprimer: true }) {
    return this.exclusif([VERROU_DOSSIERS], async () => {
      const etat = await this.dossiers();
      if (etat.revision !== revision)
        throw new ErreurAutis('Les dossiers ont changé. Actualisez puis réessayez.', 409);
      let dossiers = etat.dossiers.filter((d) => d.id !== dossier.id);
      if ('supprimer' in dossier) {
        if (!etat.dossiers.some((d) => d.id === dossier.id))
          throw new ErreurAutis('Dossier introuvable.', 404);
        if (
          dossiers.some((d) => d.parentId === dossier.id) ||
          (await this.liste()).some((n) => n.dossierId === dossier.id)
        )
          throw new ErreurAutis(
            'Déplacez les enregistrements (y compris les archives) et les sous-dossiers avant de supprimer ce dossier.',
            409,
          );
      } else {
        const nom = dossier.nom.trim();
        if (!nom || nom.length > 100)
          throw new ErreurAutis('Donnez un nom de 1 à 100 caractères au dossier.');
        dossiers = [...dossiers, { ...dossier, nom }];
        verifierArbre(dossiers, etat.nomAccueil ?? 'À trier');
      }
      const suivant = { ...etat, revision: etat.revision + 1, dossiers };
      await ecrireDossiers(this.dossier, suivant);
      return suivant;
    });
  }
  async deplacer(id: string, dossierId: string | null) {
    return this.exclusif([VERROU_DOSSIERS], async () => {
      if (dossierId && !(await this.dossiers()).dossiers.some((d) => d.id === dossierId))
        throw new ErreurAutis('Ce dossier n’existe plus. Choisissez un autre dossier.', 409);
      return this.modifier(id, (n) => {
        if (!n) throw new ErreurAutis('Note introuvable.', 404);
        return { ...n, dossierId, modifieLe: new Date().toISOString() };
      });
    });
  }
  async renommer(id: string, titre: string, revision: number) {
    return this.modifier(id, (n) => {
      if (!n) throw new ErreurAutis('Note introuvable.', 404);
      if (n.revision !== revision)
        throw new ErreurAutis(
          'Cet enregistrement a changé. Rechargez-le avant de le renommer.',
          409,
        );
      if (!titre.trim()) throw new ErreurAutis('Donnez un nom à cet enregistrement.');
      return {
        ...n,
        titre: titre.trim(),
        ...(n.relecture?.etat === 'en_cours'
          ? { relecture: { ...n.relecture, etat: 'attente' as const } }
          : {}),
        revision: n.revision + 1,
        modifieLe: new Date().toISOString(),
      };
    });
  }
  async continuer(id: string, revision: number) {
    return this.modifier(id, (n) => {
      if (!n) throw new ErreurAutis('Note introuvable.', 404);
      this.verifierDisponible(n);
      if (n.archive || n.revision !== revision || n.morceaux.some((m) => m.etat !== 'pret'))
        throw new ErreurAutis(
          'Rechargez la session et terminez son traitement avant de reprendre.',
          409,
        );
      return {
        ...n,
        termine: false,
        baseCapture: { nombre: n.morceaux.length, texte: n.texte },
        relecture: undefined,
        modifieLe: new Date().toISOString(),
      };
    });
  }
  async supprimer(id: string, revision: number) {
    return this.exclusif([id], async () => {
      let n: NoteAutis;
      try {
        n = await this.lire(id);
      } catch (e) {
        if (!(e instanceof ErreurAutis && e.statut === 410)) throw e;
        await this.effacerFichiers(id);
        return;
      }
      if (n.revision !== revision)
        throw new ErreurAutis(
          'Cet enregistrement a changé. Rechargez-le avant de le supprimer.',
          409,
        );
      this.verifierDisponible(n);
      // Seul l’identifiant est gardé : un appareil hors ligne ne doit pas recréer le contenu supprimé.
      await ecrireAtomique(this.suppression(id), JSON.stringify({ id }));
      await this.effacerFichiers(id);
    });
  }
  private verifierDisponible(n: NoteAutis) {
    if (
      !n.termine ||
      n.morceaux.some((m) => ['attente', 'en_cours'].includes(m.etat)) ||
      relectureEnCours(n) ||
      ['attente', 'en_cours'].includes(n.synthese?.etat ?? '') ||
      ['attente', 'en_cours'].includes(n.envoi?.etat ?? '')
    )
      throw new ErreurAutis('Terminez l’enregistrement et son traitement avant cette action.', 409);
  }
  async fusionner(id: string, titre: string, sources: { id: string; revision: number }[]) {
    const ids = sources.map((s) => s.id);
    if (new Set([id, ...ids]).size !== ids.length + 1)
      throw new ErreurAutis('Choisissez des enregistrements différents.');
    const signature = empreinte(JSON.stringify({ titre: titre.trim(), sources }));
    return this.exclusif([id, ...ids], async () => {
      await this.verifierNonSupprimee(id);
      try {
        const existante = await this.lire(id);
        if (existante.fusion === signature) return existante;
        throw new ErreurAutis('Cette session existe déjà.', 409);
      } catch (e) {
        if (!(e instanceof ErreurAutis && e.statut === 404)) throw e;
      }
      const originales = await Promise.all(ids.map((source) => this.lire(source)));
      originales.forEach((n, i) => {
        this.verifierDisponible(n);
        if (n.revision !== sources[i]!.revision || n.morceaux.some((m) => m.etat !== 'pret'))
          throw new ErreurAutis(
            'Un enregistrement a changé ou attend sa transcription. Rechargez la liste.',
            409,
          );
      });
      const texte = originales
        .map((n) => `## ${n.titre || 'Sans titre'}\n\n${n.texte}`)
        .join('\n\n');
      if (texte.length > 200_000)
        throw new ErreurAutis(
          'Cette sélection est trop volumineuse. Fusionnez moins d’enregistrements.',
        );
      const morceaux: Morceau[] = [];
      const parties: NonNullable<NoteAutis['parties']> = [];
      try {
        for (const n of originales) {
          parties.push({
            id: n.id,
            titre: n.titre,
            creeLe: n.creeLe,
            debut: morceaux.length,
            nombre: n.morceaux.length,
          });
          for (const m of n.morceaux) {
            const son = await readFile(this.audio(n.id, m.rang));
            await ecrireAtomique(this.audio(id, morceaux.length), son);
            morceaux.push({ ...m, rang: morceaux.length });
          }
        }
        const maintenant = new Date().toISOString();
        const fusion: NoteAutis = {
          id,
          titre: titre.trim(),
          texte,
          nature: 'session',
          parties,
          fusion: signature,
          revision: 1,
          creeLe: maintenant,
          modifieLe: maintenant,
          archive: false,
          termine: true,
          morceaux,
        };
        await ecrireAtomique(this.chemin(id), JSON.stringify(fusion));
        return fusion;
      } catch (e) {
        await rm(path.dirname(this.audio(id, 0)), { recursive: true, force: true });
        throw e;
      }
    });
  }
  async ajouterAudio(id: string, rang: number, mime: string, audio: Buffer) {
    return this.modifier(id, async (n) => {
      if (!n) throw new ErreurAutis('Enregistrez le brouillon avant le son.', 404);
      if (n.archive) throw new ErreurAutis('Restaurez cette note avant de dicter.', 409);
      if (!n.morceaux.length && n.texte.trim() && !n.baseCapture)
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
