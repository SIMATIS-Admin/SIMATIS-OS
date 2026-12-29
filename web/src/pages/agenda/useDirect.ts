import { useCallback, useEffect, useRef, useState } from 'react';
import { commanderAutis, fetchDirect, type CommandeAutis, type Direct } from '../../visio/volet.js';

const RELECTURE = 2_000;

// L'enregistrement tel que le serveur le connaît, relu toutes les deux secondes.
export function useDirect(slug: string, rdvId: string) {
  const [lu, setLu] = useState<{ direct: Direct | null; le: number }>({ direct: null, le: 0 });
  const [, battre] = useState(0);
  // Une lecture partie avant une commande ne doit pas en effacer l'attente.
  const tour = useRef(0);
  const poser = useCallback((direct: Direct | null) => setLu({ direct, le: Date.now() }), []);

  useEffect(() => {
    let vivant = true;
    let minuteur = 0;
    const lire = async () => {
      const n = tour.current;
      try {
        const direct = await fetchDirect(slug, rdvId);
        if (vivant && n === tour.current) poser(direct);
      } catch {
        // Une coupure : le dernier état connu reste affiché.
      }
      if (!vivant) return;
      battre((x) => x + 1);
      minuteur = window.setTimeout(() => void lire(), RELECTURE);
    };
    void lire();
    return () => {
      vivant = false;
      window.clearTimeout(minuteur);
    };
  }, [slug, rdvId, poser]);

  const commander = useCallback(
    async (commande: CommandeAutis) => {
      tour.current++;
      const direct = await commanderAutis(slug, rdvId, commande);
      tour.current++;
      poser(direct);
    },
    [slug, rdvId, poser],
  );
  const { direct, le } = lu;
  const tourne = direct?.statut === 'en_cours';
  return {
    direct,
    tourne,
    // Entre deux lectures, le temps continue.
    secondes: direct
      ? direct.secondes + (tourne && !direct.enPause ? Math.floor((Date.now() - le) / 1000) : 0)
      : 0,
    commander,
  };
}
export type EnDirect = ReturnType<typeof useDirect>;
