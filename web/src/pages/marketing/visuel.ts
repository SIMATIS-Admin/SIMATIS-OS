// Dessin des images de publication : un calcul pur, rendu en SVG à l'écran et sur un canvas au
// téléchargement, pour que les deux soient identiques.
export type Format = 'phrase' | 'chiffre' | 'carrousel' | 'photo';
export type Visuel = { format: Format; titre: string; sousTitre?: string; pages?: string[] };

export type Op =
  | { genre: 'rect'; x: number; y: number; l: number; h: number; couleur: string; opacite?: number }
  | { genre: 'image'; x: number; y: number; l: number; h: number; href: string }
  | {
      genre: 'texte';
      x: number;
      y: number;
      texte: string;
      taille: number;
      graisse: number;
      couleur: string;
    };

export type Mesurer = (texte: string, taille: number, graisse: number) => number;

export const COTE = 1080;
export const POLICE = 'Archivo, system-ui, sans-serif';
const MARGE = 100;
const LARGEUR = COTE - 2 * MARGE;
const NAVY = '#0c376b';
const MINT = '#9ff7e8';
const TEAL = '#237d70';
const DOUX = '#eff8f5';
const BLANC = '#ffffff';

// Estimation quand aucun canvas n'est disponible.
const estimer: Mesurer = (texte, taille, graisse) =>
  texte.length * taille * (graisse >= 700 ? 0.58 : 0.53);

export const visuelAffiche = (p: { visuel: Visuel | null; texte: string }): Visuel =>
  p.visuel ?? {
    format: 'phrase',
    titre: (p.texte.trim().split('\n')[0] ?? '').slice(0, 200),
  };

function lignes(texte: string, taille: number, graisse: number, mesurer: Mesurer) {
  const resultat: string[] = [];
  let coupe = false;
  let ligne = '';
  const tient = (t: string) => mesurer(t, taille, graisse) <= LARGEUR;
  for (let mot of texte.split(/\s+/).filter(Boolean)) {
    const essai = ligne ? `${ligne} ${mot}` : mot;
    if (tient(essai)) {
      ligne = essai;
      continue;
    }
    if (ligne) resultat.push(ligne);
    // Un mot plus large que l'image est coupé, jamais abandonné.
    while (!tient(mot) && mot.length > 1) {
      let n = mot.length - 1;
      while (n > 1 && !tient(mot.slice(0, n))) n--;
      resultat.push(mot.slice(0, n));
      mot = mot.slice(n);
      coupe = true;
    }
    ligne = mot;
  }
  if (ligne) resultat.push(ligne);
  return { resultat, coupe };
}

type Bloc = {
  texte: string;
  max: number;
  min: number;
  graisse: number;
  couleur: string;
  hauteur: number;
};

// Le plus grand corps qui tient dans la hauteur ; au minimum, tout est dessiné et signalé.
function ajuster(b: Bloc, mesurer: Mesurer) {
  for (let taille = b.max; ; taille -= 4) {
    const { resultat, coupe } = lignes(b.texte, taille, b.graisse, mesurer);
    const hauteur = resultat.length * taille * 1.18;
    const bon = hauteur <= b.hauteur && !coupe;
    if (bon || taille - 4 < b.min) return { lignes: resultat, taille, hauteur, deborde: !bon };
  }
}

export function composer(
  v: Visuel,
  options: { marque: string; photo?: string | undefined },
  mesurer: Mesurer = estimer,
): { pages: Op[][]; deborde: boolean } {
  let deborde = false;
  const fond = (couleur: string): Op => ({
    genre: 'rect',
    x: 0,
    y: 0,
    l: COTE,
    h: COTE,
    couleur,
  });
  const ligne = (texte: string, y: number, taille: number, couleur: string, graisse = 800): Op => ({
    genre: 'texte',
    x: MARGE,
    y,
    texte,
    taille,
    graisse,
    couleur,
  });
  // `haut` : bord supérieur du bloc, calculé à partir de sa hauteur réelle.
  const bloc = (b: Bloc, haut: (hauteur: number) => number): Op[] => {
    if (!b.texte.trim()) return [];
    const a = ajuster(b, mesurer);
    deborde ||= a.deborde;
    const y = haut(a.hauteur);
    return a.lignes.map((t, n) =>
      ligne(t, Math.round(y + a.taille * (0.9 + n * 1.18)), a.taille, b.couleur, b.graisse),
    );
  };
  const marque = (couleur: string, suite = '') =>
    ligne(`${options.marque.toUpperCase()}${suite}`, 150, 40, couleur);
  const centre = (hauteur: number) => (COTE - hauteur) / 2;
  const pied = (texte: string, couleur: string) =>
    bloc({ texte, max: 44, min: 30, graisse: 500, couleur, hauteur: 160 }, (h) => COTE - MARGE - h);

  const titre = (couleur: string, hauteur = 560, max = 104): Bloc => ({
    texte: v.titre,
    max,
    min: 44,
    graisse: 800,
    couleur,
    hauteur,
  });
  const sous = v.sousTitre ?? '';

  switch (v.format) {
    case 'phrase':
      return {
        pages: [[fond(NAVY), marque(BLANC), ...bloc(titre(BLANC), centre), ...pied(sous, MINT)]],
        deborde,
      };
    case 'chiffre': {
      const pages = [
        [
          fond(DOUX),
          marque(NAVY),
          ...bloc({ ...titre(TEAL, 460, 400), min: 80 }, (h) => 640 - h),
          ...bloc(
            { texte: sous, max: 68, min: 36, graisse: 700, couleur: NAVY, hauteur: 280 },
            () => 690,
          ),
        ],
      ];
      return { pages, deborde };
    }
    case 'photo': {
      const image: Op[] = options.photo
        ? [{ genre: 'image', x: 0, y: 0, l: COTE, h: COTE, href: options.photo }]
        : [ligne('Ajoutez votre photo', 420, 52, MINT, 600)];
      const pages = [
        [
          fond('#2f4663'),
          ...image,
          {
            genre: 'rect' as const,
            x: 0,
            y: 600,
            l: COTE,
            h: 480,
            couleur: '#0a1e38',
            opacite: 0.7,
          },
          marque(BLANC),
          ...bloc(titre(BLANC, 300, 84), (h) => COTE - MARGE - h - (sous ? 90 : 0)),
          ...pied(sous, MINT),
        ],
      ];
      return { pages, deborde };
    }
    case 'carrousel': {
      const suite = v.pages ?? [];
      const total = suite.length + 1;
      const page = (n: number, contenu: Op[]): Op[] => [
        fond(BLANC),
        { genre: 'rect', x: 0, y: 0, l: 40, h: COTE, couleur: NAVY },
        marque(NAVY, ` · ${n} / ${total}`),
        ...contenu,
      ];
      const pages = [
        page(1, [
          ...bloc(titre(NAVY), centre),
          ...pied(sous || (suite.length ? 'Faites défiler →' : ''), TEAL),
        ]),
        ...suite.map((texte, n) =>
          page(
            n + 2,
            bloc({ texte, max: 76, min: 36, graisse: 700, couleur: NAVY, hauteur: 660 }, centre),
          ),
        ),
      ];
      return { pages, deborde };
    }
  }
}
