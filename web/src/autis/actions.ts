// La synthèse arrive en Markdown : ses prochaines actions sont relues ligne par ligne, ce qui vaut
// aussi pour les synthèses écrites avant cette fonction.
const TITRE = /^\s*(?:#{1,6}\s+)?\**\s*prochaines actions\s*:?\s*\**\s*:?\s*$/i;
const AUTRE_TITRE = /^\s*#{1,6}\s+/;
const PUCE = /^(\s*)(?:[-*+•]|\d+[.)])\s+(.*)$/;
// \b ne reconnaît pas une lettre accentuée : la fin de mot se vérifie avec \p{L}.
const SANS_INFO =
  /\(?(?<!\p{L})(?:responsable|échéance|délai)\s*:\s*non précisée?(?!\p{L})\.?\)?/giu;
const VIDE = /^(?:aucune?|non précisée?|néant|rien)(?!\p{L})/iu;

const nettoyer = (ligne: string) =>
  ligne
    .replace(/\*\*|__|`/g, '')
    .replace(SANS_INFO, '')
    .replace(/\s+/g, ' ')
    .trim();

export function separerActions(synthese: string): { reste: string; actions: string[] } {
  const lignes = synthese.split('\n');
  const debut = lignes.findIndex((l) => TITRE.test(l));
  if (debut < 0) return { reste: synthese, actions: [] };
  const suite = lignes.findIndex((l, i) => i > debut && AUTRE_TITRE.test(l));
  const fin = suite < 0 ? lignes.length : suite;
  const trouvees: { texte: string; precisions: string[] }[] = [];
  for (const ligne of lignes.slice(debut + 1, fin)) {
    if (!ligne.trim()) continue;
    const puce = PUCE.exec(ligne);
    const derniere = trouvees.at(-1);
    if (puce && (!puce[1] || !derniere)) trouvees.push({ texte: puce[2]!, precisions: [] });
    else if (puce) derniere!.precisions.push(puce[2]!);
    else if (derniere) derniere.texte += ` ${ligne.trim()}`;
    // Un texte libre avant la première puce n'est pas une liste d'actions : rien n'est retiré.
    else return { reste: synthese, actions: [] };
  }
  const actions = trouvees
    .map(({ texte, precisions }) => {
      const details = precisions.map(nettoyer).filter(Boolean);
      return nettoyer(texte) + (details.length ? ` (${details.join(', ')})` : '');
    })
    .filter((a) => a && !VIDE.test(a));
  if (!actions.length) return { reste: synthese, actions: [] };
  return {
    reste: [...lignes.slice(0, debut), ...lignes.slice(fin)].join('\n').trim(),
    actions: [...new Set(actions)],
  };
}

// « Appeler la mairie (avant jeudi). » : la parenthèse finale porte le responsable et l'échéance.
const lire = (action: string) =>
  /^(.*\S)\s*\(([^()]*)\)$/.exec(action.replace(/[\s.]+$/, '')) ?? null;
export const titreTache = (action: string) =>
  (lire(action)?.[1] ?? action.replace(/[\s.]+$/, '')).slice(0, 300).trim();
export const precisionAction = (action: string) => lire(action)?.[2]?.trim() ?? '';
