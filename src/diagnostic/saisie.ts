import { z } from 'zod';
import { activiteValide } from './activites.js';
import { propositionSchema } from './proposition.js';
import { typeLogo } from './support.js';

// Modèles et efforts proposés pour l'assistant de chaque étape (le chat tourne sur claude.ai).
export const MODELES = ['haiku', 'sonnet', 'opus', 'fable'] as const;
export const EFFORTS = ['faible', 'moyen', 'eleve', 'max'] as const;

const activite = z.string().refine(activiteValide, 'Activité inconnue');
const note = z.number().min(0).max(10);
const lienClaude = z
  .string()
  .trim()
  .max(500)
  .refine(
    (v) => v === '' || /^https:\/\/claude\.ai\//.test(v),
    'Le lien doit pointer vers claude.ai',
  );

export const creationSchema = z.object({
  nom: z.string().trim().min(1, 'Nom requis').max(200),
  activite,
  entrepriseId: z.string().uuid().nullish(),
  contactId: z.string().uuid().nullish(),
  opportuniteId: z.string().uuid().nullish(),
});

// Une question adaptée : texte et libellés de réponse bornés comme sur le site (600 et 120 caractères).
const questionAdaptee = z.object({
  texte: z.string().trim().min(1).max(600).optional(),
  options: z
    .partialRecord(z.enum(['A', 'B', 'C', 'D', 'E']), z.string().trim().min(1).max(120))
    .optional(),
});
export const questionsAdapteesSchema = z
  .record(
    z.string().regex(/^[^#]{1,80}#\d{1,3}$/, 'Clé « rubrique#numéro » attendue'),
    questionAdaptee,
  )
  .refine((q) => Object.keys(q).length <= 80, 'Trop de questions');

export const projetSchema = z
  .object({
    nom: z.string().trim().min(1).max(200).optional(),
    activite: activite.optional(),
    entrepriseId: z.string().uuid().nullable().optional(),
    contactId: z.string().uuid().nullable().optional(),
    opportuniteId: z.string().uuid().nullable().optional(),
    contexte: z.string().max(5000).optional(),
    etape: z.number().int().min(1).max(5).optional(),
    dims: z.object({ outils: note, strategie: note, polyvalence: note }).nullable().optional(),
    statutDiagnostic: z.enum(['Rapport à rédiger', 'Restitué']).nullable().optional(),
    dateDiagnostic: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .nullable()
      .optional(),
    // Formulaire de l'étape 1, pour adapter le support d'ouverture.
    ditParDirigeant: z.string().max(5000).optional(),
    hypotheses: z.string().max(5000).optional(),
    // Questions adaptées à ce client ; null revient au questionnaire de base.
    questionsAdaptees: questionsAdapteesSchema.nullable().optional(),
    // Logo en base64 (PNG, JPEG ou WebP), au plus 500 Ko une fois décodé.
    logo: z
      .object({
        nom: z
          .string()
          .trim()
          .min(1)
          .max(200)
          .refine((n) => typeLogo(n) !== null, 'Logo : PNG, JPEG ou WebP'),
        base64: z
          .string()
          .min(1)
          .max(700_000, 'Logo trop lourd (500 Ko au plus)')
          .regex(/^[A-Za-z0-9+/]+=*$/, 'Logo illisible'),
      })
      .nullable()
      .optional(),
    // Formulaire de revue saisi dans l'OS (commentaires, choix par préconisation et par action).
    revue: z.record(z.string(), z.unknown()).nullable().optional(),
    // Étape 5 : inclure ou non la proposition de collaboration dans le deck de restitution.
    restitutionAvecProposition: z.boolean().optional(),
    proposition: propositionSchema.nullable().optional(),
    chats: z
      .record(
        z.string().regex(/^[1-5]$/),
        z.object({
          modele: z.enum(MODELES),
          effort: z.enum(EFFORTS),
          lien: lienClaude,
        }),
      )
      .optional(),
  })
  .strict();
