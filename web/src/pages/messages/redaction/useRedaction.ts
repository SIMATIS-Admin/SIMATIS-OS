import { useCallback, useEffect, useRef, useState } from 'react';
import type { RedactionMail, RetoucheMail } from '../../../messages.js';
import { gardienDe, type EtatGarde } from './gardien.js';
import { estVide } from './nettoyer.js';

// Rien n'a été écrit ni joint : le laisser encombrerait les brouillons.
export const sansContenu = (r: RedactionMail) =>
  r.etat === 'brouillon' &&
  estVide(r.corps) &&
  (r.mode === 'transferer' || r.pieces.length === 0) &&
  (r.mode === 'repondre' ||
    r.mode === 'tous' ||
    (r.a.length + r.cc.length + r.cci.length === 0 &&
      (r.mode === 'transferer' || r.objet.trim() === '')));

export function useRedaction(slug: string, depart: RedactionMail) {
  const gardien = gardienDe(slug, depart.id);
  // Un texte que le serveur n'a pas encore reçu l'emporte sur ce qu'il renvoie.
  const [r, setR] = useState(() => {
    gardien.voir(depart.modifieLe);
    return { ...depart, ...gardien.attend };
  });
  const [etat, setEtat] = useState<EtatGarde>(gardien.etat);
  const dernier = useRef(r);

  const poser = useCallback((plus: Partial<RedactionMail>) => {
    dernier.current = { ...dernier.current, ...plus };
    setR(dernier.current);
  }, []);
  const changer = useCallback(
    (retouche: RetoucheMail) => {
      // Retouché, le texte de Claude devient celui du pilote.
      const relu = retouche.corps === undefined ? {} : { claude: false };
      poser({ ...retouche, ...relu, etat: 'brouillon', erreur: null });
      gardien.noter(retouche);
    },
    [gardien, poser],
  );

  useEffect(() => {
    const fin = gardien.suivre(setEtat);
    const cachee = () => {
      if (document.visibilityState === 'hidden') void gardien.garder();
    };
    // Fermer la page pendant une coupure perdrait le texte : le navigateur prévient.
    const retenir = (e: BeforeUnloadEvent) => {
      if (gardien.etat === 'echec' || gardien.etat === 'ailleurs') e.preventDefault();
    };
    document.addEventListener('visibilitychange', cachee);
    window.addEventListener('beforeunload', retenir);
    return () => {
      document.removeEventListener('visibilitychange', cachee);
      window.removeEventListener('beforeunload', retenir);
      fin();
      if (gardien.arrete) gardien.oublier();
      else gardien.quitter(sansContenu(dernier.current));
    };
  }, [gardien]);

  return { r, etat, changer, poser, gardien };
}
