import { useCallback, useEffect, useRef, useState } from 'react';
import { commanderAutis, fetchDirect, type CommandeAutis, type Direct } from '../../visio/volet.js';

const RELECTURE = 2_000;
const BATTEMENT = 1_000;
// Sans réponse de l'OS depuis plus longtemps, ce qu'on savait d'Autis ne vaut plus.
const SANS_OS = 15_000;

// L'enregistrement tel que le serveur le connaît, relu toutes les deux secondes.
export function useDirect(slug: string, rdvId: string) {
  const [lu, setLu] = useState<{ direct: Direct | null; le: number }>({ direct: null, le: 0 });
  const [, battre] = useState(0);
  // La dernière réponse de l'OS. Page cachée, le navigateur espace les lectures : ce temps-là ne
  // compte pas.
  const repondu = useRef(Date.now());
  // Une lecture partie avant une commande ne doit pas en effacer l'attente.
  const tour = useRef(0);
  const poser = useCallback((direct: Direct | null) => {
    repondu.current = Date.now();
    setLu({ direct, le: Date.now() });
  }, []);

  useEffect(() => {
    let vivant = true;
    let minuteur = 0;
    const lire = async () => {
      window.clearTimeout(minuteur);
      const n = tour.current;
      try {
        const direct = await fetchDirect(slug, rdvId);
        if (vivant && n === tour.current) poser(direct);
      } catch {
        // Une coupure : le dernier état connu reste affiché, puis l'écran le dit.
      }
      if (!vivant) return;
      window.clearTimeout(minuteur);
      minuteur = window.setTimeout(() => void lire(), RELECTURE);
    };
    void lire();
    const coeur = window.setInterval(() => battre((x) => x + 1), BATTEMENT);
    const revenue = () => {
      if (document.visibilityState !== 'visible') return;
      repondu.current = Date.now();
      void lire();
    };
    document.addEventListener('visibilitychange', revenue);
    return () => {
      vivant = false;
      window.clearTimeout(minuteur);
      window.clearInterval(coeur);
      document.removeEventListener('visibilitychange', revenue);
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
  const sansOs = Date.now() - repondu.current > SANS_OS;
  return {
    direct,
    tourne,
    sansOs,
    // On sait qu'il enregistre, là, maintenant.
    suivi: tourne && !sansOs && direct.muetDepuis === null,
    // Entre deux lectures, le temps continue.
    secondes: direct
      ? direct.secondes + (tourne && !direct.enPause ? Math.floor((Date.now() - le) / 1000) : 0)
      : 0,
    commander,
  };
}
export type EnDirect = ReturnType<typeof useDirect>;
