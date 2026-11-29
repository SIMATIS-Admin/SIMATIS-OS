import { police } from './mesure.js';
import { COTE, type Op } from './visuel.js';

const charger = (href: string) =>
  new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new window.Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('Photo illisible'));
    image.src = href;
  });

export async function telechargerPng(ops: Op[], nom: string) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = COTE;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Image impossible à fabriquer sur ce navigateur');
  await document.fonts?.ready;
  for (const o of ops) {
    if (o.genre === 'rect') {
      ctx.globalAlpha = o.opacite ?? 1;
      ctx.fillStyle = o.couleur;
      ctx.fillRect(o.x, o.y, o.l, o.h);
      ctx.globalAlpha = 1;
    } else if (o.genre === 'image') {
      const image = await charger(o.href);
      // Cadrage plein cadre, centré, comme à l'écran.
      const echelle = Math.max(o.l / image.width, o.h / image.height);
      const l = o.l / echelle;
      const h = o.h / echelle;
      ctx.drawImage(image, (image.width - l) / 2, (image.height - h) / 2, l, h, o.x, o.y, o.l, o.h);
    } else {
      ctx.font = police(o.taille, o.graisse);
      ctx.fillStyle = o.couleur;
      ctx.fillText(o.texte, o.x, o.y);
    }
  }
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('Image impossible à fabriquer sur ce navigateur');
  const lien = document.createElement('a');
  lien.href = URL.createObjectURL(blob);
  lien.download = nom;
  lien.click();
  setTimeout(() => URL.revokeObjectURL(lien.href), 10_000);
}
