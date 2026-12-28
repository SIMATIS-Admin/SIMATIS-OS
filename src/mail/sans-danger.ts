// Ne garde d'un HTML que ce qui met un mail en forme. Tout ce qui sort est réécrit ici : du texte sans
// « < », ou une balise de la liste avec ses attributs entre guillemets. Rien de ce qui s'exécute ne
// peut donc passer, quelle que soit la façon dont il est caché.
//
// Un seul parcours, jamais d'expression qui repart de chaque « < » : un mail fabriqué exprès
// bloquerait tout l'OS pendant des minutes.

const liste = (mots: string) => new Set(mots.split(' '));

const GARDEES = liste(
  'a abbr address article aside b bdi bdo big blockquote br caption center cite code col colgroup dd del dfn div dl dt em figcaption figure font footer h1 h2 h3 h4 h5 h6 header hr i img ins kbd li main mark nav ol p pre q s samp section small span strike strong sub sup table tbody td tfoot th thead tr tt u ul var wbr',
);
const SEULES = liste('br col hr img wbr');
// Leur contenu n'est pas du texte à lire. Pour les premières, le navigateur ignore tout jusqu'à la
// balise de fin, même absente.
const BRUTES = liste('iframe noembed noframes script style textarea title xmp');
const MUETTES = liste('applet audio math object select svg template video');

const ATTRIBUTS = liste(
  'align alt bgcolor border cellpadding cellspacing class clear color colspan dir face height hspace lang nowrap rowspan size span start target title type valign value vspace width',
);
const LIEN = /^(https?:\/\/|mailto:|tel:)/i;
const IMAGE = /^(https?:\/\/|cid:)/i;

const TABLEAU = liste('caption table tbody td tfoot th thead tr');
const BLOCS = liste(
  'address article aside blockquote center dl div figure footer h1 h2 h3 h4 h5 h6 header hr main nav ol p pre section table ul',
);
const CELLULES = ['td', 'th'];
const LIGNES = [...CELLULES, 'tr'];
const GROUPES = [...LIGNES, 'thead', 'tbody', 'tfoot'];
// Les balises de fin que HTML laisse omettre : ouvrir l'une referme les autres.
const REFERME = new Map<string, string[]>([
  ['li', ['li']],
  ['dt', ['dt', 'dd']],
  ['dd', ['dt', 'dd']],
  ...CELLULES.map((n): [string, string[]] => [n, CELLULES]),
  ['tr', LIGNES],
  ...['thead', 'tbody', 'tfoot'].map((n): [string, string[]] => [n, GROUPES]),
]);
// La limite des navigateurs : au-delà, une balise de plus ne met plus rien en forme.
const PROFONDEUR = 500;

const valeur = (texte: string) =>
  texte.replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const ENTITES: Record<string, string> = { quot: '"', apos: "'", amp: '&', lt: '<', gt: '>' };
const lire = (texte: string) =>
  texte.replace(
    /&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|(quot|apos|amp|lt|gt));?/gi,
    (_tout, hexa?: string, nombre?: string, nom?: string) => {
      if (nom) return ENTITES[nom.toLowerCase()]!;
      const code = hexa ? parseInt(hexa, 16) : Number(nombre);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    },
  );

// Les fonctions admises dans un style : aucune ne va chercher quoi que ce soit.
const FONCTION = /(^|[^a-z-])(rgba?|hsla?|calc)$/i;
function styleSur(brut: string): string {
  const gardes = lire(brut)
    .split(';')
    .map((d) => d.trim())
    .filter(
      (d) =>
        d !== '' &&
        // Un échappement ou un commentaire ne sert qu'à cacher la suite.
        !d.includes('\\') &&
        !d.includes('/*') &&
        !/^position\s*:/i.test(d) &&
        d
          .split('(')
          .slice(0, -1)
          .every((avant) => FONCTION.test(avant)),
    );
  return valeur(gardes.join(';').replace(/&/g, '&amp;'));
}

type Balise = { attributs: Map<string, string>; fin: number };

// Lit les attributs à partir de `ici` ; null si la balise ne se termine jamais.
function lireBalise(html: string, ici: number): Balise | null {
  const attributs = new Map<string, string>();
  const avancer = (motif: RegExp) => {
    motif.lastIndex = ici;
    const lu = motif.exec(html)?.[0] ?? '';
    ici += lu.length;
    return lu;
  };
  for (;;) {
    avancer(/[\s/]+/y);
    if (ici >= html.length) return null;
    if (html[ici] === '>') return { attributs, fin: ici + 1 };
    const nom = avancer(/=?[^\s/>=]*/y).toLowerCase();
    let contenu = '';
    if (avancer(/\s*=\s*/y)) {
      const guillemet = html[ici];
      if (guillemet === '"' || guillemet === "'") {
        const ferme = html.indexOf(guillemet, ici + 1);
        if (ferme < 0) return null;
        contenu = html.slice(ici + 1, ferme);
        ici = ferme + 1;
      } else contenu = avancer(/[^\s>]+/y);
    }
    if (!attributs.has(nom)) attributs.set(nom, contenu);
  }
}

