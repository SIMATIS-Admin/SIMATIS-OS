import { and, eq } from 'drizzle-orm';
import type { Executor, Tx } from '../db.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { ChatIndisponible, envoyerMessage } from './chat.js';
import { texteDuDocx } from './docx-texte.js';
import { estGoogleDoc } from './drive.js';
import {
  archiverAffiche,
  cleRapport,
  deposerFichier,
  lireFichier,
  numeroDuNom,
  versionDuNom,
} from './rapport-fichiers.js';
import { diagnosticProjets, type LienRapport, type Projet } from './schema.js';
import { ProjetIntrouvable, verifierEspace, vue, type ProjetVue } from './service.js';
import {
  contenuRapportSchema,
  genererRapportWord,
  nomFichier,
  type ContenuRapport,
} from './rapport-word.js';
import { DEBUT_MESSAGE_ANNULATION, DEBUT_MESSAGE_REGLES, lireEntreeJournal } from './regles.js';
import { SupportInvalide } from './support.js';

// Pré-requis du rapport : le résultat de l'étape 2. La revue de l'étape 3 enrichit le rapport
// quand elle existe, mais n'est pas exigée.
export function rapportPret(
  projet: Pick<Projet, 'dims'>,
): { ok: true } | { ok: false; raison: string } {
  if (!projet.dims) return { ok: false, raison: "Saisissez d'abord le résultat à l'étape 2." };
  return { ok: true };
}

export { versionDuNom };

// Numéro de la prochaine version, à partir de la dernière produite ou importée.
export const prochaineVersion = (
  projet: Pick<Projet, 'rapportVersions' | 'rapportNom' | 'rapportLiens'>,
) =>
  Math.max(
    projet.rapportVersions.at(-1)?.version ?? 0,
    versionDuNom(projet.rapportNom),
    ...projet.rapportLiens.map((l) => l.version ?? 0),
  ) + 1;

// Range un nouveau Word en tête des versions du projet, qui devient le rapport affiché. Rien n'est
// remplacé : le Word affiché jusque-là entre dans la liste s'il n'y était pas encore (importé avant
// que l'OS garde chaque version).
async function ajouterVersion(
  tx: Tx,
  projet: Projet,
  {
    version,
    nom,
    word,
    origine,
  }: Required<Pick<LienRapport, 'version' | 'nom' | 'origine'>> & {
    word: string;
  },
) {
  const anciens = [...(await archiverAffiche(tx, projet)), ...projet.rapportLiens];
  const fichier = await deposerFichier(tx, projet, nom, word);
  return {
    rapport: word,
    rapportNom: nom,
    rapportLien: null,
    rapportLiens: [{ fichier, nom, le: new Date().toISOString(), version, origine }, ...anciens],
    rapportLienStatut: 'pret' as const,
    updatedAt: new Date(),
  };
}

// Début du message du pilote qui lance une production : il borne, dans la conversation de l'étape 4,
// les modifications à intégrer (celles écrites depuis la production précédente).
export const DEBUT_MESSAGE_RAPPORT = 'Produire le rapport version';

// Le pilote lance la production : le runner rédige à partir de ses modifications (conversation de
// l'étape 4), puis Claude enregistre le contenu, mis en page en Word par l'OS.
export function demanderRapport(db: Executor, instance: Instance, id: string): Promise<ProjetVue> {
  return withInstance(db, instance.id, async (tx) => {
    const [projet] = await tx.select().from(diagnosticProjets).where(eq(diagnosticProjets.id, id));
    return projet ? prochaineVersion(projet) : 1;
  }).then((version) =>
    envoyerMessage(db, instance, id, `${DEBUT_MESSAGE_RAPPORT} ${version}.`, {
      type: 'rapport',
      etape: 4,
      maj: { rapportLienStatut: 'en_cours' },
      verifier: (projet) => {
        const pret = rapportPret(projet);
        if (!pret.ok) throw new ChatIndisponible(pret.raison);
        if (projet.rapportLienStatut === 'en_cours')
          throw new ChatIndisponible('Un rapport est déjà en cours de rédaction.');
      },
    }),
  );
}

// Début du message qui lance le cadrage : Claude pose ses questions et propose le plan du rapport
// avant la rédaction. Il ne produit rien ; le pilote répond dans la conversation de l'étape 4.
export const DEBUT_MESSAGE_CADRER_RAPPORT = 'Cadrer le rapport';

