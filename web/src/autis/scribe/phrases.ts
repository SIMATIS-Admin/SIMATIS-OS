const FIN = /[.!?…]+(?:\s?[»”"')\]])*(?=\s)|\n/gu;
const ABREVIATION = /(?:^|[\s(«])(?:\p{Lu}|Mme|Mlle|Dr|Me|St|Ste|etc|cf|ex|env|art|p)\.$/u;
// « Oui. » seul se dirait sans élan : il part avec la phrase suivante.
const PHRASE_MIN = 15;
const PHRASE_MAX = 250;

/** Sépare les phrases complètes, prêtes à être dites, du début de la suivante. */
export function decouper(tampon: string, fin = false): { phrases: string[]; reste: string } {
  const phrases: string[] = [];
  let depart = 0;
  for (const m of tampon.matchAll(FIN)) {
    const arret = m.index + m[0].length;
    const phrase = tampon.slice(depart, arret).trim();
    if (phrase.length < PHRASE_MIN || ABREVIATION.test(phrase)) continue;
    phrases.push(phrase);
    depart = arret;
  }
  let reste = tampon.slice(depart);
  while (reste.length > PHRASE_MAX) {
    const debut = reste.slice(0, PHRASE_MAX);
    const coupe = Math.max(debut.lastIndexOf(', '), debut.lastIndexOf('; '));
    const arret = coupe > PHRASE_MIN ? coupe + 1 : debut.lastIndexOf(' ');
    if (arret <= 0) break;
    phrases.push(reste.slice(0, arret).trim());
    reste = reste.slice(arret);
  }
  if (fin && reste.trim()) {
    phrases.push(reste.trim());
    reste = '';
  }
  return { phrases, reste: phrases.length ? reste.trimStart() : reste };
}

/** Texte à dire, sans la mise en forme que la voix lirait ; vide s’il n’y a rien à dire. */
export function pourLaVoix(texte: string) {
  const dit = texte
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^\s*[-•]\s+/gm, '')
    .replace(/[*_`#~]/g, '')
    // L’écran garde l’orthographe de Marc ; la voix, elle, bute sur ce nom sans son h.
    .replace(/\bImotep\b/g, 'Imhotep')
    .replace(/\s+/g, ' ')
    .trim();
  return /[\p{L}\p{N}]/u.test(dit) ? dit : '';
}
