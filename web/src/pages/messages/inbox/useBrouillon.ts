import { useCallback, useEffect, useRef, useState } from 'react';
import type { SujetVue } from '../../../api.js';
import { corrigerSujet } from '../../../inbox.js';

const PAUSE = 800;
const ENCORE = 4_000;

export type EtatBrouillon = 'intact' | 'en_cours' | 'garde' | 'echec';

// Le texte que le pilote écrit sur une entrée, gardé au fil de la frappe et en la quittant. `depart` :
// ce qui était préparé. Une relecture de la liste ne remplace jamais un texte modifié ici.
export function useBrouillon(
  s: SujetVue,
  depart: string,
  noter: (id: string, x: Partial<SujetVue>) => void,
): { texte: string; ecrire: (t: string) => void; etat: EtatBrouillon; modifie: boolean } {
  const [ecrit, setEcrit] = useState<string | null>(s.brouillon);
  const [etat, setEtat] = useState<EtatBrouillon>('intact');
  // Texte à garder, ou undefined quand le serveur l'a.
  const attend = useRef<string | null | undefined>(undefined);
  const minuteur = useRef(0);
  const vivant = useRef(true);
  const entree = useRef(s);
  entree.current = s;

  // Une réponse réécrite par Claude, à la demande du pilote, prend la place de son texte.
  const dernier = useRef(depart);
  if (dernier.current !== depart) {
    dernier.current = depart;
    if (s.brouillon === null && attend.current === undefined && ecrit !== null) setEcrit(null);
  }

  const garder = useCallback(async () => {
    window.clearTimeout(minuteur.current);
    const brouillon = attend.current;
    if (brouillon === undefined) return;
    attend.current = undefined;
    const { id } = entree.current;
    try {
      await corrigerSujet(entree.current, { brouillon });
      noter(id, { brouillon });
      if (vivant.current && attend.current === undefined) setEtat('garde');
    } catch {
      if (!vivant.current) return;
      // Une frappe plus récente l'emporte.
      if (attend.current === undefined) attend.current = brouillon;
      setEtat('echec');
      window.clearTimeout(minuteur.current);
      minuteur.current = window.setTimeout(() => void garder(), ENCORE);
    }
  }, [noter]);

  useEffect(() => {
    vivant.current = true;
    const cachee = () => {
      if (document.visibilityState === 'hidden') void garder();
    };
    document.addEventListener('visibilitychange', cachee);
    return () => {
      vivant.current = false;
      document.removeEventListener('visibilitychange', cachee);
      void garder();
    };
  }, [garder]);

  return {
    texte: ecrit ?? depart,
    modifie: ecrit !== null && ecrit !== depart,
    etat,
    ecrire: (t) => {
      setEcrit(t);
      // Revenu à ce qui était préparé : il n'y a plus de brouillon.
      attend.current = t === depart ? null : t;
      setEtat((e) => (e === 'echec' ? e : 'en_cours'));
      window.clearTimeout(minuteur.current);
      minuteur.current = window.setTimeout(() => void garder(), PAUSE);
    },
  };
}
