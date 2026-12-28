import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchInbox, type SujetVue } from '../../../api.js';
import type { Fait } from '../Annonce.js';

const MINUTE = 60_000;

type Couche = (l: SujetVue[]) => SujetVue[];
export type Geste = {
  // Ce que la liste montre sans attendre le serveur.
  montrer?: Couche;
  // Sans rien rendre, le geste se passe d'annonce.
  faire: () => Promise<Fait | void>;
};
export type Entrees = {
  // Tout ce qui est ouvert, en attente comprise ; null tant que rien n'est lu.
  entrees: SujetVue[] | null;
  echec: boolean;
  // Augmente à chaque lecture : les vues de ce qui est fait se relisent alors.
  tour: number;
  annonce: Fait | null;
  relire: () => Promise<void>;
  // Rend false quand le serveur a refusé ou n'a pas répondu.
  agir: (geste: Geste) => Promise<boolean>;
  annuler: () => void;
  oublier: () => void;
};

const dire = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function useEntrees(slug: string, onChange?: () => void): Entrees {
  const [base, setBase] = useState<SujetVue[] | null>(null);
  const [couches, setCouches] = useState<Couche[]>([]);
  const [echec, setEchec] = useState(false);
  const [tour, setTour] = useState(0);
  const [annonce, setAnnonce] = useState<Fait | null>(null);
  const jeton = useRef(0);
  const prevenir = useRef(onChange);
  prevenir.current = onChange;

  const relire = useCallback(async () => {
    const mien = ++jeton.current;
    try {
      const lues = await fetchInbox(slug, 'ouvertes');
      if (mien !== jeton.current) return;
      setBase(lues);
      setTour((n) => n + 1);
      setEchec(false);
    } catch {
      if (mien === jeton.current) setEchec(true);
    }
  }, [slug]);

  const agir = useCallback(
    async ({ montrer = (l) => l, faire }: Geste) => {
      // Une lecture partie avant ce geste ramènerait la ligne : elle ne compte plus.
      jeton.current += 1;
      setCouches((c) => [...c, montrer]);
      let reussi = false;
      try {
        const fait = await faire();
        setBase((l) => l && montrer(l));
        if (fait) setAnnonce(fait);
        reussi = !fait?.refus;
      } catch (e) {
        setAnnonce({ texte: '', refus: dire(e) });
      }
      setCouches((c) => c.filter((x) => x !== montrer));
      await relire();
      prevenir.current?.();
      return reussi;
    },
    [relire],
  );
  const oublier = useCallback(() => setAnnonce(null), []);
  const annuler = () => {
    const defaire = annonce?.annuler;
    if (!defaire) return;
    setAnnonce(null);
    void agir({ faire: async () => (await defaire()) ?? { texte: 'C’est annulé.' } });
  };

  useEffect(() => {
    void relire();
    const siVisible = () => {
      if (document.visibilityState === 'visible') void relire();
    };
    const minuteur = window.setInterval(siVisible, MINUTE);
    document.addEventListener('visibilitychange', siVisible);
    return () => {
      jeton.current += 1;
      window.clearInterval(minuteur);
      document.removeEventListener('visibilitychange', siVisible);
    };
  }, [relire]);

  return {
    entrees: base && couches.reduce((l, couche) => couche(l), base),
    echec,
    tour,
    annonce,
    relire,
    agir,
    annuler,
    oublier,
  };
}
