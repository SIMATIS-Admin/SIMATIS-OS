import { useEffect, useState } from 'react';
import { Entrees } from './Entrees.js';
import { lireVueInbox } from './regles.js';

// Pour les tests : l'écran, conduit par l'adresse comme dans l'OS.
export function EcranEssai() {
  const [adresse, setAdresse] = useState(location.hash);
  useEffect(() => {
    const suivre = () => setAdresse(location.hash);
    window.addEventListener('hashchange', suivre);
    return () => window.removeEventListener('hashchange', suivre);
  }, []);
  const entree = /\/entree\/([^?]+)/.exec(adresse)?.[1];
  const vue = lireVueInbox(new URLSearchParams(adresse.split('?')[1]).get('vue'));
  return <Entrees slug="simatis" vue={vue} entree={entree} />;
}
