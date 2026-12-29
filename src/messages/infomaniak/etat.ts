import type { Emplacement, EtatLu, UsageDossier } from '../types.js';

// Un mail dans un dossier.
export type Exemplaire = {
  uid: number;
  chemin: string;
  usage: UsageDossier;
  cle: string;
  lu: boolean;
  suivi: boolean;
  version: number;
  disparu: boolean;
};

const EMPLACEMENTS: Emplacement[] = ['boite', 'envoyes', 'brouillons'];

// Ce que disent ensemble tous les exemplaires d'un mail.
export function etatDe(cle: string, tous: Exemplaire[]): EtatLu {
  const la = tous.filter((e) => !e.disparu);
  const partout = (usage: Emplacement) => la.length > 0 && la.every((e) => e.usage === usage);
  const derniere = Math.max(...la.map((e) => e.version));
  // Lu sur le téléphone, un seul exemplaire change : le dernier à avoir bougé a raison.
  const recents = la.filter((e) => e.version === derniere);
  const libelles = (liste: Exemplaire[]) => [
    ...new Set(liste.filter((e) => e.usage === 'libelle').map((e) => e.chemin)),
  ];
  const portes = libelles(la);
  return {
    cle,
    lu: recents.some((e) => e.lu),
    suivi: recents.some((e) => e.suivi),
    emplacements: [
      ...EMPLACEMENTS.filter((x) => la.some((e) => e.usage === x)),
      ...(['spam', 'corbeille'] as const).filter(partout),
    ],
    libelles: portes,
    libellesQuittes: libelles(tous.filter((e) => e.disparu)).filter((l) => !portes.includes(l)),
  };
}
