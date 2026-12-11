import type { FrequenceIndicateur, ReleveIndicateur, UniteIndicateur } from '../../api.js';

const MOIS = [
  'janvier',
  'février',
  'mars',
  'avril',
  'mai',
  'juin',
  'juillet',
  'août',
  'septembre',
  'octobre',
  'novembre',
  'décembre',
];

export function texteValeur(valeur: number | null, unite: UniteIndicateur): string {
  if (valeur === null) return '—';
  const nombre = valeur.toLocaleString('fr-FR', { maximumFractionDigits: 2 });
  if (unite === 'euros') return `${nombre} €`;
  if (unite === 'pourcent') return `${nombre} %`;
  return nombre;
}

export function libellePeriode(periode: string, frequence: FrequenceIndicateur): string {
  const [annee, mois, jour] = periode.split('-');
  if (frequence === 'semaine') return `semaine du ${jour}/${mois}/${annee}`;
  if (frequence === 'trimestre') return `T${Math.floor((Number(mois) - 1) / 3) + 1} ${annee}`;
  return `${MOIS[Number(mois) - 1] ?? mois} ${annee}`;
}

export function texteTendance(
  tendance: 'hausse' | 'baisse' | 'stable' | null,
  favorable: boolean | null,
): { texte: string; ton: 'bon' | 'mauvais' | 'neutre' } | null {
  if (!tendance) return null;
  if (tendance === 'stable') return { texte: 'Stable', ton: 'neutre' };
  return {
    texte: tendance === 'hausse' ? 'En hausse' : 'En baisse',
    ton: favorable ? 'bon' : 'mauvais',
  };
}

export type Courbe = {
  points: { x: number; y: number; manuel: boolean }[];
  yCible: number | null;
};

// Les relevés répartis à égale distance, sur une échelle commune avec la cible : la plus haute valeur
// en haut du dessin. Un seul relevé se place au centre.
export function courbe(
  releves: ReleveIndicateur[],
  cible: number | null,
  zone: { largeur: number; hauteur: number; marge: number },
): Courbe {
  const valeurs = [...releves.map((r) => r.valeur), ...(cible === null ? [] : [cible])];
  if (valeurs.length === 0) return { points: [], yCible: null };
  const min = Math.min(...valeurs);
  const max = Math.max(...valeurs);
  const { largeur, hauteur, marge } = zone;
  const y = (v: number) =>
    max === min ? hauteur / 2 : hauteur - marge - ((v - min) / (max - min)) * (hauteur - 2 * marge);
  const x = (i: number) =>
    releves.length === 1 ? largeur / 2 : marge + (i * (largeur - 2 * marge)) / (releves.length - 1);
  return {
    points: releves.map((r, i) => ({ x: x(i), y: y(r.valeur), manuel: r.origine === 'manuel' })),
    yCible: cible === null ? null : y(cible),
  };
}
