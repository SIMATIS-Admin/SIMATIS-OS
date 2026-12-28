const EN_LIGNE = ['b', 'i', 'u', 'em', 'strong', 'span', 'a', 'font'];
const FINISSENT_LA_LIGNE = ['p', 'div', 'li', 'tr'];

// Un seul parcours, jamais d'expression qui repart de chaque « < » : un mail fabriqué exprès
// bloquerait tout l'OS pendant des minutes.
function sansBalises(html: string, remplacer: (nom: string, fermante: boolean) => string): string {
  const morceaux: string[] = [];
  let ici = 0;
  while (ici < html.length) {
    const ouvre = html.indexOf('<', ici);
    const ferme = ouvre < 0 ? -1 : html.indexOf('>', ouvre);
    if (ferme < 0) {
      morceaux.push(html.slice(ici));
      break;
    }
    morceaux.push(html.slice(ici, ouvre));
    const nom = /^<\/?([a-z0-9]+)/i.exec(html.slice(ouvre, ouvre + 12))?.[1]?.toLowerCase() ?? '';
    const fermante = html[ouvre + 1] === '/';
    morceaux.push(remplacer(nom, fermante));
    ici = ferme + 1;
    if ((nom === 'style' || nom === 'script') && !fermante) {
      const fin = new RegExp(`</${nom}`, 'gi');
      fin.lastIndex = ici;
      const suite = fin.exec(html) ? html.indexOf('>', fin.lastIndex) : -1;
      ici = suite < 0 ? html.length : suite + 1;
    }
  }
  return morceaux.join('');
}

// Les mots d'un mail, sur une ligne : pour chercher et résumer.
export const enTexte = (html: string): string =>
  sansBalises(html, (nom) => (EN_LIGNE.includes(nom) ? '' : ' ')).replace(/&nbsp;/g, ' ');

// Le texte d'un mail, ligne à ligne : pour le lire.
export const htmlEnTexte = (html: string): string =>
  sansBalises(html, (nom, fermante) =>
    nom === 'br' || (fermante && FINISSENT_LA_LIGNE.includes(nom)) ? '\n' : '',
  )
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&quot;/g, '"');
