import { createContext, useContext } from 'react';

// Module d'instance « essentiel » : l'écran allégé d'un pilote qui n'a pas besoin des réglages et
// des outils avancés. Le contexte évite de faire descendre l'option écran par écran.
export const MODULE_ESSENTIEL = 'essentiel';
export const EssentielContext = createContext(false);

const COMPLET = {
  essentiel: false,
  boite: 'Inbox',
  aBoite: "à l'Inbox",
  deBoite: "l'Inbox",
  dansBoite: 'dans l’Inbox',
  prospection: 'SalesNav',
};
const ALLEGE: typeof COMPLET = {
  essentiel: true,
  boite: 'À traiter',
  aBoite: 'à « À traiter »',
  deBoite: '« À traiter »',
  dansBoite: 'dans « À traiter »',
  prospection: 'Prospection',
};

export function useLibelles() {
  return useContext(EssentielContext) ? ALLEGE : COMPLET;
}
