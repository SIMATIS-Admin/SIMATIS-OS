import type { CSSProperties } from 'react';
import type { Marque } from './boites.js';

// La couleur d'une boîte, pour un trait ou un cadre.
export const teinte = (m: Marque | undefined) => m && ({ '--boite': m.couleur } as CSSProperties);

// À qui est ce mail : le nom, avec sa couleur.
export const DeBoite = ({ marque }: { marque: Marque }) => (
  <span className="mails-de-boite" title={`Boîte ${marque.nom}`} style={teinte(marque)}>
    <span className="sr-only">Boîte </span>
    <span>{marque.nom}</span>
  </span>
);
