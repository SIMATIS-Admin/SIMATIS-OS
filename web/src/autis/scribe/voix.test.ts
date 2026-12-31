// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from 'vitest';
import { LecteurVoix, LectureInterrompue } from './voix.js';

const jouer = vi.fn();
const pause = vi.fn();
const liberer = vi.fn();
let element: HTMLAudioElement;
beforeEach(() => {
  jouer.mockReset().mockResolvedValue(undefined);
  vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:fictif'), revokeObjectURL: liberer });
  element = document.createElement('audio');
  element.play = jouer as () => Promise<void>;
  element.pause = pause;
});
const lecteur = () => new LecteurVoix(element);
const son = new Blob(['mp3 fictif']);

it('se débloque une seule fois, pendant un geste, avec un son vide', async () => {
  const l = lecteur();
  l.debloquer();
  await Promise.resolve();
  l.debloquer();
  expect(jouer).toHaveBeenCalledTimes(1);
});
it('attend la fin du son', async () => {
  let fini = false;
  const lecture = lecteur()
    .lire(son)
    .then(() => (fini = true));
  await Promise.resolve();
  expect(fini).toBe(false);
  element.dispatchEvent(new Event('ended'));
  await lecture;
  expect(liberer).toHaveBeenCalledWith('blob:fictif');
});
it('se coupe aussitôt, sans erreur', async () => {
  const l = lecteur();
  const lecture = l.lire(son);
  await Promise.resolve();
  l.couper();
  await lecture;
  expect(pause).toHaveBeenCalled();
});
it('explique un son refusé par l’appareil', async () => {
  jouer.mockRejectedValue(new DOMException('geste requis', 'NotAllowedError'));
  await expect(lecteur().lire(son)).rejects.toThrow('L’appareil a bloqué la voix');
});
it('signale un son illisible', async () => {
  const lecture = lecteur().lire(son);
  element.dispatchEvent(new Event('error'));
  await expect(lecture).rejects.toThrow('n’a pas pu être lue');
});
it('signale une lecture arrêtée par l’appareil, comme un appel ou des écouteurs retirés', async () => {
  const lecture = lecteur().lire(son);
  element.dispatchEvent(new Event('pause'));
  await expect(lecture).rejects.toBeInstanceOf(LectureInterrompue);
});
it('ne confond pas la pause de fin de son avec une interruption', async () => {
  const lecture = lecteur().lire(son);
  Object.defineProperty(element, 'ended', { value: true });
  element.dispatchEvent(new Event('pause'));
  element.dispatchEvent(new Event('ended'));
  await expect(lecture).resolves.toBeUndefined();
});
