import { useCallback, useEffect, useRef, useState } from 'react';
import { reunirNotes } from '../../../../../src/visio/reunir.js';
import { ApiError } from '../../../api.js';
import { corrigerSujet } from '../../../inbox.js';
import { enTete } from '../textes.js';
import { useDecision, type Decision } from './Pied.js';
import { nommee } from './regles.js';

const PAUSE = 800;
const ENCORE = 4_000;

export type EtatBrouillon = 'intact' | 'en_cours' | 'garde' | 'echec';

type Reserve = { brouillon: string | null; minuteur: number };
// Textes écrits pendant une coupure, puis quittés : ils attendent ici que le serveur réponde.
const enReserve = new Map<string, Reserve>();
function reserver({ s, agir, noter }: Decision, brouillon: string | null): void {
  const dire = (fait: { texte: string; refus?: string }) =>
    void agir({ faire: () => Promise.resolve(fait) });
  const attente: Reserve = { brouillon, minuteur: 0 };
  // Rouverte depuis, l'entrée a repris la main sur son texte.
  const remplacee = () => enReserve.get(s.id) !== attente;
  const attendre = () => {
    attente.minuteur = window.setTimeout(() => void essayer(), ENCORE);
  };
  const essayer = () =>
    corrigerSujet(s, { brouillon }).then(
      () => {
        if (remplacee()) return;
        enReserve.delete(s.id);
        noter(s.id, { brouillon });
        dire({ texte: `${enTete(nommee(s))} : votre texte est gardé.` });
      },
      (e: unknown) => {
        if (remplacee()) return;
        if (refuse(e)) enReserve.delete(s.id);
        else attendre();
      },
    );
  window.clearTimeout(enReserve.get(s.id)?.minuteur);
  enReserve.set(s.id, attente);
  attendre();
  dire({
    texte: '',
    refus: `${enTete(nommee(s))} : votre texte n’est pas encore gardé, le serveur ne répond pas. Il repartira tout seul si vous laissez l’OS ouvert.`,
  });
}
// L'entrée a été rangée entre-temps : il n'y a plus rien à garder.
const refuse = (e: unknown) => e instanceof ApiError && e.status < 500;

// Le texte que le pilote écrit sur l'entrée ouverte, gardé au fil de la frappe et en la quittant.
// `depart` : ce qui était préparé. Une relecture de la liste ne remplace jamais un texte modifié ici ;
// `completer` : ce qu'elle apporte de neuf s'y ajoute.
export function useBrouillon(
  depart: string,
  { completer = false } = {},
): {
  texte: string;
  ecrire: (t: string) => void;
  etat: EtatBrouillon;
  modifie: boolean;
} {
  const decision = useDecision();
  const { s, noter } = decision;
  const [repris] = useState(() => enReserve.get(s.id));
  const [ecrit, setEcrit] = useState<string | null>(repris ? repris.brouillon : s.brouillon);
  const [etat, setEtat] = useState<EtatBrouillon>(repris ? 'echec' : 'intact');
  // Texte à garder, ou undefined quand le serveur l'a.
  const attend = useRef<string | null | undefined>(repris?.brouillon);
  const minuteur = useRef(0);
  const vivant = useRef(true);
  const present = useRef(decision);
  present.current = decision;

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
    const { s: sujet } = present.current;
    try {
      await corrigerSujet(sujet, { brouillon });
      noter(sujet.id, { brouillon });
      if (vivant.current && attend.current === undefined) setEtat('garde');
    } catch (e) {
      if (!vivant.current) {
        if (!refuse(e)) reserver(present.current, brouillon);
        return;
      }
      // Une frappe plus récente l'emporte.
      if (attend.current === undefined) attend.current = brouillon;
      setEtat('echec');
      window.clearTimeout(minuteur.current);
      minuteur.current = window.setTimeout(() => void garder(), ENCORE);
    }
  }, [noter]);

  useEffect(() => {
    vivant.current = true;
    const { id } = present.current.s;
    const reserve = enReserve.get(id);
    if (reserve) {
      // L'entrée est de nouveau ouverte : elle reprend la main sur son texte.
      window.clearTimeout(reserve.minuteur);
      enReserve.delete(id);
      void garder();
    }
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

  const ecrire = (t: string) => {
    setEcrit(t);
    // Revenu à ce qui était préparé : il n'y a plus de brouillon.
    attend.current = t === depart ? null : t;
    setEtat((e) => (e === 'echec' ? e : 'en_cours'));
    window.clearTimeout(minuteur.current);
    minuteur.current = window.setTimeout(() => void garder(), PAUSE);
  };
  const base = useRef(depart);
  useEffect(() => {
    const avant = base.current;
    base.current = depart;
    if (!completer || avant === depart || ecrit === null || ecrit === avant) return;
    ecrire(reunirNotes([avant], depart, ecrit));
  });

  return {
    texte: ecrit ?? depart,
    modifie: ecrit !== null && ecrit !== depart,
    etat,
    ecrire,
  };
}
