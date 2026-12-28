import type { Emplacement, UsageDossier } from '../types.js';

// Un dossier précis, ou celui qui sert à cela, quel que soit son nom.
export type Destination = string;
type Exemplaire = { id: string; dossier: string };

const FIXES: Emplacement[] = ['boite', 'envoyes', 'brouillons'];
// De quel dossier prendre l'exemplaire qui manque ailleurs, du moins au plus dérangeant.
const PRENDRE: UsageDossier[] = ['boite', 'libelle', 'corbeille', 'spam', 'archives', 'aucun'];

// Infomaniak range par dossiers, l'OS par libellés. Traduit ce que l'OS veut en déplacements, le moins
// possible : une conversation archivée va dans le dossier d'un seul de ses libellés, pour se retrouver
// depuis le téléphone. Jamais de copie ni d'effacement.
export function placer(
  voulu: { emplacements: Emplacement[]; dossiers: string[] },
  exemplaires: Exemplaire[],
  usageDe: (dossier: string) => UsageDossier,
): { id: string; vers: Destination }[] {
  for (const lieu of ['corbeille', 'spam'] as const)
    if (voulu.emplacements.includes(lieu))
      return exemplaires
        .filter((e) => usageDe(e.dossier) !== lieu)
        .map(({ id }) => ({ id, vers: lieu }));

  const usage = (e: Exemplaire) => usageDe(e.dossier);
  const porte = (e: Exemplaire) => usage(e) === 'libelle' && voulu.dossiers.includes(e.dossier);
  // Ceux qui doivent partir de là où ils sont.
  const deTrop = (e: Exemplaire) =>
    (usage(e) === 'boite' && !voulu.emplacements.includes('boite')) ||
    (usage(e) === 'libelle' && !porte(e));
  const libres = exemplaires
    .filter((e) => usage(e) !== 'envoyes' && usage(e) !== 'brouillons')
    .sort(
      (a, b) =>
        Number(deTrop(b)) - Number(deTrop(a)) ||
        Number(porte(a)) - Number(porte(b)) ||
        PRENDRE.indexOf(usage(a)) - PRENDRE.indexOf(usage(b)),
    );
  const vers = new Map<string, Destination>();
  const prendre = (destination: Destination, parmi: (e: Exemplaire) => boolean) => {
    const e = libres.find((x) => !vers.has(x.id) && parmi(x));
    if (e) vers.set(e.id, destination);
  };

  const fixes = FIXES.filter((f) => voulu.emplacements.includes(f));
  for (const f of fixes)
    if (!exemplaires.some((e) => usage(e) === f)) prendre(f, (e) => usage(e) !== f);
  const range = exemplaires.some(porte);
  if (fixes.length === 0 && !range) {
    const [premier] = voulu.dossiers;
    if (premier) prendre(premier, () => true);
    else if (!exemplaires.some((e) => ['archives', 'aucun'].includes(usage(e))))
      prendre('archives', () => true);
  }
  const occupes = new Set([...exemplaires.map((e) => e.dossier), ...vers.values()]);
  for (const e of libres) {
    if (vers.has(e.id) || !deTrop(e)) continue;
    const dossier = voulu.dossiers.find((d) => !occupes.has(d)) ?? 'archives';
    vers.set(e.id, dossier);
    occupes.add(dossier);
  }
  return exemplaires.flatMap(({ id }) => {
    const destination = vers.get(id);
    return destination ? [{ id, vers: destination }] : [];
  });
}