export function demanderCadrageRapport(
  db: Executor,
  instance: Instance,
  id: string,
): Promise<ProjetVue> {
  return envoyerMessage(db, instance, id, `${DEBUT_MESSAGE_CADRER_RAPPORT}.`, {
    type: 'rapport_cadrer',
    etape: 4,
    verifier: (projet) => {
      const pret = rapportPret(projet);
      if (!pret.ok) throw new ChatIndisponible(pret.raison);
      if (projet.rapportLienStatut === 'en_cours')
        throw new ChatIndisponible('Un rapport est déjà en cours de rédaction.');
    },
  });
}

// Claude rend le contenu du rapport : l'OS le met en page en Word et le garde dans le projet, d'où
// le pilote le télécharge pour le relire ou le modifier. Chaque production crée une nouvelle version ;
// les précédentes restent téléchargeables.
export async function enregistrerRapport(
  tx: Tx,
  id: string,
  contenu: ContenuRapport,
): Promise<void> {
  // Ligne réservée jusqu'à l'écriture : la liste des versions est réécrite en entier, un dépôt fait au
  // même instant en disparaîtrait.
  const [projet] = await tx
    .select()
    .from(diagnosticProjets)
    .where(eq(diagnosticProjets.id, id))
    .for('update');
  if (!projet) throw new ProjetIntrouvable('Projet introuvable dans cette instance');
  if (projet.demande !== 'rapport')
    throw new SupportInvalide("Le pilote n'a pas demandé de rapport.");
  const lu = contenuRapportSchema.safeParse(contenu);
  if (!lu.success) throw new SupportInvalide('Contenu du rapport invalide.');
  const version = prochaineVersion(projet);
  await tx
    .update(diagnosticProjets)
    .set({
      ...(await ajouterVersion(tx, projet, {
        version,
        nom: nomFichier(lu.data.entreprise, version),
        word: Buffer.from(genererRapportWord(lu.data)).toString('base64'),
        origine: 'claude',
      })),
      rapportVersions: [
        ...projet.rapportVersions,
        { version, le: new Date().toISOString(), contenu: lu.data },
      ],
    })
    .where(eq(diagnosticProjets.id, id));
}

// Le pilote désigne la version finale d'un rapport : celle qu'il a retravaillée et validée. Une seule
// par projet, désignée par sa clé (voir cleRapport). L'OS doit pouvoir la relire plus tard : un Word
// illisible est refusé ici, plutôt que de manquer en silence aux rapports suivants.
export async function marquerVersionFinale(
  db: Executor,
  instance: Instance,
  id: string,
  cle: string,
  finale: boolean,
): Promise<ProjetVue> {
  verifierEspace(instance);
  const vueMarquee = await marquer(db, instance, id, cle, finale);
  if (!finale) return vueMarquee;
  // La finale est posée quoi qu'il arrive : si Claude répond déjà, la capitalisation se relance à la main.
  try {
    return await demanderCapitalisationRapport(db, instance, id);
  } catch (error) {
    if (error instanceof ChatIndisponible) return vueMarquee;
    throw error;
  }
}

function marquer(
  db: Executor,
  instance: Instance,
  id: string,
  cle: string,
  finale: boolean,
): Promise<ProjetVue> {
  return withInstance(db, instance.id, async (tx) => {
    const [projet] = await tx
      .select()
      .from(diagnosticProjets)
      .where(and(eq(diagnosticProjets.id, id), eq(diagnosticProjets.instanceId, instance.id)))
      .for('update');
    if (!projet) throw new ProjetIntrouvable('Projet introuvable dans cette instance');
    if (projet.rapportLienStatut === 'en_cours')
      throw new ChatIndisponible('Un rapport est en cours de rédaction : attendez sa fin.');
    const choisie = projet.rapportLiens.find((l) => cleRapport(l) === cle);
    if (!choisie) throw new ChatIndisponible("Cette version n'appartient pas à ce projet.");
    if (finale && choisie.fichier) {
      const word = await lireFichier(tx, instance.id, id, choisie.fichier);
      if (!word || !texteDuDocx(word.contenu))
        throw new ChatIndisponible(
          'Le texte de ce Word est illisible : redéposez-le avant de le désigner comme version finale.',
        );
    } else if (finale && !estGoogleDoc(choisie.lien))
      throw new ChatIndisponible('Seul un Word gardé dans l’OS peut être la version finale.');
    const [row] = await tx
      .update(diagnosticProjets)
      .set({
        rapportLiens: projet.rapportLiens.map((l) => {
          const autre = { ...l };
          delete autre.finale;
          return finale && cleRapport(l) === cle ? { ...autre, finale: true } : autre;
        }),
        updatedAt: new Date(),
      })
      .where(and(eq(diagnosticProjets.id, id), eq(diagnosticProjets.instanceId, instance.id)))
      .returning();
    return vue(row!);
  });
}

