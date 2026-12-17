import type { DossierAutis } from './types.js';
export const TYPE_NOTE = 'application/x-autis-note';
export const TYPE_DOSSIER = 'application/x-autis-dossier';
export function cheminsDossiers(dossiers: DossierAutis[]) {
  const resultat: (DossierAutis & { chemin: string; profondeur: number })[] = [];
  const parcourir = (parentId: string | null, prefixe = '', profondeur = 0) => {
    for (const d of dossiers
      .filter((d) => d.parentId === parentId)
      .sort((a, b) => a.nom.localeCompare(b.nom, 'fr', { numeric: true }))) {
      const chemin = prefixe ? `${prefixe} / ${d.nom}` : d.nom;
      resultat.push({ ...d, chemin, profondeur });
      parcourir(d.id, chemin, profondeur + 1);
    }
  };
  parcourir(null);
  return resultat;
}
export function dansSousArbre(dossiers: DossierAutis[], id: string, parent: string): boolean {
  let courant: string | null = parent;
  const vus = new Set<string>();
  while (courant && !vus.has(courant)) {
    if (courant === id) return true;
    vus.add(courant);
    courant = dossiers.find((d) => d.id === courant)?.parentId ?? null;
  }
  return false;
}
