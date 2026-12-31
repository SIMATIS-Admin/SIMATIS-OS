import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { and, eq } from 'drizzle-orm';
import type { Executor, Tx } from '../db.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { logEvent } from '../journal/service.js';
import { texteDuDocx } from './docx-texte.js';
import { estGoogleDoc } from './drive.js';
import { archiverAffiche, deposerFichier, versionDuNom } from './rapport-fichiers.js';
import { diagnosticProjets, type LienRapport, type Projet } from './schema.js';

// Reprise des rapports restés sur Google Docs : leurs Word exportés entrent dans l'OS, chacun à sa
// version. Une version que le nom des fichiers ne désigne pas sûrement reste sur Google, et le dit.
export type LigneReprise = { projet: string; version: number | null; le?: string } & (
  { fichier: string; affiche: boolean } | { probleme: string }
);

type Export = { chemin: string; nom: string; version: number };
type Reprise = { lien: string; nom: string; word: string };

const mots = (texte: string) =>
  ` ${texte
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()} `;

// « … - v3.docx », ou « … - v3 (autre exemplaire).docx » quand deux Google Docs portaient ce nom.
const versionExport = (nom: string) => {
  const lu = /(?<![A-Za-z0-9])v(\d{1,3})(?:\s*\([^)]*\))?\.docx$/i.exec(nom);
  return lu ? Number(lu[1]) : null;
};

async function listerExports(dossier: string): Promise<Export[]> {
  const chemins = await readdir(dossier, { recursive: true });
  return chemins.flatMap((relatif) => {
    // Les noms venus d'un Mac ont leurs accents décomposés.
    const nom = path.basename(relatif).normalize('NFC');
    const version = versionExport(nom);
    // « ~$ » : fichier de verrou de Word.
    if (version === null || nom.startsWith('~$')) return [];
    return [{ chemin: path.join(dossier, relatif), nom, version }];
  });
}

// Deux Google Docs du même numéro : le plus récent garde le nom simple, l'autre porte une mention
// écrite à la main (« (autre exemplaire) »). Le « (1) » du navigateur ne dit que l'ordre des
// téléchargements : il ne départage rien.
const nomSimple = (nom: string) => /v\d{1,3}\.docx$/i.test(nom);
const nomMentionne = (nom: string) => /\((?!\d+\))[^)]*\)\.docx$/i.test(nom);

// L'export devient le rapport affiché si son Google Doc l'était, sauf quand l'OS affiche déjà un Word
// plus récent, importé sans avoir pu partir sur Drive.
const devientAffiche = (projet: Projet, l: LienRapport) =>
  l.lien === projet.rapportLien && versionDuNom(projet.rapportNom) <= (l.version ?? 0);

const aReprendre = (l: LienRapport): l is LienRapport & { lien: string } =>
  !l.fichier && estGoogleDoc(l.lien);

export async function reprendreRapports(
  db: Executor,
  instance: Instance,
  dossier: string,
  appliquer: boolean,
): Promise<LigneReprise[]> {
  const exports = await listerExports(dossier);
  return withInstance(db, instance.id, async (tx) => {
    const lecture = tx
      .select()
      .from(diagnosticProjets)
      .where(eq(diagnosticProjets.instanceId, instance.id))
      .orderBy(diagnosticProjets.nom);
    // Lignes réservées jusqu'à l'écriture : un Word déposé entre-temps sortirait de la liste.
    const tous = await (appliquer ? lecture.for('update') : lecture);
    const projets = tous.filter((p) => p.rapportLiens.some(aReprendre));
    const lignes: LigneReprise[] = [];
    for (const projet of projets) {
      const siens = exports.filter((e) => mots(e.nom).includes(mots(projet.nom)));
      const partages = new Set(
        siens.filter((e) =>
          tous.some((p) => p.id !== projet.id && mots(e.nom).includes(mots(p.nom))),
        ),
      );
      const versions = projet.rapportLiens.filter(aReprendre);
      const reprises: Reprise[] = [];
      for (const version of new Set(versions.map((l) => l.version))) {
        const ligne = { projet: projet.nom, version: version ?? null };
        const liens = versions
          .filter((l) => l.version === version)
          .sort((a, b) => b.le.localeCompare(a.le));
        const words = siens
          .filter((e) => e.version === version)
          .sort((a, b) => Number(nomSimple(b.nom)) - Number(nomSimple(a.nom)));
        if (words.some((w) => partages.has(w)))
          lignes.push({ ...ligne, probleme: 'un Word correspond à plusieurs projets' });
        else if (words.length === 0) lignes.push({ ...ligne, probleme: 'aucun Word trouvé' });
        else if (words.length !== liens.length)
          lignes.push({
            ...ligne,
            probleme: `${words.length} Word pour ${liens.length} Google Doc(s)`,
          });
        else if (
          liens.length > 1 &&
          !(liens.length === 2 && nomSimple(words[0]!.nom) && nomMentionne(words[1]!.nom))
        )
          lignes.push({
            ...ligne,
            probleme:
              'plusieurs Google Docs de ce numéro, ajouter « (autre exemplaire) » au nom du plus ancien',
          });
        else
          for (const [i, l] of liens.entries()) {
            const { chemin, nom } = words[i]!;
            const octets = await readFile(chemin);
            if (!texteDuDocx(octets)) {
              lignes.push({ ...ligne, probleme: `Word illisible (${nom})` });
              continue;
            }
            reprises.push({ lien: l.lien, nom, word: octets.toString('base64') });
            lignes.push({ ...ligne, le: l.le, fichier: nom, affiche: devientAffiche(projet, l) });
          }
      }
      if (appliquer && reprises.length > 0) await ecrire(tx, projet, reprises);
    }
    return lignes;
  });
}

async function ecrire(tx: Tx, projet: Projet, reprises: Reprise[]): Promise<void> {
  const liens: LienRapport[] = [];
  let affichage = {};
  for (const l of projet.rapportLiens) {
    const reprise = aReprendre(l) ? reprises.find((r) => r.lien === l.lien) : undefined;
    if (!reprise) {
      liens.push(l);
      continue;
    }
    const { nom, word } = reprise;
    const fichier = await deposerFichier(tx, projet, nom, word);
    liens.push({ ...l, fichier, nom, origine: 'google' });
    if (l.lien !== projet.rapportLien) continue;
    // Le Word que l'OS affichait jusque-là reste dans la liste, à côté de l'export.
    if (devientAffiche(projet, l)) {
      affichage = { rapport: word, rapportNom: nom, rapportLien: null };
      liens.push(...(await archiverAffiche(tx, projet, l.le)));
    } else {
      affichage = { rapportLien: null };
      liens.unshift(...(await archiverAffiche(tx, projet)));
    }
  }
  await tx
    .update(diagnosticProjets)
    .set({ ...affichage, rapportLiens: liens })
    .where(
      and(eq(diagnosticProjets.id, projet.id), eq(diagnosticProjets.instanceId, projet.instanceId)),
    );
  await logEvent(tx, {
    acteur: 'admin',
    action: `Rapports repris de Google Docs dans l'OS : ${reprises.length} version(s) (${projet.nom})`,
  });
}
