import { useState, type ReactNode } from 'react';
import { Icon } from '../../icons.js';

export function Depliant({ titre, children }: { titre: string; children: ReactNode }) {
  const [ouvert, setOuvert] = useState(false);
  return (
    <>
      <button
        type="button"
        className="aj-deplier"
        aria-expanded={ouvert}
        onClick={() => setOuvert(!ouvert)}
      >
        <Icon name="down" />
        {titre}
      </button>
      {ouvert && <ul className="aj-panneau">{children}</ul>}
    </>
  );
}

// La place de l'écran, le temps de le lire.
export const Chargement = ({ texte }: { texte: string }) => (
  <div className="aj-attente">
    <p className="sr-only" role="status">
      {texte}
    </p>
    <div aria-hidden="true" className="aj-attente-tete" />
    <div aria-hidden="true" className="aj-duo">
      <div />
      <div />
    </div>
  </div>
);
