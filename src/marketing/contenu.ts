import { z } from 'zod';
import { decaler } from '../pilotage/realisees.js';

const texte = (max: number) => z.string().trim().max(max);
export const jourSchema = z.iso.date();

export const themeSchema = z.object({
  nom: texte(80).min(1),
  message: texte(300),
  // 1 = lundi … 5 = vendredi : on ne publie que les jours ouvrés.
  jour: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4), z.literal(5)]),
  mois: z.array(z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/)).max(24),
});

export const contenuPlanSchema = z
  .object({
    cible: texte(500),
    objectif: texte(500),
    debut: jourSchema,
    fin: jourSchema,
    themes: z.array(themeSchema).min(1).max(12),
  })
  .refine((p) => p.fin >= p.debut, { message: 'La fin précède le début', path: ['fin'] })
  .refine((p) => new Set(p.themes.map((t) => t.nom.toLowerCase())).size === p.themes.length, {
    message: 'Deux thèmes portent le même nom',
    path: ['themes'],
  });

export const visuelSchema = z.object({
  format: z.enum(['phrase', 'chiffre', 'carrousel', 'photo']),
  titre: texte(200),
  sousTitre: texte(200).optional(),
  pages: z.array(texte(300)).max(10).optional(),
});

export const propositionSchema = z.object({
  jour: jourSchema,
  theme: texte(80),
  texte: texte(3000).min(1),
  visuel: visuelSchema.nullable(),
  sources: z.array(texte(300)).max(20),
  aVerifier: z.array(texte(300)).max(20),
  matiere: texte(6000),
});

export type Theme = z.infer<typeof themeSchema>;
export type ContenuPlan = z.infer<typeof contenuPlanSchema>;
export type Visuel = z.infer<typeof visuelSchema>;
export type PropositionPublication = z.infer<typeof propositionSchema>;

export type GenreRetouche = 'raccourcir' | 'direct' | 'autre';
export type Retouche = {
  statut: 'demandee' | 'prete' | 'echec';
  genre: GenreRetouche;
  demandeLe: string;
  // Texte au moment de la demande : s'il a changé depuis, l'écran le signale avant de remplacer.
  base: string;
  propose?: string;
  erreur?: string;
};

export type EtatPublication = 'publiee' | 'passee' | 'validee' | 'a_relire';

// 0 = lundi … 6 = dimanche.
const rang = (jour: string) => (new Date(`${jour}T12:00:00Z`).getUTCDay() + 6) % 7;

export const lundiDe = (jour: string): string => decaler(jour, -rang(jour));

// `semaine` (un lundi) : ses jours restants. Sans elle : la semaine qui suit.
export function joursAPreparer(aujourdhui: string, semaine: string | null): string[] {
  const lundi = semaine ?? decaler(lundiDe(aujourdhui), 7);
  return [0, 1, 2, 3, 4].map((n) => decaler(lundi, n)).filter((j) => j >= aujourdhui);
}

export function themeDuJour(
  themes: Theme[],
  jour: string,
): { theme: Theme; repli: boolean } | null {
  const actifs = themes.filter((t) => t.mois.includes(jour.slice(0, 7)));
  const prevu = actifs.find((t) => t.jour === rang(jour) + 1);
  if (prevu) return { theme: prevu, repli: false };
  return actifs[0] ? { theme: actifs[0], repli: true } : null;
}

export function etatPublication(
  p: { jour: string; publieeLe: Date | null; valideeLe?: Date | null },
  aujourdhui: string,
): EtatPublication {
  if (p.publieeLe) return 'publiee';
  if (p.jour < aujourdhui) return 'passee';
  return p.valideeLe ? 'validee' : 'a_relire';
}
