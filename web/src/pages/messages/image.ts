import type { ImageSignature } from '../../api.js';

// Deux fois la plus grande largeur réglable : nette sur un écran fin, légère dans chaque mail.
const LARGEUR = 1200;
// Limite du serveur.
const POIDS = 400 * 1024;

const enBlob = (toile: HTMLCanvasElement, type: string) =>
  new Promise<Blob>((oui, non) =>
    toile.toBlob((b) => (b ? oui(b) : non(new Error('Image illisible.'))), type, 0.9),
  );

async function reduire(fichier: File): Promise<Blob> {
  const image = await createImageBitmap(fichier);
  if (image.width <= LARGEUR && fichier.size <= POIDS) return fichier;
  const echelle = Math.min(1, LARGEUR / image.width);
  const toile = document.createElement('canvas');
  toile.width = Math.round(image.width * echelle);
  toile.height = Math.round(image.height * echelle);
  const dessin = toile.getContext('2d');
  if (!dessin) return fichier;
  dessin.imageSmoothingQuality = 'high';
  dessin.drawImage(image, 0, 0, toile.width, toile.height);
  const reduite = await enBlob(toile, fichier.type);
  if (reduite.size <= POIDS || fichier.type === 'image/jpeg') return reduite;
  // Une photo en PNG reste lourde : en JPEG, sur le blanc du mail.
  dessin.globalCompositeOperation = 'destination-over';
  dessin.fillStyle = '#fff';
  dessin.fillRect(0, 0, toile.width, toile.height);
  return enBlob(toile, 'image/jpeg');
}

const enBase64 = (image: Blob) =>
  new Promise<string>((oui, non) => {
    const lecteur = new FileReader();
    lecteur.onerror = () => non(new Error('Le fichier n’a pas pu être lu.'));
    lecteur.onload = () => oui((lecteur.result as string).replace(/^data:[^,]*,/, ''));
    lecteur.readAsDataURL(image);
  });

export async function preparerImage(fichier: File): Promise<ImageSignature> {
  // Une image que le navigateur ne sait pas ouvrir part telle quelle : le serveur dit pourquoi il la
  // refuse.
  const image = await reduire(fichier).catch(() => fichier);
  return { typeMime: image.type || fichier.type, imageBase64: await enBase64(image) };
}
