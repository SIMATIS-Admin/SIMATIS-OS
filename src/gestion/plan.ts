import { z } from 'zod';
import { indemnitesParTrajet, type Tranche } from './ik-bareme.js';

// Hypothèses du plan de rémunération (enregistrées dans le modèle des réglages de Gestion). Elles ne
// sortent jamais du plan : aucune recette, dépense ni trajet réel n'est créé à partir d'elles.
const mois = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);

// Un déplacement qui se répète : N aller-retours par mois vers un lieu déjà enregistré dans les IK.
export const trajetTypeSchema = z.object({
  lieuId: z.uuid(),
  allersRetoursParMois: z.number().int().min(1).max(31),
  depuis: mois,
  // Par aller-retour : péage TTC avancé, et billet refacturé au client (HT).
  peageCents: z.number().int().min(0).max(1_000_000),
  refactureHtCents: z.number().int().min(0).max(1_000_000),
});
export type TrajetType = z.infer<typeof trajetTypeSchema>;

// Un abonnement « si je signe » : il n'existe que dans le plan.
export const abonnementFictifSchema = z.object({
  id: z.uuid(),
  libelle: z.string().trim().min(1).max(120),
  montantMensuelHtCents: z.number().int().min(0).max(100_000_000),
  depuis: mois,
});
export type AbonnementFictif = z.infer<typeof abonnementFictifSchema>;

export const planSchema = z.object({
  annee: z.number().int().min(2026).max(2100),
  trajets: z.array(trajetTypeSchema).max(10),
  abonnements: z.array(abonnementFictifSchema).max(30),
});
export type Plan = z.infer<typeof planSchema>;

export const PLAN_VIDE: Plan = { annee: 2027, trajets: [], abonnements: [] };

// Indemnité kilométrique d'un mois de trajets types : `nb` aller-retours de `km` chacun, calculés trajet
// après trajet sur le cumul annuel (`kmAvant` = kilomètres déjà faits dans l'année), car le barème est
// progressif.
export function ikTrajetsTypes(
  tranches: Tranche[],
  kmAvant: number,
  lignes: { km: number; nb: number }[],
): number {
  const kms = lignes.flatMap((l) => Array.from({ length: l.nb }, () => l.km));
  return indemnitesParTrajet(tranches, kmAvant, kms).reduce((t, x) => t + x.indemniteCents, 0);
}

export type Cascade = {
  mois: string;
  // Recettes réelles retenues + abonnements « si je signe » + billets refacturés des trajets types.
  encaisseCalculeHtCents: number;
  // Le calculé, ou la valeur que Marc force pour tester un montant rond.
  encaisseHtCents: number;
  fraisSocieteHtCents: number;
  fraisRembourses: {
    ikCents: number;
    peagesPrevusCents: number;
    // Loyer et autres dépenses avancées par l'associé.
    fraisAvancesCents: number;
    totalCents: number;
  };
  netCents: number;
  urssafCents: number;
  resteSocieteCents: number;
  // Ce qui arrive sur le compte perso : la rémunération nette et les frais remboursés.
  comptePersoCents: number;
  avertissements: string[];
};

export function cascade(e: {
  mois: string;
  encaisseCalculeHtCents: number;
  encaisseForceCents: number | null;
  fraisSocieteHtCents: number;
  ikCents: number;
  peagesPrevusCents: number;
  fraisAvancesCents: number;
  netCents: number;
  urssafCents: number;
  avertissements: string[];
}): Cascade {
  const encaisseHtCents = e.encaisseForceCents ?? e.encaisseCalculeHtCents;
  const totalCents = e.ikCents + e.peagesPrevusCents + e.fraisAvancesCents;
  return {
    mois: e.mois,
    encaisseCalculeHtCents: e.encaisseCalculeHtCents,
    encaisseHtCents,
    fraisSocieteHtCents: e.fraisSocieteHtCents,
    fraisRembourses: {
      ikCents: e.ikCents,
      peagesPrevusCents: e.peagesPrevusCents,
      fraisAvancesCents: e.fraisAvancesCents,
      totalCents,
    },
    netCents: e.netCents,
    urssafCents: e.urssafCents,
    resteSocieteCents:
      encaisseHtCents - e.fraisSocieteHtCents - totalCents - e.netCents - e.urssafCents,
    comptePersoCents: e.netCents + totalCents,
    avertissements: e.avertissements,
  };
}
