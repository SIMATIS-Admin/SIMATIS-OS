// Où commence le mail auquel on répond, dans un texte simple. Sans dépendance : l'écran s'en sert aussi.
export const CITATION =
  /^(?:>|Le [^\n]{5,250}(?:\n[^\n]{0,250}?)?\s?a\s+écrit\s*:\s*$|(?:\p{Lu}[\p{L}'’-]+ ){1,4}a écrit\s?:\s*$|On .{5,200} wrote:\s*$|-{2,} ?(?:Original|Message)|_{20,}$|Début du message (?:réexpédié|transféré)\s?:|\*?(?:De|From)\s?:\*? .+\r?\n(?:.*\r?\n){0,2}?\*?(?:Envoyé|Sent|Date)\s?:)/mu;

// Ce que l'auteur du mail a écrit lui-même.
export const ecritDe = (texte: string): string =>
  texte.slice(0, CITATION.exec(texte)?.index).trimEnd();
