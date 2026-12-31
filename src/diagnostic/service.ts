import { and, desc, eq, sql } from 'drizzle-orm';
import type { Executor, Tx } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { profilDe, type Profil } from './profil.js';
import { contacts, entreprises, opportunites } from '../crm/schema.js';
import { lireFichier, numeroDuNom, versionDuNom } from './rapport-fichiers.js';
import { contenuRapportSchema, genererRapportWord, nomFichier } from './rapport-word.js';
import { diagnosticProjets, type Projet } from './schema.js';

// Le diagnostic est un outil de SIMATIS seulement : un mandat ne le voit pas (il verra son résultat).
export class DiagnosticIndisponible extends Error {}
export class ProjetIntrouvable extends Error {}
export class EntrepriseIntrouvable extends Error {
  constructor() {
    super('Entreprise introuvable dans cet espace');
  }
}
export class AffaireIntrouvable extends Error {
  constructor() {
    super('Affaire introuvable dans cet espace');
  }
}
export class ContactIntrouvable extends Error {
  constructor() {
    super('Contact introuvable dans cet espace');
  }
}

// Le support d'un projet dans le lecteur : « restitution- » ou « introduction- » et le nom du projet,
// en minuscules.
export const idSupportDe = (nom: string, genre: 'restitution' | 'introduction' = 'restitution') => {
  const slug = nom
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 50);
  return `${genre}-${slug || 'deck'}`;
};

export type ProjetVue = Omit<
  Projet,
  'rapport' | 'logo' | 'pdfEntretien' | 'rapportVersions' | 'restitutionDiapos' | 'restitutionPdf'
> & {
  profil: Profil | null;
  // Versions du rapport (sans contenu) : chacune se télécharge à part.
  rapportVersions: { version: number; le: string }[];
  aRapport: boolean;
  aLogo: boolean;
  // Un PowerPoint de la restitution a été exporté : il se télécharge à part.
  aPptx: boolean;
  aPdfEntretien: boolean;
  aPdfDeck: boolean;
  // Nom du support du lecteur où cette restitution s'envoie (dossier de l'espace Supports).
  supportId: string;
  // Idem pour l'introduction (support d'ouverture, étape 1).
  supportIntroId: string;
};
export type ProjetPatch = Partial<
  Pick<
    Projet,
    | 'nom'
    | 'activite'
    | 'entrepriseId'
    | 'contactId'
    | 'opportuniteId'
    | 'contexte'
    | 'etape'
    | 'dims'
    | 'statutDiagnostic'
    | 'dateDiagnostic'
    | 'chats'
    | 'revue'
    | 'ditParDirigeant'
    | 'hypotheses'
    | 'questionsAdaptees'
    | 'restitutionAvecProposition'
    | 'proposition'
  >
> & { logo?: { nom: string; base64: string } | null };

export const verifierEspace = (instance: Instance) => {
  if (instance.type !== 'propre')
    throw new DiagnosticIndisponible("Le diagnostic est réservé à l'espace SIMATIS.");
};

// Le rapport et le logo (base64) ne voyagent pas avec la liste : ils se téléchargent à part.
export const vue = ({
  rapport,
  logo,
  pdfEntretien,
  rapportVersions,
  restitutionDiapos,
  restitutionPdf,
  ...projet
}: Projet): ProjetVue => ({
  ...projet,
  rapportVersions: rapportVersions.map(({ version, le }) => ({ version, le })),
  profil: projet.dims ? profilDe(projet.dims) : null,
  aRapport: rapport !== null,
  aLogo: logo !== null,
  aPptx: restitutionDiapos !== null,
  aPdfDeck: restitutionPdf !== null,
  supportId: idSupportDe(projet.nom),
  supportIntroId: idSupportDe(projet.nom, 'introduction'),
  aPdfEntretien: pdfEntretien !== null,
});

export async function listProjets(db: Executor, instance: Instance): Promise<ProjetVue[]> {
  verifierEspace(instance);
  return withInstance(db, instance.id, async (tx) => {
    const rows = await tx
      .select()
      .from(diagnosticProjets)
      .where(eq(diagnosticProjets.instanceId, instance.id))
      .orderBy(desc(diagnosticProjets.updatedAt));
    return rows.map(vue);
  });
}

// Une fiche d'une autre instance est invisible ici (RLS) : elle n'est donc pas trouvée.
async function verifierLiens(
  tx: Tx,
  {
    entrepriseId,
    contactId,
    opportuniteId,
  }: { entrepriseId?: string | null; contactId?: string | null; opportuniteId?: string | null },
) {
  if (entrepriseId) {
    const [trouvee] = await tx
      .select({ id: entreprises.id })
      .from(entreprises)
      .where(and(eq(entreprises.instanceId, currentInstance), eq(entreprises.id, entrepriseId)));
    if (!trouvee) throw new EntrepriseIntrouvable();
  }
  if (contactId) {
    const [trouve] = await tx
      .select({ id: contacts.id })
      .from(contacts)
      .where(and(eq(contacts.instanceId, currentInstance), eq(contacts.id, contactId)));
    if (!trouve) throw new ContactIntrouvable();
  }
  if (opportuniteId) {
    const [trouvee] = await tx
      .select({ id: opportunites.id })
      .from(opportunites)
      .where(and(eq(opportunites.instanceId, currentInstance), eq(opportunites.id, opportuniteId)));
    if (!trouvee) throw new AffaireIntrouvable();
  }
}

