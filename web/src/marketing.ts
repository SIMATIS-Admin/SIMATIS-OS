// Calculs et libellés des écrans Marketing, partagés entre Publications et Plan.
export const JOURS = ['Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi'] as const;

const date = (jour: string) => new Date(`${jour}T12:00:00Z`);
const fr = (jour: string, options: Intl.DateTimeFormatOptions) =>
  date(jour).toLocaleDateString('fr-FR', { timeZone: 'UTC', ...options });

export const decaler = (jour: string, n: number) => {
  const d = date(jour);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

export const jourCourt = (jour: string) => {
  const nom = fr(jour, { weekday: 'short' });
  return `${nom.charAt(0).toUpperCase()}${nom.slice(1)} ${date(jour).getUTCDate()}`;
};

export const jourLong = (jour: string) => {
  const t = fr(jour, { weekday: 'long', day: 'numeric', month: 'long' });
  return t.charAt(0).toUpperCase() + t.slice(1);
};

export const dateLongue = (jour: string) =>
  fr(jour, { day: 'numeric', month: 'long', year: 'numeric' }).replace(/^1 /, '1er ');

export const nomMois = (mois: string) => fr(`${mois}-01`, { month: 'long', year: 'numeric' });

// `n` mois consécutifs à partir du mois de `jour`, au format AAAA-MM.
export const moisDepuis = (jour: string, n = 3) =>
  Array.from({ length: n }, (_, i) => {
    const d = date(`${jour.slice(0, 7)}-01`);
    d.setUTCMonth(d.getUTCMonth() + i);
    return d.toISOString().slice(0, 7);
  });

export const dernierJour = (mois: string) => {
  const d = date(`${mois}-01`);
  d.setUTCMonth(d.getUTCMonth() + 1);
  return decaler(d.toISOString().slice(0, 10), -1);
};