export { DEBUT_MESSAGE_ANNULATION, DEBUT_MESSAGE_REGLES };

// Claude compare la version finale au dernier brouillon et aux finaux précédents, met à jour les
// fiches de règles du second cerveau et déclare ses changements au journal.
export async function demanderCapitalisationRapport(
  db: Executor,
  instance: Instance,
  id: string,
): Promise<ProjetVue> {
  const version = await withInstance(db, instance.id, async (tx) => {
    const [projet] = await tx
      .select({ liens: diagnosticProjets.rapportLiens })
      .from(diagnosticProjets)
      .where(eq(diagnosticProjets.id, id));
    return projet?.liens.find((l) => l.finale)?.version;
  });
  return envoyerMessage(
    db,
    instance,
    id,
    version ? `${DEBUT_MESSAGE_REGLES} version ${version}.` : `${DEBUT_MESSAGE_REGLES}.`,
    {
      type: 'regles_rapport',
      etape: 4,
      verifier: (projet) => {
        if (!projet.rapportLiens.some((l) => l.finale))
          throw new ChatIndisponible("Désignez d'abord la version finale du rapport.");
        if (projet.rapportLienStatut === 'en_cours')
          throw new ChatIndisponible('Un rapport est en cours de rédaction : attendez sa fin.');
      },
    },
  );
}

// Annuler une règle apprise : Claude rétablit son ancien texte dans la fiche, si elle n'a pas changé
// depuis, et déclare le résultat au journal.
export async function demanderAnnulationRegle(
  db: Executor,
  instance: Instance,
  id: string,
  journalId: string,
): Promise<ProjetVue> {
  const entree = await lireEntreeJournal(db, instance, journalId);
  if (
    !entree ||
    entree.statut !== 'actif' ||
    entree.action === 'annulée' ||
    entree.action === 'signalée'
  )
    throw new ChatIndisponible("Cette règle n'est plus annulable.");
  return envoyerMessage(db, instance, id, `${DEBUT_MESSAGE_ANNULATION} ${journalId}.`, {
    type: 'regles_annuler',
    etape: 4,
    verifier: () => undefined,
  });
}

const WORD_MAX = 10 * 1024 * 1024;

// Marc retravaille le rapport hors de l'OS : son Word devient le rapport affiché, à côté des versions
// précédentes, et la production suivante part de son numéro (le prochain s'il n'en donne pas).
export async function importerRapport(
  db: Executor,
  instance: Instance,
  id: string,
  word: { nom: string; base64: string },
): Promise<ProjetVue> {
  verifierEspace(instance);
  const octets = Buffer.from(word.base64, 'base64');
  if (octets.length > WORD_MAX) throw new ChatIndisponible('Word trop lourd (10 Mo au plus).');
  // Un .docx est une archive zip : « PK » en tête.
  if (!/\.docx$/i.test(word.nom) || !octets.subarray(0, 2).equals(Buffer.from('PK')))
    throw new ChatIndisponible("Ce fichier n'est pas un Word (.docx).");
  return withInstance(db, instance.id, async (tx) => {
    const [projet] = await tx
      .select()
      .from(diagnosticProjets)
      .where(and(eq(diagnosticProjets.id, id), eq(diagnosticProjets.instanceId, instance.id)))
      .for('update');
    if (!projet) throw new ProjetIntrouvable('Projet introuvable dans cette instance');
    if (projet.rapportLienStatut === 'en_cours')
      throw new ChatIndisponible('Un rapport est en cours de rédaction : attendez sa fin.');
    const nom = word.nom.trim().slice(0, 200);
    const [row] = await tx
      .update(diagnosticProjets)
      .set(
        await ajouterVersion(tx, projet, {
          version: numeroDuNom(nom) ?? prochaineVersion(projet),
          nom,
          word: octets.toString('base64'),
          origine: 'pilote',
        }),
      )
      .where(and(eq(diagnosticProjets.id, id), eq(diagnosticProjets.instanceId, instance.id)))
      .returning();
    return vue(row!);
  });
}