function ecrire(nom: string, attributs: Map<string, string>): string {
  const gardes = [...attributs].flatMap(([cle, brut]): string[] => {
    if (cle === 'style') {
      const style = styleSur(brut);
      return style ? [`style="${style}"`] : [];
    }
    const garde =
      ATTRIBUTS.has(cle) ||
      (cle === 'href' && nom === 'a' && LIEN.test(brut.trim())) ||
      (cle === 'src' && nom === 'img' && IMAGE.test(brut.trim()));
    return garde ? [`${cle}="${valeur(brut)}"`] : [];
  });
  return `<${[nom, ...gardes].join(' ')}>`;
}

export function sansDanger(html: string): string {
  const sortie: string[] = [];
  const ouvertes: string[] = [];
  const fermer = () => sortie.push(`</${ouvertes.pop()}>`);
  // Pas de balise de fin plus loin : inutile de la rechercher à chaque ouverture.
  const sansFin = new Set<string>();
  // Où reprendre après le contenu de `nom`, ou -1.
  const apres = (nom: string, ici: number) => {
    if (sansFin.has(nom)) return -1;
    const motif = new RegExp(`</${nom}(?=[\\s/>])`, 'gi');
    motif.lastIndex = ici;
    const fin = motif.exec(html) ? html.indexOf('>', motif.lastIndex) : -1;
    if (fin < 0) sansFin.add(nom);
    return fin < 0 ? -1 : fin + 1;
  };

  let ici = 0;
  while (ici < html.length) {
    const ouvre = html.indexOf('<', ici);
    const texte = html.slice(ici, ouvre < 0 ? html.length : ouvre);
    if (texte) sortie.push(texte.replace(/>/g, '&gt;'));
    if (ouvre < 0) break;

    const suite = html[ouvre + 1] ?? '';
    if (html.startsWith('<!--', ouvre)) {
      const court = /-?>/y;
      court.lastIndex = ouvre + 4;
      const fin = court.test(html) ? court : /--!?>/g;
      if (fin !== court) {
        fin.lastIndex = ouvre + 4;
        if (!fin.test(html)) break;
      }
      ici = fin.lastIndex;
      continue;
    }
    const nom = /^<\/?([a-z][^\s/>]*)/i.exec(html.slice(ouvre, ouvre + 40))?.[1]?.toLowerCase();
    if (!nom && !'!?/'.includes(suite || ' ')) {
      sortie.push('&lt;');
      ici = ouvre + 1;
      continue;
    }
    if (!nom || suite === '/') {
      const fin = html.indexOf('>', ouvre);
      if (fin < 0) break;
      ici = fin + 1;
      if (!nom) continue;
      if (nom === 'br') sortie.push('<br>');
      // Une cellule borne ce qu'une balise de fin peut refermer, comme dans un navigateur.
      let rang = ouvertes.length - 1;
      while (
        rang >= 0 &&
        ouvertes[rang] !== nom &&
        !(TABLEAU.has(nom) ? ouvertes[rang] === 'table' : CELLULES.includes(ouvertes[rang]!))
      )
        rang -= 1;
      if (ouvertes[rang] === nom) while (ouvertes.length > rang) fermer();
      continue;
    }

    const balise = lireBalise(html, ouvre + 1 + nom.length);
    if (!balise) break;
    ici = balise.fin;
    if (BRUTES.has(nom) || MUETTES.has(nom)) {
      const reprise = apres(nom, ici);
      if (reprise >= 0) ici = reprise;
      else if (BRUTES.has(nom)) break;
      continue;
    }
    if (!GARDEES.has(nom)) continue;
    const omises = REFERME.get(nom) ?? (BLOCS.has(nom) ? ['p'] : []);
    while (omises.includes(ouvertes.at(-1) ?? '')) fermer();
    const ecrite = ecrire(nom, balise.attributs);
    if (nom === 'img' && !ecrite.includes(' src="')) continue;
    if (SEULES.has(nom)) sortie.push(ecrite);
    else if (ouvertes.length < PROFONDEUR) {
      sortie.push(ecrite);
      ouvertes.push(nom);
    }
  }
  while (ouvertes.length > 0) fermer();
  return sortie.join('');
}
