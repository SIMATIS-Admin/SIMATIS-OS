import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError } from '../../api.js';

export const raison = (e: unknown) =>
  e instanceof ApiError ? e.message : 'L’OS ne répond pas. Réessayez dans un instant.';

// Relu chaque minute tant que la page est visible. Ce qui a déjà été lu s'affiche tout de suite quand
// on y revient, le temps de le relire.
export function useRelu<T>(cle: string, lire: () => Promise<T>, actif = true) {
  const [lus, setLus] = useState<ReadonlyMap<string, T>>(new Map());
  const [echec, setEchec] = useState<string | null>(null);
  const dernier = useRef(lire);
  dernier.current = lire;
  const tour = useRef(0);

  // `oublier` : un geste a pu changer les autres périodes aussi.
  const relire = useCallback(
    async (oublier = false) => {
      const n = ++tour.current;
      try {
        const lu = await dernier.current();
        if (n !== tour.current) return;
        setLus((avant) => new Map<string, T>(oublier ? [] : avant).set(cle, lu));
        setEchec(null);
      } catch (e) {
        if (n === tour.current) setEchec(raison(e));
      }
    },
    [cle],
  );
  useEffect(() => {
    if (!actif) return;
    void relire();
    const siVisible = () => {
      if (document.visibilityState === 'visible') void relire();
    };
    const minuteur = window.setInterval(siVisible, 60_000);
    document.addEventListener('visibilitychange', siVisible);
    return () => {
      tour.current += 1;
      window.clearInterval(minuteur);
      document.removeEventListener('visibilitychange', siVisible);
    };
  }, [actif, relire]);

  return { lu: lus.get(cle) ?? null, echec, relire };
}

export function useMaintenant(): Date {
  const [maintenant, setMaintenant] = useState(() => new Date());
  useEffect(() => {
    const minuteur = window.setInterval(() => setMaintenant(new Date()), 30_000);
    return () => window.clearInterval(minuteur);
  }, []);
  return maintenant;
}

export function useEcran(requete: string): boolean {
  const [oui, setOui] = useState(() => window.matchMedia?.(requete).matches ?? false);
  useEffect(() => {
    const media = window.matchMedia?.(requete);
    if (!media) return;
    const suivre = () => setOui(media.matches);
    media.addEventListener?.('change', suivre);
    return () => media.removeEventListener?.('change', suivre);
  }, [requete]);
  return oui;
}
