// Où poser chaque rendez-vous dans la colonne d'un jour.
export type Bloc = {
  id: string;
  // Minutes depuis minuit.
  de: number;
  a: number;
  // « ruban » : l'agenda d'un autre. « creneau » : du temps réservé, posé dessous.
  genre: 'pave' | 'creneau' | 'ruban';
};
export type Place = {
  de: number;
  a: number;
  colonne: number;
  colonnes: number;
  // Rubans à laisser voir sur sa droite.
  rubans: number;
};

// En dessous, un pavé ne se lit ni ne se touche.
const HAUTEUR_MIN = 24;
const JOURNEE = 24 * 60;

function couloirs(blocs: Bloc[]): Map<string, Place> {
  const places = new Map<string, Place>();
  let groupe: Place[] = [];
  let fins: number[] = [];
  const clore = () => {
    for (const p of groupe) p.colonnes = fins.length;
    groupe = [];
    fins = [];
  };
  for (const b of [...blocs].sort((x, y) => x.de - y.de || y.a - x.a)) {
    const de = Math.min(b.de, JOURNEE - HAUTEUR_MIN);
    const a = Math.max(b.a, de + HAUTEUR_MIN);
    if (fins.every((fin) => fin <= de)) clore();
    let colonne = fins.findIndex((fin) => fin <= de);
    if (colonne === -1) colonne = fins.length;
    fins[colonne] = a;
    const place = { de, a, colonne, colonnes: 1, rubans: 0 };
    places.set(b.id, place);
    groupe.push(place);
  }
  clore();
  return places;
}

const seCroisent = (x: Place, y: Place) => x.de < y.a && y.de < x.a;

export function disposer(blocs: Bloc[]): Map<string, Place> {
  const [paves, creneaux, rubans] = (['pave', 'creneau', 'ruban'] as const).map((genre) =>
    couloirs(blocs.filter((b) => b.genre === genre)),
  ) as [Map<string, Place>, Map<string, Place>, Map<string, Place>];
  const poses = [...paves.values()];
  // Un ruban ne prend de la place qu'à ses heures.
  for (const p of poses)
    for (const r of rubans.values())
      if (seCroisent(p, r)) p.rubans = Math.max(p.rubans, r.colonne + 1);
  // Côte à côte, les pavés d'un même groupe laissent la même marge.
  for (let change = true; change;) {
    change = false;
    for (const p of poses)
      for (const q of poses)
        if (seCroisent(p, q) && p.rubans < q.rubans) {
          p.rubans = q.rubans;
          change = true;
        }
  }
  return new Map([...paves, ...creneaux, ...rubans]);
}
