import { and, eq } from 'drizzle-orm';
import type { Executor, Tx } from '../db.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { texteDuDocx } from './docx-texte.js';
import { estGoogleDoc, exporterDocParLien, type GoogleLectureDeps } from './drive.js';
import { contenuRapportSchema, genererRapportWord } from './rapport-word.js';
import { diagnosticRapportFichiers, type LienRapport, type Projet } from './schema.js';

// Numéro lu dans le nom du Word (« … - v3.docx ») : un rapport retravaillé hors de l'OS et importé
// garde le numéro que Marc lui a donné.
export const numeroDuNom = (nom: string): number | null => {
  // « … - v3 (1).docx » : le navigateur ajoute « (1) » quand le fichier existe déjà. Pas de \b
  // devant le « v » : l'underscore est un caractère de mot (« …_-_v3 »).
  const lu = /(?<![A-Za-z0-9])v(\d{1,3})(?:\s*\(\d+\))?\.docx$/i.exec(nom.trim());
  return lu ? Number(lu[1]) : null;
};

// Sans numéro dans le nom, le Word affiché compte pour la version 1.
export const versionDuNom = (nom: string | null): number =>
  nom === null ? 0 : (numeroDuNom(nom) ?? 1);

// Ce qui désigne une version : son Word dans l'OS, ou à défaut son lien d'avant.
export const cleRapport = (l: LienRapport) => l.fichier ?? l.lien ?? '';

export async function deposerFichier(
  tx: Tx,
  projet: Pick<Projet, 'id' | 'instanceId'>,
  nom: string,
  word: string,
): Promise<string> {
  const [row] = await tx
    .insert(diagnosticRapportFichiers)
    .values({ instanceId: projet.instanceId, projetId: projet.id, nom, word })
    .returning({ id: diagnosticRapportFichiers.id });
  return row!.id;
}

// Comparé par contenu : le numéro du nom ne dit pas si ce Word-là est gardé (un Google Doc peut porter
// le même, un Word sans numéro n'en a pas).
async function estGarde(tx: Tx, projetId: string, word: string): Promise<boolean> {
  const garde = await tx
    .select({ id: diagnosticRapportFichiers.id })
    .from(diagnosticRapportFichiers)
    .where(
      and(
        eq(diagnosticRapportFichiers.projetId, projetId),
        eq(diagnosticRapportFichiers.word, word),
      ),
    )
    .limit(1);
  return garde.length > 0;
}

// Range le Word affiché dans les versions s'il n'est gardé nulle part (importé avant que l'OS garde
// chaque version), pour que rien ne se perde quand un autre prend sa place.
export async function archiverAffiche(tx: Tx, projet: Projet, le?: string): Promise<LienRapport[]> {
  const { rapport, rapportNom: nom } = projet;
  if (!rapport || !nom || (await estGarde(tx, projet.id, rapport))) return [];
  const version = versionDuNom(nom);
  const redigee = projet.rapportVersions.find((v) => v.version === version);
  // Le pilote a pu retoucher le Word de Claude sans changer son nom : si le texte diffère, l'origine
  // reste inconnue plutôt que fausse.
  const deClaude = redigee && memeTexte(rapport, redigee.contenu);
  const origine = !redigee ? 'pilote' : deClaude ? 'claude' : undefined;
  return [
    {
      fichier: await deposerFichier(tx, projet, nom, rapport),
      nom,
      le: le ?? (deClaude ? redigee.le : projet.updatedAt.toISOString()),
      version,
      ...(origine ? { origine } : {}),
    },
  ];
}

function memeTexte(word: string, contenu: unknown): boolean {
  const lu = contenuRapportSchema.safeParse(contenu);
  const texte = texteDuDocx(Buffer.from(word, 'base64'));
  return (
    lu.success && texte !== null && texte === texteDuDocx(Buffer.from(genererRapportWord(lu.data)))
  );
}

export async function lireFichier(
  tx: Tx,
  instanceId: string,
  projetId: string,
  id: string,
): Promise<{ nom: string; contenu: Buffer } | null> {
  const [row] = await tx
    .select({ nom: diagnosticRapportFichiers.nom, word: diagnosticRapportFichiers.word })
    .from(diagnosticRapportFichiers)
    .where(
      and(
        eq(diagnosticRapportFichiers.id, id),
        eq(diagnosticRapportFichiers.projetId, projetId),
        eq(diagnosticRapportFichiers.instanceId, instanceId),
      ),
    );
  return row ? { nom: row.nom, contenu: Buffer.from(row.word, 'base64') } : null;
}

// Texte d'une version : lu dans son Word de l'OS ; à défaut dans son Google Doc, tant qu'il n'est pas
// repris et que Google répond. `null` quand rien n'est lisible : la production continue sans lui.
export async function texteDuRapport(
  db: Executor,
  instance: Instance,
  projetId: string,
  l: LienRapport,
  google?: GoogleLectureDeps,
): Promise<string | null> {
  const { fichier } = l;
  if (fichier) {
    const lu = await withInstance(db, instance.id, (tx) =>
      lireFichier(tx, instance.id, projetId, fichier),
    );
    return lu && texteDuDocx(lu.contenu);
  }
  if (!google || !estGoogleDoc(l.lien)) return null;
  try {
    return texteDuDocx(await exporterDocParLien(instance, l.lien, google));
  } catch {
    return null;
  }
}
