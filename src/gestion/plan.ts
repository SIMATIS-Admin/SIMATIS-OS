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

// Une grosse dépense dont Marc cherche le bon moment : payée en 1 à 12 mensualités consécutives, à partir du
// mois choisi. Tant que `moisPremier` est vide elle n'est pas placée et ne pèse pas sur l'année. Montant hors
// taxes, comme les abonnements : la projection ne suit pas la TVA.
export const depenseAPlacerSchema = z.object({
  id: z.uuid(),
  libelle: z.string().trim().min(1).max(120),
  montantHtCents: z.number().int().min(1).max(100_000_000),
  versements: z.number().int().min(1).max(12),
  moisPremier: mois.nullable(),
});
export type DepenseAPlacer = z.infer<typeof depenseAPlacerSchema>;

export const planSchema = z.object({
  annee: z.number().int().min(2026).max(2100),
  trajets: z.array(trajetTypeSchema).max(10),
  abonnements: z.array(abonnementFictifSchema).max(30),
  depensesAPlacer: z.array(depenseAPlacerSchema).max(10).default([]),
  // Trésorerie au 1er janvier de l'année du plan ; null tant qu'elle n'est pas saisie (provisoire jusqu'à
  // la clôture de l'exercice précédent).
  tresorerieDepartCents: z
    .number()
    .int()
    .min(-100_000_000_00)
    .max(100_000_000_00)
    .nullable()
    .default(null),
  // Chaque mois, la société rembourse à Marc les frais qu'il a avancés. À false, l'argent reste dans la
  // société et un solde dû à Marc se constitue.
  rembourserAssocie: z.boolean().default(true),
});
export type Plan = z.infer<typeof planSchema>;

export const PLAN_VIDE: Plan = {
  annee: 2027,
  trajets: [],
  abonnements: [],
  depensesAPlacer: [],
  tresorerieDepartCents: null,
  rembourserAssocie: true,
};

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

// Une ligne de la cascade : ce que Marc voit, peut simuler (montant, exclusion) ou, quand elle vient de
// Gestion, appliquer dans Gestion. `cle` est stable : `revenu:<id>` et `depense:<id>` pour Gestion,
// `plan:...` pour ce que le plan ajoute.
export type LigneCascade = {
  cle: string;
  libelle: string;
  detail: string | null;
  // 'ik', 'peage' et 'avance' répartissent les frais remboursés.
  nature: 'ik' | 'peage' | 'avance' | null;
  // Montant retenu (0 si la ligne est exclue) et montant d'origine, avant la simulation.
  montantCents: number;
  montantInitialCents: number;
  ajuste: 'modifie' | 'exclu' | null;
  // Présent seulement pour une ligne qui existe dans Gestion. `tvaCents` : TVA d'une dépense, pour
  // reporter un montant hors taxes dans Gestion.
  origine: {
    kind: 'revenu' | 'depense';
    id: string;
    type: string | null;
    recurrente: boolean;
    tvaCents: number | null;
  } | null;
};
export type DetailCascade = {
  recettes: LigneCascade[];
  fraisSociete: LigneCascade[];
  fraisRembourses: LigneCascade[];
};
export const DETAIL_VIDE: DetailCascade = { recettes: [], fraisSociete: [], fraisRembourses: [] };

// Simulation d'une ligne : un autre montant, ou la ligne mise de côté.
export const ajustementSchema = z.object({
  cle: z.string().min(1).max(120),
  exclu: z.boolean().optional(),
  montantCents: z.number().int().min(0).max(100_000_000_00).optional(),
});
export type Ajustement = z.infer<typeof ajustementSchema>;

export function ajusterLigne(
  l: Omit<LigneCascade, 'montantInitialCents' | 'ajuste'>,
  ajustements: Ajustement[],
): LigneCascade {
  const a = ajustements.find((x) => x.cle === l.cle);
  const initial = l.montantCents;
  if (a?.exclu) return { ...l, montantCents: 0, montantInitialCents: initial, ajuste: 'exclu' };
  if (a?.montantCents !== undefined && a.montantCents !== initial)
    return { ...l, montantCents: a.montantCents, montantInitialCents: initial, ajuste: 'modifie' };
  return { ...l, montantInitialCents: initial, ajuste: null };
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
  // Le détail ligne par ligne, d'où viennent les totaux ci-dessus.
  detail: DetailCascade;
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
  detail: DetailCascade;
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
    detail: e.detail,
  };
}
