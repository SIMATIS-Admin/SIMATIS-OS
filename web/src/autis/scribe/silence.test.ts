import { expect, it } from 'vitest';
import { DetecteurSilence } from './silence.js';

const PAS = 50;
/** Rejoue des niveaux [niveau, durée en ms] et rend la première décision, avec son instant. */
function ecouter(...suite: [number | null, number][]) {
  const d = new DetecteurSilence(0);
  let t = 0;
  for (const [niveau, duree] of suite)
    for (const fin = t + duree; t < fin;) {
      t += PAS;
      const avis = d.ajouter(niveau, t);
      if (avis !== 'continue') return { avis, t };
    }
  return { avis: 'continue', t };
}

it('envoie la question après un vrai silence, pas entre deux phrases', () => {
  expect(ecouter([0.1, 500], [0.6, 2000], [0.1, 800], [0.6, 1000], [0.1, 3000])).toEqual({
    avis: 'fini',
    t: 5500,
  });
});
it('comprend une question commencée dès l’ouverture du micro', () => {
  expect(ecouter([0.7, 1500], [0.1, 2000])).toEqual({ avis: 'fini', t: 2700 });
});
it('suit le bruit d’une pièce : un fond constant n’est pas une parole', () => {
  expect(ecouter([0.28, 9000]).avis).toBe('rien');
  expect(ecouter([0.28, 1000], [0.6, 1500], [0.28, 2000]).avis).toBe('fini');
});
it('ne prend pas un claquement pour une parole', () => {
  expect(ecouter([0.1, 1000], [0.9, 100], [0.1, 9000])).toEqual({ avis: 'rien', t: 8000 });
});
it('envoie au bout d’une minute quand le silence n’arrive jamais', () => {
  const suite = Array.from({ length: 200 }, (_, i): [number, number] => [i % 2 ? 0.9 : 0.3, 400]);
  expect(ecouter(...suite)).toEqual({ avis: 'fini', t: 60_000 });
});
it('laisse la main quand le niveau n’est pas mesurable', () => {
  expect(ecouter([null, 30_000]).avis).toBe('continue');
  expect(ecouter([null, 90_000])).toEqual({ avis: 'fini', t: 60_000 });
});
it('ne prend pas un bruit fort et régulier pour une question', () => {
  expect(ecouter([0.5, 20_000])).toEqual({ avis: 'rien', t: 8000 });
  // Le micro rend parfois un vrai zéro le temps de s’ouvrir.
  expect(ecouter([0, 200], [0.5, 20_000]).avis).toBe('rien');
});
it('laisse finir une longue question dans une pièce bruyante', () => {
  const phrases = Array.from({ length: 13 }, (): [number, number][] => [
    [0.7, 1300],
    [0.5, 200],
  ]).flat();
  expect(ecouter([0.5, 1000], ...phrases, [0.5, 5000])).toEqual({ avis: 'fini', t: 21_500 });
});
it('envoie quand même la question si un bruit s’installe après elle', () => {
  const { avis, t } = ecouter([0.1, 1000], [0.35, 3000], [0.6, 40_000]);
  expect(avis).toBe('fini');
  expect(t).toBeLessThan(25_000);
});
