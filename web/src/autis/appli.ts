import { estRubrique, type Rubrique } from './Rubriques.js';

/** Ce que l’appli Mac écoute ; une version plus ancienne n’en connaît qu’une partie. */
type Messages = {
  autisCapture: boolean;
  autisDuree: number;
  /** Le carnet suit désormais les ordres : l’appli peut envoyer les siens. */
  autisPret: true;
  /** La rubrique n’est annoncée qu’à ses changements : au départ, c’est l’appli qui la choisit. */
  autisRubrique: Rubrique | 'reglages';
  autisScribe: boolean;
};
type Appli = { [nom in keyof Messages]?: { postMessage: (valeur: Messages[nom]) => void } };
const appli = () =>
  (window as Window & { webkit?: { messageHandlers?: Appli } }).webkit?.messageHandlers;

export const appliConnait = (nom: keyof Messages) => !!appli()?.[nom];
export const prevenirAppli = <N extends keyof Messages>(nom: N, valeur: Messages[N]) =>
  appli()?.[nom]?.postMessage(valeur);

export type OrdreAppli =
  | { ordre: 'rubrique'; valeur: Rubrique }
  | { ordre: 'visio'; valeur: boolean }
  | { ordre: 'parler' | 'taire' };
function lire(detail: unknown): OrdreAppli | null {
  const { ordre, valeur } = (detail ?? {}) as { ordre?: unknown; valeur?: unknown };
  if (ordre === 'parler' || ordre === 'taire') return { ordre };
  if (ordre === 'rubrique' && estRubrique(valeur)) return { ordre, valeur };
  if (ordre === 'visio' && typeof valeur === 'boolean') return { ordre, valeur };
  return null;
}
/** Suit les ordres de l’appli, et rend de quoi cesser. */
export function suivreAppli(recevoir: (ordre: OrdreAppli) => void) {
  const entendre = (e: Event) => {
    const ordre = lire((e as CustomEvent<unknown>).detail);
    if (ordre) recevoir(ordre);
  };
  window.addEventListener('autis-appli', entendre);
  return () => window.removeEventListener('autis-appli', entendre);
}
