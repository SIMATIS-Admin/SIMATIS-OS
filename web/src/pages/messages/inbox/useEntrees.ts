import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchInbox, type SujetVue } from '../../../api.js';
import type { Fait } from '../Annonce.js';
import { inchangee } from './regles.js';

const MINUTE = 60_000;

type Couche = (l: SujetVue[]) => SujetVue[];
export type Geste = {
  // Celles qu'il range, pour dire laquelle n'a pas changé.
  visees?: SujetVue[];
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
  // Ce que le serveur a déjà gardé en silence : un texte en cours, une entrée ouverte.
  noter: (id: string, x: Partial<SujetVue>) => void;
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
  const enLecture = useRef(false);
  const prevenir = useRef(onChange);
  prevenir.current = onChange;

  const relire = useCallback(async () => {
    const mien = ++jeton.current;
    enLecture.current = true;
    try {
      const lues = await fetchInbox(slug, 'ouvertes');
      if (mien !== jeton.current) return;
      setBase(lues);
      setTour((n) => n + 1);
      setEchec(false);
    } catch {
      if (mien === jeton.current) setEchec(true);
    } finally {
      if (mien === jeton.current) enLecture.current = false;
    }
  }, [slug]);

  const agir = useCallback(
    async ({ visees = [], montrer = (l) => l, faire }: Geste) => {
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
        const [s] = visees;
        setAnnonce({
          texte: '',
          refus: s && visees.length === 1 ? inchangee(s, dire(e)) : dire(e),
        });
      }
      setCouches((c) => c.filter((x) => x !== montrer));
      await relire();
      prevenir.current?.();
      return reussi;
    },
    [relire],
  );
  const noter = useCallback(
    (id: string, x: Partial<SujetVue>) => {
      jeton.current += 1;
      setBase((l) => l && l.map((s) => (s.id === id ? { ...s, ...x } : s)));
      // La lecture en route ne compte plus : elle repart, sinon ce qu'elle ramenait manquerait.
      if (enLecture.current) void relire();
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
    noter,
    annuler,
    oublier,
  };
}
