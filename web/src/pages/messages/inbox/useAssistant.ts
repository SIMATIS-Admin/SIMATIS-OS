import { useCallback, useEffect, useRef, useState } from 'react';
import {
  annulerAssistant,
  demanderAssistant,
  fetchAssistant,
  fetchBilanRoutines,
  viderAssistant,
  type ConversationAssistant,
  type MessageAssistant,
} from '../../../api.js';
import { jourParis } from './regles.js';

const SONDE = 3_000;
const MINUTE = 60_000;
export const dire = (e: unknown) => (e instanceof Error ? e.message : String(e));

// Relit tant que Claude n'a pas répondu, et dès que l'onglet revient devant.
export function useSuivi(actif: boolean, lire: () => void, pas = SONDE): void {
  const dernier = useRef(lire);
  dernier.current = lire;
  useEffect(() => {
    if (!actif) return;
    const siVisible = () => {
      if (document.visibilityState === 'visible') dernier.current();
    };
    const minuteur = window.setInterval(siVisible, pas);
    document.addEventListener('visibilitychange', siVisible);
    return () => {
      window.clearInterval(minuteur);
      document.removeEventListener('visibilitychange', siVisible);
    };
  }, [actif, pas]);
}

// Ce qui empêche Claude de répondre, sinon null.
export function useArret(slug: string): string | null {
  const [arret, setArret] = useState<string | null>(null);
  const lire = useCallback(
    () =>
      void fetchBilanRoutines(slug).then(
        (b) => {
          const p = (b as Partial<typeof b>).poste;
          setArret(
            !p || (p.etat === 'eveille' && p.claude === 'ok')
              ? null
              : p.etat !== 'eveille'
                ? 'votre Mac ne répond pas'
                : p.claude === 'deconnecte'
                  ? 'il faut le reconnecter'
                  : p.claude === 'limite'
                    ? 'la limite d’utilisation est atteinte'
                    : 'votre Mac n’a pas Internet',
          );
        },
        // L'état n'est pas connu : la demande reste ouverte.
        () => undefined,
      ),
    [slug],
  );
  useEffect(lire, [lire]);
  useSuivi(true, lire, MINUTE);
  return arret;
}

export type Portee = { ids: string[] } | { entree: string };
export type Echange = {
  demande: MessageAssistant;
  reponse: MessageAssistant | null;
  // Claude n'a pas pu répondre.
  erreur: string | null;
};

// Le dernier échange sur la liste, ou sur cette entrée-là : les fils ne se mêlent pas.
function dernierEchange(c: ConversationAssistant, entree: string | undefined): Echange | null {
  let e: Echange | null = null;
  let dedans = false;
  for (const m of c.messages) {
    if (m.de === 'marc') {
      dedans = entree ? m.entreeId === entree : !m.entreeId && m.entree === undefined;
      if (dedans) e = { demande: m, reponse: null, erreur: null };
    } else if (dedans && e) e.reponse = m;
  }
  if (!e) return null;
  if (!e.reponse && dedans) e.erreur = c.erreur ?? null;
  // La réponse d'hier ne dit plus rien de la liste du jour ; des changements à valider, si.
  const jour = (iso: string | Date) => jourParis(new Date(iso));
  const du = jour((e.reponse ?? e.demande).creeLe);
  return e.reponse?.statut === 'en_attente' || du === jour(new Date()) ? e : null;
}

export type Assistant = {
  arret: string | null;
  // La demande en route, et si elle porte sur cette vue-ci.
  enCours: (entree?: string) => 'ici' | 'ailleurs' | null;
  dernier: (entree?: string) => Echange | null;
  // Rend le refus du serveur, sinon null.
  demander: (texte: string, portee: Portee) => Promise<string | null>;
  renoncer: () => void;
  fermer: () => void;
  recevoir: (c: ConversationAssistant) => void;
  // Le texte qu'une réécriture a remplacé, par message.
  avant: ReadonlyMap<string, string>;
  retenir: (message: string, texte: string) => void;
};

const VIDE: ConversationAssistant = { messages: [], enCours: null };

export function useAssistant(slug: string): Assistant {
  const [c, setC] = useState(VIDE);
  const [avant, setAvant] = useState<ReadonlyMap<string, string>>(new Map());
  // Une lecture partie avant un geste ne le défait pas.
  const jeton = useRef(0);
  const recevoir = useCallback((x: ConversationAssistant) => {
    jeton.current += 1;
    setC(x);
  }, []);
  const lire = useCallback(() => {
    const mien = ++jeton.current;
    fetchAssistant(slug).then(
      (x) => mien === jeton.current && setC(x),
      () => undefined,
    );
  }, [slug]);
  useEffect(lire, [lire]);
  useSuivi(c.enCours !== null, lire);

  return {
    arret: useArret(slug),
    enCours: (entree) =>
      !c.enCours
        ? null
        : (c.enCours.mode === 'entree' ? c.enCours.ids[0] : undefined) === entree
          ? 'ici'
          : 'ailleurs',
    dernier: (entree) => dernierEchange(c, entree),
    demander: async (texte, portee) => {
      try {
        recevoir(
          'entree' in portee
            ? await demanderAssistant(slug, texte, [portee.entree], 'entree')
            : await demanderAssistant(slug, texte, portee.ids),
        );
        return null;
      } catch (e) {
        lire();
        return dire(e);
      }
    },
    renoncer: () => void annulerAssistant(slug).then(recevoir, lire),
    // Un échange fermé ne revient pas : ni ici, ni dans ce que Claude relira.
    fermer: () => {
      recevoir({ messages: [], enCours: c.enCours });
      void viderAssistant(slug).then(recevoir, () => undefined);
    },
    recevoir,
    avant,
    retenir: (message, texte) => setAvant((m) => new Map(m).set(message, texte)),
  };
}