export async function createProjet(
  db: Executor,
  instance: Instance,
  input: {
    nom: string;
    activite: string;
    entrepriseId?: string | null;
    contactId?: string | null;
    opportuniteId?: string | null;
  },
): Promise<ProjetVue> {
  verifierEspace(instance);
  return withInstance(db, instance.id, async (tx) => {
    await verifierLiens(tx, input);
    const [row] = await tx
      .insert(diagnosticProjets)
      .values({
        instanceId: instance.id,
        nom: input.nom.trim(),
        activite: input.activite,
        entrepriseId: input.entrepriseId ?? null,
        contactId: input.contactId ?? null,
        opportuniteId: input.opportuniteId ?? null,
      })
      .returning();
    return vue(row!);
  });
}

export async function updateProjet(
  db: Executor,
  instance: Instance,
  id: string,
  { logo, ...patch }: ProjetPatch,
): Promise<ProjetVue> {
  verifierEspace(instance);
  const colonnesLogo =
    logo === undefined ? {} : { logo: logo?.base64 ?? null, logoNom: logo?.nom ?? null };
  return withInstance(db, instance.id, async (tx) => {
    await verifierLiens(tx, patch);
    const [row] = await tx
      .update(diagnosticProjets)
      .set({
        ...patch,
        ...colonnesLogo,
        ...(patch.etape === undefined
          ? {}
          : { etapeMax: sql`greatest(${diagnosticProjets.etapeMax}, ${patch.etape})` }),
        updatedAt: new Date(),
      })
      .where(and(eq(diagnosticProjets.id, id), eq(diagnosticProjets.instanceId, instance.id)))
      .returning();
    if (!row) throw new ProjetIntrouvable('Projet introuvable dans cette instance');
    return vue(row);
  });
}

// Suppression définitive : le rapport, le PDF et la conversation partent avec le projet.
export async function deleteProjet(db: Executor, instance: Instance, id: string): Promise<void> {
  verifierEspace(instance);
  await withInstance(db, instance.id, async (tx) => {
    const supprimes = await tx
      .delete(diagnosticProjets)
      .where(and(eq(diagnosticProjets.id, id), eq(diagnosticProjets.instanceId, instance.id)))
      .returning({ id: diagnosticProjets.id });
    if (supprimes.length === 0)
      throw new ProjetIntrouvable('Projet introuvable dans cette instance');
  });
}

// Le Word du rapport : celui affiché par défaut, celui d'une version précise (`fichier`), ou celui d'un
// numéro (`version`), régénéré depuis son contenu pour les anciennes versions dont l'OS n'a pas le Word.
export async function rapportDe(
  db: Executor,
  instance: Instance,
  id: string,
  { version, fichier }: { version?: number | undefined; fichier?: string | undefined } = {},
): Promise<{ nom: string; contenu: Buffer }> {
  verifierEspace(instance);
  return withInstance(db, instance.id, async (tx) => {
    const [row] = await tx
      .select({
        rapport: diagnosticProjets.rapport,
        nom: diagnosticProjets.rapportNom,
        versions: diagnosticProjets.rapportVersions,
        liens: diagnosticProjets.rapportLiens,
      })
      .from(diagnosticProjets)
      .where(and(eq(diagnosticProjets.id, id), eq(diagnosticProjets.instanceId, instance.id)));
    if (!row) throw new ProjetIntrouvable('Projet introuvable dans cette instance');
    const garde =
      fichier ??
      (version === undefined
        ? undefined
        : row.liens.find((l) => l.version === version && l.fichier)?.fichier);
    if (garde) {
      const word = await lireFichier(tx, instance.id, id, garde);
      if (!word) throw new ProjetIntrouvable('Version du rapport introuvable');
      return word;
    }
    // Un Word affiché sans numéro dans son nom ne passe pas pour la version 1 rédigée par Claude.
    const v =
      version === numeroDuNom(row.nom ?? '')
        ? undefined
        : row.versions.find((x) => x.version === version);
    if (v) {
      // Relu par le schéma : un contenu ancien n'a pas les blocs ajoutés depuis.
      const contenu = contenuRapportSchema.parse(v.contenu);
      return {
        nom: nomFichier(contenu.entreprise, v.version),
        contenu: Buffer.from(genererRapportWord(contenu)),
      };
    }
    if (version !== undefined && version !== versionDuNom(row.nom))
      throw new ProjetIntrouvable('Version du rapport introuvable');
    if (!row.rapport || !row.nom) throw new ProjetIntrouvable('Aucun rapport pour ce projet');
    return { nom: row.nom, contenu: Buffer.from(row.rapport, 'base64') };
  });
}
