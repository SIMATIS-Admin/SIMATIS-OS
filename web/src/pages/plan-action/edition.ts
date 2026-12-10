import type { GenreElement } from '../../api.js';

// Ce que les tableaux savent faire sur le plan : PlanVue l'implémente (appel de l'API, relecture,
// message d'erreur). `sauver` échoue quand le serveur refuse, pour que le champ reprenne sa valeur ;
// `ajouter` et `supprimer` affichent l'erreur sans la relancer.
export type Edition = {
  sauver: (genre: GenreElement, id: string, patch: Record<string, unknown>) => Promise<void>;
  ajouter: (genre: GenreElement, valeurs: Record<string, unknown>) => Promise<void>;
  supprimer: (genre: GenreElement, id: string) => Promise<void>;
};
