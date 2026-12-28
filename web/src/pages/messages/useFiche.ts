import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchFiche, type FicheDetail } from '../../api.js';

export type FicheContact = {
  // null tant qu'elle n'est pas lue.
  fiche: FicheDetail | null;
  // Nom de l'étape de chaque affaire ouverte.
  etapes: Record<string, string>;
  echec: boolean;
  recharger: () => void;
};

export function useFiche(slug: string, contactId: string | null, tour: number): FicheContact {
  const [lue, setLue] = useState<{ id: string; fiche: FicheDetail } | null>(null);
  const [etapes, setEtapes] = useState<Record<string, string>>({});
  const [echec, setEchec] = useState(false);
  const jeton = useRef(0);
  const recharger = useCallback(() => {
    const mien = ++jeton.current;
    const actuel = () => mien === jeton.current;
    if (!contactId) return;
    fetchFiche(slug, 'contact', contactId).then(
      (fiche) => {
        if (!actuel()) return;
        setLue({ id: contactId, fiche });
        setEchec(false);
        // La fiche du contact ne connaît que le code de l'étape : son nom est dans celle de l'affaire.
        for (const { id } of affairesOuvertes(fiche))
          fetchFiche(slug, 'affaire', id).then(
            (a) => {
              const etape = a.etapes?.find((e) => e.id === a.fiche.etape)?.label;
              if (actuel() && etape) setEtapes((n) => ({ ...n, [id]: etape }));
            },
            () => undefined,
          );
      },
      () => actuel() && setEchec(true),
    );
  }, [slug, contactId]);
  useEffect(recharger, [recharger, tour]);
  return { fiche: lue && lue.id === contactId ? lue.fiche : null, etapes, echec, recharger };
}

const AFFAIRES = 3;
export const affairesOuvertes = (fiche: FicheDetail) =>
  (fiche.liens.affaires ?? []).filter((a) => !a.clos).slice(0, AFFAIRES);

const CLE = 'simatis.mails.fiche';
const large = () => window.matchMedia?.('(min-width: 1321px)').matches ?? true;

// À côté du mail sur un grand écran, où son repli est retenu ; par-dessus, et seulement à la
// demande, sur les autres.
export function useVolet(): [boolean, (ouvert: boolean) => void] {
  const [ouvert, setOuvert] = useState(() => {
    if (!large()) return false;
    try {
      return localStorage.getItem(CLE) === null;
    } catch {
      return true;
    }
  });
  return [
    ouvert,
    (suivant) => {
      setOuvert(suivant);
      if (!large()) return;
      try {
        if (suivant) localStorage.removeItem(CLE);
        else localStorage.setItem(CLE, 'repliee');
      } catch {
        // Fenêtre privée : le choix vaut pour ce mail.
      }
    },
  ];
}
