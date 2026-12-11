import type { Cascade } from './plan.js';

// Taux réduit de l'impôt sur les sociétés : 15 % jusqu'à ce résultat, 25 % au-delà (conditions du taux
// réduit supposées remplies). Les acomptes ne sont pas calculés : le solde est dû vers mai de l'année suivante.
const PLAFOND_TAUX_REDUIT_CENTS = 4_250_000;

export function impotSocietes(resultatCents: number): number {
  if (resultatCents <= 0) return 0;
  const reduit = Math.min(resultatCents, PLAFOND_TAUX_REDUIT_CENTS);
  const normal = resultatCents - reduit;
  return Math.round(reduit * 0.15 + normal * 0.25);
}

export type MoisProjection = {
  mois: string;
  encaisseHtCents: number;
  fraisSocieteHtCents: number;
  fraisRemboursesCents: number;
  netCents: number;
  urssafCents: number;
  // Ce que le mois ajoute à la société, avant impôt.
  resteCents: number;
  // null tant que le solde de départ n'est pas renseigné : on n'invente pas un zéro.
  tresorerieFinCents: number | null;
  souSeuil: boolean;
};

export type ProjectionAnnee = {
  mois: MoisProjection[];
  resultatCents: number;
  impotCents: number;
  tresorerieFinCents: number | null;
  // Trésorerie de fin d'année une fois l'impôt de l'année mis de côté (il se paie après les douze mois).
  tresorerieFinApresIsCents: number | null;
  // Frais avancés par Marc que la société ne lui a pas remboursés dans l'année.
  soldeDuAssocieCents: number;
  premierMoisSousSeuil: string | null;
};

// Projette l'année à partir des cascades mensuelles : une seule logique de calcul pour le mois et pour
// l'année. La trésorerie est une estimation de pilotage (hors décalages de TVA et de paiement) : elle ne
// remplace pas l'onglet Trésorerie.
export function projeterAnnee(
  cascades: Cascade[],
  o: {
    tresorerieDepartCents: number | null;
    rembourserAssocie: boolean;
    seuilCents: number | null;
  },
): ProjectionAnnee {
  let tresorerie = o.tresorerieDepartCents;
  let soldeDu = 0;
  const mois = cascades.map((c): MoisProjection => {
    const rembourses = c.fraisRembourses.totalCents;
    const reste = c.resteSocieteCents;
    // Sans remboursement, ces frais ne quittent pas la société : ils deviennent une dette envers Marc.
    const variation = o.rembourserAssocie ? reste : reste + rembourses;
    if (!o.rembourserAssocie) soldeDu += rembourses;
    if (tresorerie != null) tresorerie += variation;
    return {
      mois: c.mois,
      encaisseHtCents: c.encaisseHtCents,
      fraisSocieteHtCents: c.fraisSocieteHtCents,
      fraisRemboursesCents: rembourses,
      netCents: c.netCents,
      urssafCents: c.urssafCents,
      resteCents: reste,
      tresorerieFinCents: tresorerie,
      souSeuil: tresorerie != null && o.seuilCents != null && tresorerie < o.seuilCents,
    };
  });
  const resultatCents = mois.reduce((t, m) => t + m.resteCents, 0);
  const impotCents = impotSocietes(resultatCents);
  const tresorerieFinCents = mois.length ? mois[mois.length - 1]!.tresorerieFinCents : tresorerie;
  return {
    mois,
    resultatCents,
    impotCents,
    tresorerieFinCents,
    tresorerieFinApresIsCents: tresorerieFinCents == null ? null : tresorerieFinCents - impotCents,
    soldeDuAssocieCents: soldeDu,
    premierMoisSousSeuil: mois.find((m) => m.souSeuil)?.mois ?? null,
  };
}
