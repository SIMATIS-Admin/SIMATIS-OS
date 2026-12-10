import { z } from 'zod';
import { NATURES_PLAN, SOURCES_PLAN, STATUTS_PLAN } from './schema.js';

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
