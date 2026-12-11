import type { MoisProjection } from './plan-projection.js';

// Versements mensuels d'une dépense payée en `nb` fois : le dernier absorbe les centimes de reste, pour que
// la somme soit toujours exactement le montant.
export function versementsDe(montantCents: number, nb: number): number[] {
  const part = Math.floor(montantCents / nb);
  return Array.from({ length: nb }, (_, i) =>
    i === nb - 1 ? montantCents - part * (nb - 1) : part,
  );
}

export type CandidatPlacement = {
  // Mois du premier versement ; les suivants tombent les mois d'après.
  moisPremier: string;
  // La trésorerie la plus basse de l'année une fois la dépense payée, et le mois où elle l'est.
  tresorerieMinCents: number;
  moisDuMinimum: string;
  // Écart au seuil : négatif quand le seuil est franchi.
  margeCents: number;
  passe: boolean;
};

export type Placement = {
  depenseId: string;
  // false tant que la trésorerie au 1er janvier n'est pas saisie : aucun verdict n'est affirmé.
  tresorerieConnue: boolean;
  seuilCents: number;
  // Sans seuil réglé en montant, le zéro sert de seuil.
  seuilParDefaut: boolean;
  // Premier mois où la trésorerie passe déjà sous le seuil sans cette dépense : alors rien ne passe.
  baseSousSeuilEn: string | null;
  candidats: CandidatPlacement[];
  premierMoisQuiPasse: string | null;
};

// Pour chaque mois où la dépense peut commencer, la trésorerie de l'année une fois les versements retranchés.
// `base` est la projection de l'année sans cette dépense. Seuls les mois où tous les versements tiennent
// dans l'année sont proposés : au-delà, la projection ne dit plus rien.
export function placerDepense(
  base: MoisProjection[],
  o: { depenseId: string; versementsCents: number[]; seuilCents: number | null },
): Placement {
  const seuilCents = o.seuilCents ?? 0;
  const commun = { depenseId: o.depenseId, seuilCents, seuilParDefaut: o.seuilCents == null };
  const tresoreries = base.map((m) => m.tresorerieFinCents);
  if (tresoreries.some((t) => t == null))
    return {
      ...commun,
      tresorerieConnue: false,
      baseSousSeuilEn: null,
      candidats: [],
      premierMoisQuiPasse: null,
    };
  const courbe = tresoreries as number[];
  const baseSousSeuilEn = base.find((_, i) => courbe[i]! < seuilCents)?.mois ?? null;
  const candidats: CandidatPlacement[] = [];
  for (let debut = 0; debut + o.versementsCents.length <= base.length; debut++) {
    let paye = 0;
    let min = Infinity;
    let moisDuMinimum = base[0]!.mois;
    base.forEach((m, i) => {
      if (i >= debut && i - debut < o.versementsCents.length) paye += o.versementsCents[i - debut]!;
      const t = courbe[i]! - paye;
      if (t < min) {
        min = t;
        moisDuMinimum = m.mois;
      }
    });
    candidats.push({
      moisPremier: base[debut]!.mois,
      tresorerieMinCents: min,
      moisDuMinimum,
      margeCents: min - seuilCents,
      passe: min >= seuilCents,
    });
  }
  return {
    ...commun,
    tresorerieConnue: true,
    baseSousSeuilEn,
    candidats,
    premierMoisQuiPasse: candidats.find((c) => c.passe)?.moisPremier ?? null,
  };
}
