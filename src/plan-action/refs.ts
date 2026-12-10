// Prochaine référence libre sous `base` : « 2 » donne « 2.1 », « 2.3 » (une action) donne « 2.3.1 ».
// On part du plus grand suffixe existant, pas du nombre de lignes : supprimer 2.2 ne doit pas
// faire réattribuer 2.3 à une autre action.
export function refSuivante(base: string, existantes: string[]): string {
  const prefixe = `${base}.`;
  let max = 0;
  for (const ref of existantes) {
    if (!ref.startsWith(prefixe)) continue;
    const suffixe = ref.slice(prefixe.length);
    if (/^\d+$/.test(suffixe)) max = Math.max(max, Number(suffixe));
  }
  return `${prefixe}${max + 1}`;
}
