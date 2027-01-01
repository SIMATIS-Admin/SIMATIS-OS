import { expect, it } from 'vitest';
import { decouper, pourLaVoix } from './phrases.js';

it('rend chaque phrase dès qu’elle est complète et garde le début de la suivante', () => {
  expect(decouper('La réunion est jeudi. Le lieu reste à')).toEqual({
    phrases: ['La réunion est jeudi.'],
    reste: 'Le lieu reste à',
  });
  // Sans le caractère suivant, « 3. » pourrait devenir « 3.5 ».
  expect(decouper('La réunion est jeudi.')).toEqual({
    phrases: [],
    reste: 'La réunion est jeudi.',
  });
  expect(decouper('La réunion est jeudi.', true)).toEqual({
    phrases: ['La réunion est jeudi.'],
    reste: '',
  });
});
it('ne coupe ni les abréviations, ni les nombres, ni les réponses très courtes', () => {
  expect(decouper('Le rendez-vous de M. Exemple coûte 3.5 points. ').phrases).toEqual([
    'Le rendez-vous de M. Exemple coûte 3.5 points.',
  ]);
  expect(decouper('Oui. La fiche le confirme. ').phrases).toEqual(['Oui. La fiche le confirme.']);
});
it('suit la ponctuation française et les retours à la ligne', () => {
  expect(
    decouper('Voulez-vous la suite ? Elle dit « peut-être… » Ensuite, rien de plus\nVoilà ')
      .phrases,
  ).toEqual(['Voulez-vous la suite ?', 'Elle dit « peut-être… »', 'Ensuite, rien de plus']);
});
it('coupe une phrase interminable à une virgule plutôt que d’attendre sa fin', () => {
  const longue = `${'un mot de plus '.repeat(12)}, ${'puis encore un autre '.repeat(8)}`;
  const { phrases, reste } = decouper(longue);
  expect(phrases).toHaveLength(1);
  expect(phrases[0]).toMatch(/plus ,$/);
  expect(reste).toMatch(/^puis encore/);
});
it('retire ce qui ne se dit pas', () => {
  expect(pourLaVoix('**Voici** la [fiche](brain/x.md) `utile` :')).toBe('Voici la fiche utile :');
  expect(pourLaVoix('- Premier point')).toBe('Premier point');
  expect(pourLaVoix('***')).toBe('');
});
it('écrit « Imotep » comme la voix sait le dire', () => {
  // Constaté sur la vraie voix : sans h, elle dit à peu près « Timothée ».
  expect(pourLaVoix('Imotep à toi, je suis Autis')).toBe('Imhotep à toi, je suis Autis');
});
