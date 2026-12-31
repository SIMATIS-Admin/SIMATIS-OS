import { readFile } from 'node:fs/promises';
import { z } from 'zod';

const limiteSchema = z.object({
  restant: z.number().min(0).max(100),
  // Vide tant qu'aucune fenêtre n'est ouverte : elle commence au prochain usage.
  reinitialiseLe: z.iso.datetime().nullable(),
});

const fournisseurSchema = z.object({
  // Plus ancienne que le relevé quand celui-ci a échoué et que la mesure d'avant est gardée.
  mesureLe: z.iso.datetime().optional(),
  plan: z.string().min(1).max(80).nullable().optional(),
  fenetre5h: limiteSchema,
  hebdomadaire: limiteSchema,
});

const fichierSchema = z
  .object({
    actualiseLe: z.iso.datetime(),
    claude: fournisseurSchema.optional(),
    claudeDeconnecte: z.boolean().optional(),
    chatgpt: fournisseurSchema.optional(),
  })
  .strict();

export type LimiteIA = z.infer<typeof limiteSchema>;
export type FournisseurIA = {
  id: 'claude' | 'chatgpt';
  nom: string;
  etat: 'ok' | 'indisponible' | 'deconnecte' | 'erreur';
  mesureLe?: string | null;
  plan: string | null;
  fenetre5h: LimiteIA | null;
  hebdomadaire: LimiteIA | null;
};
export type LimitesIA = { actualiseLe: string | null; fournisseurs: FournisseurIA[] };

const vide = (id: FournisseurIA['id'], etat: FournisseurIA['etat']): FournisseurIA => ({
  id,
  nom: id === 'claude' ? 'Claude' : 'ChatGPT',
  etat,
  mesureLe: null,
  plan: null,
  fenetre5h: null,
  hebdomadaire: null,
});

export async function lireLimitesIA(fichier: string): Promise<LimitesIA> {
  let contenu: string;
  try {
    contenu = await readFile(fichier, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return {
        actualiseLe: null,
        fournisseurs: [vide('claude', 'indisponible'), vide('chatgpt', 'indisponible')],
      };
    }
    return {
      actualiseLe: null,
      fournisseurs: [vide('claude', 'erreur'), vide('chatgpt', 'erreur')],
    };
  }

  let brut: unknown;
  try {
    brut = JSON.parse(contenu);
  } catch {
    brut = null;
  }
  const resultat = fichierSchema.safeParse(brut);
  if (!resultat.success) {
    return {
      actualiseLe: null,
      fournisseurs: [vide('claude', 'erreur'), vide('chatgpt', 'erreur')],
    };
  }

  const fournisseur = (id: FournisseurIA['id']): FournisseurIA => {
    const donnees = resultat.data[id];
    return donnees
      ? {
          id,
          nom: id === 'claude' ? 'Claude' : 'ChatGPT',
          etat: 'ok',
          mesureLe: donnees.mesureLe ?? resultat.data.actualiseLe,
          plan: donnees.plan ?? null,
          fenetre5h: donnees.fenetre5h,
          hebdomadaire: donnees.hebdomadaire,
        }
      : vide(id, id === 'claude' && resultat.data.claudeDeconnecte ? 'deconnecte' : 'indisponible');
  };

  return {
    actualiseLe: resultat.data.actualiseLe,
    fournisseurs: [fournisseur('claude'), fournisseur('chatgpt')],
  };
}
