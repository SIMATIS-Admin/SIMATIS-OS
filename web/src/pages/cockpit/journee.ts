// La journée en frise : les rendez-vous, l'heure qu'il est, et le temps entre eux.
import type { CreneauCockpit, SelectionCockpit } from '../../api.js';
import { arrondir } from './outils.js';
import { MINUTE } from './temps.js';

// Nomenclature de l'agenda : « V - Client x Hôte - Motif ». Collé, le tiret ne vaut qu'après une de
// ses lettres et devant une majuscule : « E-commerce » n'en est pas.
const PREFIXE = /^(?:[A-Za-z](?: ?- | -)|[BPRV]-(?=\p{Lu}))/u;

export function nomCourt(titre: string): { nom: string; motif: string | null } {
  const net = titre.replace(/\s+/g, ' ').trim();
  if (!net) return { nom: 'Rendez-vous', motif: null };
  if (!PREFIXE.test(net)) return { nom: net, motif: null };
  const [qui = '', ...motif] = net.replace(PREFIXE, '').split(' - ');
  return { nom: qui.split(/ x /i)[0]?.trim() || net, motif: motif.join(' - ') || null };
}

type Rdv = {
  nom: string;
  motif: string | null;
  debut: string;
  fin: string;
  lien: string | null;
};
export type BlocJour =
  | ({ genre: 'passe' } & Rdv)
  | { genre: 'maintenant' }
  | { genre: 'libre'; debut: string; minutes: number; reserve: boolean; hauteur: number }
  | ({ genre: 'rdv'; hauteur: number } & Rdv);

const TROU_MIN = 10;
const borner = (min: number, valeur: number, max: number) =>
  Math.round(Math.min(max, Math.max(min, valeur)));

export function frise(
  { agenda, heures }: Pick<SelectionCockpit, 'agenda' | 'heures'>,
  maintenant: number,
): BlocJour[] {
  const vrais = agenda.filter((a) => !a.reserve);
  const reserves = agenda.filter((a) => a.reserve);
  const vue = ({ titre, debut, fin, lien }: CreneauCockpit): Rdv => ({
    ...nomCourt(titre),
    debut,
    fin,
    lien,
  });
  const trou = (debut: number, fin: number): BlocJour[] => {
    const minutes = Math.floor((fin - debut) / MINUTE);
    if (minutes < TROU_MIN) return [];
    const couvert = reserves.reduce(
      (n, r) =>
        n + Math.max(0, Math.min(fin, Date.parse(r.fin)) - Math.max(debut, Date.parse(r.debut))),
      0,
    );
    return [
      {
        genre: 'libre',
        debut: new Date(debut).toISOString(),
        minutes: arrondir(minutes),
        reserve: couvert * 2 >= fin - debut,
        hauteur: borner(34, minutes * 0.75, 120),
      },
    ];
  };
  const finis = vrais.filter((r) => Date.parse(r.fin) <= maintenant);
  const blocs: BlocJour[] = [
    ...finis.map((r) => ({ genre: 'passe' as const, ...vue(r) })),
    { genre: 'maintenant' },
  ];
  const finJournee = Date.parse(heures.fin);
  // À la minute, comme l'heure affichée.
  let libreDepuis = Math.max(Math.floor(maintenant / MINUTE) * MINUTE, Date.parse(heures.debut));
  for (const r of vrais) {
    const debut = Date.parse(r.debut);
    const fin = Date.parse(r.fin);
    if (fin <= maintenant) continue;
    blocs.push(...trou(libreDepuis, Math.min(debut, finJournee)));
    blocs.push({
      genre: 'rdv',
      ...vue(r),
      hauteur: borner(56, ((fin - debut) / MINUTE) * 0.9, 160),
    });
    libreDepuis = Math.max(libreDepuis, fin);
  }
  return [...blocs, ...trou(libreDepuis, finJournee)];
}
