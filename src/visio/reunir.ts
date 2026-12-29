// Les mêmes notes écrites à deux endroits (Mac et téléphone, ou une coupure). Rien de ce qui a été
// écrit ne se perd, quitte à se lire deux fois. Partagé avec l'écran.
//
// `connues` : les textes que cet écran sait avoir été sur le serveur, le plus récent en tête.
export function reunirNotes(connues: string[], serveur: string, miennes: string): string {
  if (connues.includes(serveur) || miennes.startsWith(serveur)) return miennes;
  const depart = connues[0] ?? '';
  const ligne = depart.slice(depart.lastIndexOf('\n') + 1);
  // Ce que je continue est toujours à la fin : ma suite s'y accroche.
  if (ligne.trim() && miennes.startsWith(depart) && serveur.endsWith(ligne))
    return serveur + miennes.slice(depart.length);
  // Chacun a continué le même texte : les deux suites se suivent.
  if (miennes.startsWith(depart)) return bout(serveur, miennes.slice(depart.length));
  if (serveur.startsWith(depart)) return bout(miennes, serveur.slice(depart.length));
  return bout(serveur, miennes);
}
const bout = (a: string, b: string) => [a.trimEnd(), b.trim()].filter(Boolean).join('\n\n');
