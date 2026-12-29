import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError } from '../../api.js';

export const raison = (e: unknown) =>
  e instanceof ApiError ? e.message : 'L’OS ne répond pas. Réessayez dans un instant.';

// Relu chaque minute tant que la page est visible. Ce qui a déjà été lu s'affiche tout de suite quand
// on y revient, le temps de le relire.
export function useRelu<T>(cle: string, lire: () => Promise<T>, actif = true) {
  const [lus, setLus] = useState<ReadonlyMap<string, T>>(new Map());
  // La dernière lecture réussie, quelle que soit la période.
  const [frais, setFrais] = useState<T | null>(null);
  const [echec, setEchec] = useState<string | null>(null);
  // Un geste peut finir après un changement de période : la clé et sa lecture se prennent ensemble.
  const voulu = useRef({ cle, lire });
  voulu.current = { cle, lire };
  const tour = useRef(0);
  const enCours = useRef(Promise.resolve(false));
  const perimees = useRef(false);

  // `oublier` : un geste a pu changer les autres périodes aussi. Faux si rien n'a pu être lu.
  const relire = useCallback((oublier = false): Promise<boolean> => {
    const n = ++tour.current;
    const { cle, lire } = voulu.current;
    perimees.current ||= oublier;
    const lecture = async () => {
      try {
        const lu = await lire();
        // Une lecture partie depuis en dira plus : c'est elle qui compte.
        if (n !== tour.current) return enCours.current;
        const vider = perimees.current;
        perimees.current = false;
        setLus((avant) => new Map<string, T>(vider ? [] : avant).set(cle, lu));
        setFrais(lu);
        setEchec(null);
        return true;
      } catch (e) {
        if (n !== tour.current) return enCours.current;
        setEchec(raison(e));
        return false;
      }
    };
    enCours.current = lecture();
    return enCours.current;
  }, []);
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
      enCours.current = Promise.resolve(false);
      window.clearInterval(minuteur);
      document.removeEventListener('visibilitychange', siVisible);
    };
  }, [actif, cle, relire]);

  return { lu: lus.get(cle) ?? null, frais, echec, relire };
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
