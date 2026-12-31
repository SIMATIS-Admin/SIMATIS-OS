import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';

export type Extrait = { chemin: string; titre: string; extrait: string };

const FICHES = 6;
// Sans place réservée, une question de décompte se noie derrière les longues fiches de méthode.
const INDEX = 2;
const EXTRAIT_MAX = 2500;
const PASSAGE = 600;
const COUPE = '\n[…]\n';
// Sous ce nombre de mots utiles, une relance (« Et son tarif ? ») ne se comprend pas seule.
const MOTS_SUFFISANTS = 3;
const VIDES = new Set(
  (
    'les une des est que qui quoi quel quelle quels quelles pour sur dans par pas avec sans mon mes ' +
    'ton tes son ses nos vos leur leurs aux elle ils elles nous vous moi toi lui cet cette ces mais ' +
    'donc car comme plus tout tous toute toutes sont etait ete avait ont ait fait faire dit dire peux ' +
    'peut veux veut dois doit comment combien pourquoi quand ensuite alors aussi encore bien oui non ' +
    'merci bonjour'
  ).split(' '),
);

const motsUtiles = (texte: string) =>
  texte
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .split(/[^a-z0-9]+/)
    .filter((m) => m.length > 2 && !VIDES.has(m))
    // Racine grossière : « commerciale » et « commerciaux » se rejoignent.
    .map((m) => m.slice(0, 6));

const compter = (texte: string) => {
  const nombres = new Map<string, number>();
  for (const m of motsUtiles(texte)) nombres.set(m, (nombres.get(m) ?? 0) + 1);
  return nombres;
};
// Logarithme : couvrir plusieurs mots de la question pèse plus que répéter un seul mot.
const poids = (nombres: Map<string, number>, cherches: string[]) =>
  cherches.reduce((total, m) => {
    const n = nombres.get(m);
    return n ? total + 1 + Math.log(n) : total;
  }, 0);

function passages(texte: string) {
  const liste: string[] = [];
  let courant = '';
  for (const ligne of texte.split('\n').flatMap((l) => l.match(/.{1,600}/gsu) ?? [''])) {
    if (courant && courant.length + ligne.length + 1 > PASSAGE) {
      liste.push(courant);
      courant = '';
    }
    courant += (courant ? '\n' : '') + ligne;
  }
  return courant ? [...liste, courant] : liste;
}

/** Le début de la fiche, qui la situe, puis ses passages les plus proches de la question. */
function extraire(texte: string, cherches: string[]) {
  if (texte.length <= EXTRAIT_MAX) return texte;
  const tous = passages(texte);
  const gardes = [0];
  let longueur = tous[0]!.length;
  const meilleurs = tous
    .map((p, i) => ({ i, poids: i ? poids(compter(p), cherches) : 0 }))
    .filter((p) => p.poids > 0)
    .sort((a, b) => b.poids - a.poids);
  for (const { i } of meilleurs) {
    const ajout = COUPE.length + tous[i]!.length;
    if (longueur + ajout > EXTRAIT_MAX) break;
    gardes.push(i);
    longueur += ajout;
  }
  return gardes
    .sort((a, b) => a - b)
    .map((i) => tous[i])
    .join(COUPE);
}

async function fiches(dossier: string): Promise<string[]> {
  const entrees = await readdir(dossier, { withFileTypes: true });
  const listes = await Promise.all(
    entrees
      .filter((e) => !e.name.startsWith('.') && e.name !== 'node_modules')
      .map(async (e) => {
        const chemin = path.join(dossier, e.name);
        if (e.isDirectory()) return fiches(chemin);
        return e.isFile() && e.name.endsWith('.md') ? [chemin] : [];
      }),
  );
  return listes.flat();
}

type Fiche = {
  version: string;
  chemin: string;
  titre: string;
  texte: string;
  index: boolean;
  enTete: Set<string>;
  nombres: Map<string, number>;
};

/** Recherche dans le second cerveau, en lecture seule. */
export class RechercheScribe {
  // Découper toutes les fiches à chaque question retarderait la réponse sur un petit serveur.
  private lues = new Map<string, Fiche>();
  constructor(private dossier: string | undefined) {}

  private async lire(fichier: string): Promise<Fiche | null> {
    try {
      const { mtimeMs, size } = await stat(fichier);
      const version = `${mtimeMs}:${size}`;
      const connue = this.lues.get(fichier);
      if (connue?.version === version) return connue;
      const texte = await readFile(fichier, 'utf8');
      const nom = path.basename(fichier, '.md');
      const index = nom === 'index';
      const titre = /^# (.+)$/m.exec(texte)?.[1]?.trim() || nom;
      const fiche = {
        version,
        chemin: path.relative(this.dossier!, fichier),
        titre,
        texte,
        index,
        enTete: new Set(
          motsUtiles(`${index ? path.basename(path.dirname(fichier)) : nom} ${titre}`),
        ),
        nombres: compter(texte),
      };
      this.lues.set(fichier, fiche);
      return fiche;
    } catch (e) {
      // Une mise à jour du clone peut retirer une fiche entre la liste et la lecture.
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw e;
    }
  }

  /** Lit les fiches nouvelles ou modifiées et oublie celles qui ont disparu. */
  async preparer(): Promise<Fiche[]> {
    if (!this.dossier) return [];
    let chemins: string[];
    try {
      chemins = await fiches(this.dossier);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw e;
    }
    const presentes = new Set(chemins);
    for (const fichier of this.lues.keys()) if (!presentes.has(fichier)) this.lues.delete(fichier);
    return (await Promise.all(chemins.map((f) => this.lire(f)))).filter((f) => f !== null);
  }

  /** Fiches utiles à la dernière question ; `questions` va de la plus ancienne à la dernière. */
  async chercher(questions: string[]): Promise<Extrait[]> {
    let cherches = [...new Set(motsUtiles(questions.at(-1) ?? ''))];
    if (cherches.length < MOTS_SUFFISANTS)
      cherches = [...new Set([...cherches, ...motsUtiles(questions.at(-2) ?? '')])];
    if (!cherches.length) return [];
    const notees = (await this.preparer())
      .map((f) => ({
        ...f,
        score: poids(f.nombres, cherches) + cherches.filter((m) => f.enTete.has(m)).length * 10,
      }))
      .filter((f) => f.score > 0)
      .sort((a, b) => b.score - a.score || a.chemin.localeCompare(b.chemin));
    return [
      ...notees.filter((f) => !f.index).slice(0, FICHES),
      ...notees.filter((f) => f.index).slice(0, INDEX),
    ].map(({ chemin, titre, texte }) => ({ chemin, titre, extrait: extraire(texte, cherches) }));
  }
}
