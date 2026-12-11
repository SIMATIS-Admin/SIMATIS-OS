import type { PlanComplet } from './service.js';

export type Suivi = {
  avancement: { faites: number; total: number; pourcentage: number };
  retards: { ref: string; titre: string; fin: string; jours: number }[];
  jalonsManques: { libelle: string; date: string; jours: number }[];
  prochainsJalons: { libelle: string; date: string; type: string }[];
};

const JOUR = 864e5;
const MAX_PROCHAINS = 5;

// Le jour courant à Paris : un plan se lit à l'heure de Marc, pas à celle du serveur.
export const aujourdhuiParis = (maintenant: Date = new Date()): string =>
  maintenant.toLocaleDateString('sv-SE', { timeZone: 'Europe/Paris' });

// Les dates sont des jours « AAAA-MM-JJ » : on les compare en UTC, sans heure d'été.
const joursEntre = (avant: string, apres: string): number =>
  Math.round((Date.parse(apres) - Date.parse(avant)) / JOUR);

// Le retard est calculé, jamais saisi : la fin est passée et l'action n'est ni faite ni abandonnée.
// Une activité continue (rituel) n'a pas de fin à tenir.
export function calculerSuivi(complet: PlanComplet, aujourdhui: string): Suivi {
  const actives = complet.actions.filter((a) => a.statut !== 'abandonnee');
  const faites = actives.filter((a) => a.statut === 'faite').length;

  const retards = complet.actions
    .filter(
      (a) =>
        !!a.fin &&
        a.fin < aujourdhui &&
        !a.continue &&
        a.statut !== 'faite' &&
        a.statut !== 'abandonnee',
    )
    .map((a) => ({
      ref: a.ref,
      titre: a.titre,
      fin: a.fin!,
      jours: joursEntre(a.fin!, aujourdhui),
    }))
    .sort((x, y) => y.jours - x.jours);

  const ouverts = complet.jalons.filter((j) => !j.atteintLe);
  const jalonsManques = ouverts
    .filter((j) => j.date < aujourdhui)
    .map((j) => ({ libelle: j.libelle, date: j.date, jours: joursEntre(j.date, aujourdhui) }))
    .sort((x, y) => y.jours - x.jours);
  const prochainsJalons = ouverts
    .filter((j) => j.date >= aujourdhui)
    .sort((x, y) => x.date.localeCompare(y.date))
    .slice(0, MAX_PROCHAINS)
    .map((j) => ({ libelle: j.libelle, date: j.date, type: j.type }));

  return {
    avancement: {
      faites,
      total: actives.length,
      pourcentage: actives.length ? Math.round((faites / actives.length) * 100) : 0,
    },
    retards,
    jalonsManques,
    prochainsJalons,
  };
}
