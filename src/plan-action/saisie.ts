import { z } from 'zod';
import {
  CAMPS,
  NATURES_PLAN,
  PROFILS,
  ROLES_RACI,
  SOURCES_PLAN,
  STATUTS_ACTION,
  STATUTS_PLAN,
  TYPES_JALON,
} from './schema.js';

export const jour = z.iso.date('Date au format AAAA-MM-JJ attendue');
const texte = (max: number) => z.string().trim().max(max);
const titre = z.string().trim().min(1, 'Titre requis').max(200);

export const creationPlanSchema = z.object({
  titre,
  nature: z.enum(NATURES_PLAN),
  entrepriseId: z.uuid().optional(),
  sourceType: z.enum(SOURCES_PLAN).optional(),
  sourceRef: texte(500).nullish(),
  demarrage: jour.nullish(),
});
export type CreationPlan = z.infer<typeof creationPlanSchema>;

// La nature et l'entreprise ne changent pas après la création : le plan formel est une copie du plan
// commercial (spec), pas le même plan qui change de nature.
export const patchPlanSchema = z.object({
  titre: titre.optional(),
  sourceType: z.enum(SOURCES_PLAN).optional(),
  sourceRef: texte(500).nullish(),
  demarrage: jour.nullish(),
  demarrageConfirme: z.boolean().optional(),
  statut: z.enum(STATUTS_PLAN).optional(),
  notePrivee: texte(10_000).nullish(),
});
export type PatchPlan = z.infer<typeof patchPlanSchema>;

// Éléments du plan : un jeu de schémas par genre, utilisé par le service et les routes.
export const GENRES = [
  'phases',
  'acteurs',
  'chantiers',
  'actions',
  'responsabilites',
  'jalons',
] as const;
export type GenreElement = (typeof GENRES)[number];
export const estGenre = (v: string): v is GenreElement => (GENRES as readonly string[]).includes(v);

const libelle = z.string().trim().min(1, 'Libellé requis').max(200);
const ordre = z.number().int().min(0).max(100_000);

export const phaseCreation = z.object({
  libelle,
  debut: jour,
  fin: jour,
  ordre: ordre.optional(),
});
export const phasePatch = phaseCreation.partial();

export const acteurCreation = z.object({
  camp: z.enum(CAMPS),
  contactId: z.uuid().nullish(),
  libelle,
  domaine: texte(200).nullish(),
  profil: z.enum(PROFILS).nullish(),
});
export const acteurPatch = acteurCreation.partial();

export const chantierCreation = z.object({
  numero: z.number().int().min(1).max(10_000).optional(),
  titre,
  priorite: texte(100).nullish(),
  couleur: texte(50).nullish(),
  ordre: ordre.optional(),
});
export const chantierPatch = chantierCreation.partial();

export const actionCreation = z.object({
  chantierId: z.uuid().optional(),
  parentId: z.uuid().nullish(),
  ref: texte(50).min(1).optional(),
  titre,
  livrable: texte(500).nullish(),
  debut: jour.nullish(),
  fin: jour.nullish(),
  continue: z.boolean().optional(),
  statut: z.enum(STATUTS_ACTION).optional(),
  avancement: z.number().int().min(0).max(100).nullish(),
  notePrivee: texte(10_000).nullish(),
  ordre: ordre.optional(),
});
// Le chantier et le parent ne changent pas : une sous-action suit toujours son action.
export const actionPatch = actionCreation.omit({ chantierId: true, parentId: true }).partial();

export const responsabiliteCreation = z.object({
  actionId: z.uuid(),
  acteurId: z.uuid(),
  role: z.enum(ROLES_RACI),
  du: jour.nullish(),
  au: jour.nullish(),
});
export const responsabilitePatch = responsabiliteCreation.omit({ actionId: true }).partial();

export const jalonCreation = z.object({
  date: jour,
  libelle,
  type: z.enum(TYPES_JALON).optional(),
  actionId: z.uuid().nullish(),
  description: texte(10_000).nullish(),
});
// Cocher un jalon atteint écrit le jour ; le décocher le vide.
export const jalonPatch = jalonCreation.extend({ atteintLe: jour.nullish() }).partial();

// Corps de « revues » : le jalon auquel la revue se rattache et sa date, tous deux facultatifs.
export const revueCreation = z.object({ jalonId: z.uuid().nullish(), date: jour.nullish() });
// On n'écrit que le compte rendu, ou on tient la revue : un retour en arrière n'existe pas.
export const revuePatch = z.object({
  compteRendu: z.string().max(6000).nullish(),
  statut: z.literal('tenue').optional(),
});

// Corps de « versions » : un libellé facultatif.
export const versionSchema = z.object({ libelle: texte(200).nullish() });
// Corps de « décaler » : la nouvelle date de démarrage.
export const decalageSchema = z.object({ demarrage: jour });
// Corps de « depuis-commercial » : le plan commercial envoyé, et le démarrage choisi à la signature.
export const copieSchema = z.object({ planCommercialId: z.uuid(), demarrage: jour.nullish() });
// Corps de « brouillon » : d'où Claude tire le premier jet. Les notes collées sont plafonnées côté service.
export const brouillonSchema = z.object({
  source: z.enum(['diagnostic', 'notes']),
  texte: z.string().max(60_000).nullish(),
  consigne: z.string().max(2000).nullish(),
});
// Corps de « conversation » : la modification demandée à Claude, en français.
export const questionSchema = z.object({ texte: z.string().max(5000) });
// Corps de « appliquer » : les changements cochés (tous, si rien n'est précisé).
export const appliquerSchema = z.object({
  indices: z.array(z.number().int().min(0)).max(12).optional(),
});
