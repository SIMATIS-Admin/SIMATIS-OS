import { useEffect, useRef } from 'react';

// Une case cochée garde le curseur : rien ne s'y écrit.
const CHAMP = 'input:not([type="checkbox"]), textarea, select, [contenteditable="true"]';
const AU_DESSUS = '[role="dialog"], [role="menu"], .aj-plus-liste:not([hidden]), .mails-menu';

// Les touches de Gmail. `faire` rend false quand la touche n'est pas pour lui.
export function useTouches(actif: boolean, faire: (touche: string) => boolean): void {
  const dernier = useRef(faire);
  dernier.current = faire;
  useEffect(() => {
    if (!actif) return;
    const ecouter = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return;
      if (e.target instanceof Element && e.target.closest(CHAMP)) return;
      // Une touche restée enfoncée descend dans la liste, elle n'y range pas ligne après ligne.
      if (e.repeat && e.key !== 'j' && e.key !== 'k') return;
      if (document.querySelector(AU_DESSUS)) return;
      if (dernier.current(e.key)) e.preventDefault();
    };
    // Avant tout le monde : quand Échap ferme une fenêtre, elle est encore là et la garde pour elle.
    window.addEventListener('keydown', ecouter, true);
    return () => window.removeEventListener('keydown', ecouter, true);
  }, [actif]);
}
