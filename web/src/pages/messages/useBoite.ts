import { useCallback, useEffect, useRef, useState } from 'react';
import {
  actualiserBoite,
  basculerBoite,
  copierBoite,
  effacerBoite,
  fetchColonneMails,
  fetchEtatBoite,
  type ColonneMails,
  type EtatBoite,
} from '../../messages.js';
import { estCopiee, retenirCopie } from './copie.js';

const MINUTE = 60_000;
// Juste après la demande de copie, les premiers mails arrivent en quelques secondes ; un changement de
// messagerie prend quelques minutes.
const VITE = 5_000;

export type Boite = {
  etat: EtatBoite | null;
  colonne: ColonneMails | null;
  echec: boolean;
  // Augmente à chaque actualisation : la liste et la conversation ouverte se relisent alors.
  tour: number;
  actualiser: () => Promise<void>;
  // Montre un réglage de la colonne sans attendre qu'il soit enregistré.
  changer: (effet: (c: ColonneMails) => ColonneMails) => void;
  copier: () => Promise<void>;
  // Passe la copie de Gmail à Infomaniak.
  basculer: (quandMeme: boolean) => Promise<void>;
  // Relève la boîte chez son fournisseur, puis relit la copie.
  relever: () => Promise<void>;
  effacer: () => Promise<void>;
};

// État de la copie et compteurs, relus chaque minute tant que la page est visible.
export function useBoite(slug: string, actif: boolean): Boite {
  const [etat, setEtat] = useState<EtatBoite | null>(null);
  const [colonne, setColonne] = useState<ColonneMails | null>(null);
  const [echec, setEchec] = useState(false);
  const [tour, setTour] = useState(0);
  const monte = useRef(true);

  const actualiser = useCallback(async () => {
    try {
      const e = await fetchEtatBoite(slug);
      retenirCopie(slug, estCopiee(e));
      const c = estCopiee(e) ? await fetchColonneMails(slug) : null;
      if (!monte.current) return;
      setEtat(e);
      setColonne(c);
      setEchec(false);
      setTour((n) => n + 1);
    } catch {
      // Ce qui est déjà affiché reste ; l'écran ne le signale que s'il n'a encore rien.
      if (monte.current) setEchec(true);
    }
  }, [slug]);
  const changer = useCallback(
    (effet: (c: ColonneMails) => ColonneMails) => setColonne((c) => c && effet(c)),
    [],
  );
  const copier = useCallback(async () => {
    const e = await copierBoite(slug);
    retenirCopie(slug, estCopiee(e));
    if (monte.current) setEtat(e);
  }, [slug]);
  const basculer = useCallback(
    async (quandMeme: boolean) => {
      const e = await basculerBoite(slug, quandMeme);
      if (monte.current) setEtat(e);
    },
    [slug],
  );
  const relever = useCallback(async () => {
    await actualiserBoite(slug);
    await actualiser();
  }, [slug, actualiser]);
  const effacer = useCallback(async () => {
    await effacerBoite(slug);
    await actualiser();
  }, [slug, actualiser]);

  useEffect(() => {
    monte.current = true;
    if (actif) void actualiser();
    return () => {
      monte.current = false;
    };
  }, [actif, actualiser]);

  const rapide =
    estCopiee(etat) && (etat.copies === 0 || etat.bascule?.etat === 'en_cours') && !etat.erreur;
  useEffect(() => {
    if (!actif) return;
    const siVisible = () => {
      if (document.visibilityState === 'visible') void actualiser();
    };
    const minuteur = window.setInterval(siVisible, rapide ? VITE : MINUTE);
    document.addEventListener('visibilitychange', siVisible);
    return () => {
      window.clearInterval(minuteur);
      document.removeEventListener('visibilitychange', siVisible);
    };
  }, [actif, actualiser, rapide]);

  return { etat, colonne, echec, tour, actualiser, changer, copier, basculer, relever, effacer };
}
