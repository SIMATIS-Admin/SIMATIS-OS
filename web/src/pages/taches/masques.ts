import { useState } from 'react';
import type { TacheVue } from '../../api.js';

const CLE = 'agenda.instances-masquees';
const lire = (): string[] => {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(CLE) ?? '[]');
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
};

// De qui les tâches se voient. Retenus : ceux qu'on masque, pour qu'un espace ouvert plus tard se
// voie sans rien régler.
export function useMasques() {
  const [masques, setMasques] = useState(lire);
  return {
    masques,
    visible: (t: TacheVue) => !t.instance || !masques.includes(t.instance.slug),
    basculer: (slug: string) =>
      setMasques((avant) => {
        const apres = avant.includes(slug) ? avant.filter((x) => x !== slug) : [...avant, slug];
        try {
          localStorage.setItem(CLE, JSON.stringify(apres));
        } catch {
          // Navigation privée : le choix dure alors le temps de la page.
        }
        return apres;
      }),
  };
}
