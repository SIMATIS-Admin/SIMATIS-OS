import { useEffect, useRef } from 'react';

// Le champ où commence la saisie. Une fenêtre qui s'ouvre prend d'abord le clavier, pour savoir à qui
// le rendre : `autoFocus` passerait avant elle et serait perdu.
export function useEntree<T extends HTMLElement>(actif = true) {
  const champ = useRef<T>(null);
  useEffect(() => {
    if (!actif) return;
    const attente = window.setTimeout(() => champ.current?.focus());
    return () => window.clearTimeout(attente);
    // À l'ouverture seulement.
  }, []);
  return champ;
}
