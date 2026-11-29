import { POLICE, type Mesurer } from './visuel.js';

export const police = (taille: number, graisse: number) => `${graisse} ${taille}px ${POLICE}`;

// Mesure réelle des lignes ; sans canvas, `composer` garde son estimation.
export function mesureur(): Mesurer | undefined {
  const ctx =
    typeof CanvasRenderingContext2D === 'undefined'
      ? null
      : document.createElement('canvas').getContext('2d');
  if (!ctx) return undefined;
  return (texte, taille, graisse) => {
    ctx.font = police(taille, graisse);
    return ctx.measureText(texte).width;
  };
}
