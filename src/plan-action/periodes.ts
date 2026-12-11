export const FREQUENCES = ['semaine', 'mois', 'trimestre'] as const;
export type Frequence = (typeof FREQUENCES)[number];

// Les jours sont des « AAAA-MM-JJ » calculés en UTC : aucune heure d'été ne décale une période.
const JOUR_MS = 864e5;
const enJour = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const premier = (annee: number, mois: number) => enJour(Date.UTC(annee, mois, 1));

// Le premier jour de la période qui contient `jour` : lundi, 1er du mois, 1er du trimestre civil.
export function debutPeriode(jour: string, frequence: Frequence): string {
  const d = new Date(`${jour}T00:00:00Z`);
  if (frequence === 'semaine') {
    const depuisLundi = (d.getUTCDay() + 6) % 7;
    return enJour(d.getTime() - depuisLundi * JOUR_MS);
  }
  const mois = frequence === 'mois' ? d.getUTCMonth() : d.getUTCMonth() - (d.getUTCMonth() % 3);
  return premier(d.getUTCFullYear(), mois);
}

export function periodeSuivante(debut: string, frequence: Frequence): string {
  const d = new Date(`${debut}T00:00:00Z`);
  if (frequence === 'semaine') return enJour(d.getTime() + 7 * JOUR_MS);
  return premier(d.getUTCFullYear(), d.getUTCMonth() + (frequence === 'mois' ? 1 : 3));
}

// Les débuts de période depuis celle qui contient `depuis` jusqu'à celle qui contient `jusqua`,
// bornes comprises. Au plus `max` périodes, les plus récentes : un plan très ancien ne déclenche pas
// des centaines de calculs.
export function periodesJusqua(
  depuis: string,
  jusqua: string,
  frequence: Frequence,
  max = 120,
): string[] {
  const dernier = debutPeriode(jusqua, frequence);
  const liste: string[] = [];
  for (let p = debutPeriode(depuis, frequence); p <= dernier; p = periodeSuivante(p, frequence))
    liste.push(p);
  return liste.slice(-max);
}
