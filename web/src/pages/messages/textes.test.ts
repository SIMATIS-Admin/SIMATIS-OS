import { describe, expect, it } from 'vitest';
import type { LigneMail } from '../../messages.js';
import {
  heure,
  imagesDistantes,
  interlocuteur,
  laisseDepuis,
  quandCourt,
  quandLong,
  teinteLibelle,
} from './textes.js';

// Les heures portent des espaces insécables.
const simple = (texte: string) => texte.replaceAll('\u00a0', ' ');

const paul = { nom: 'Paul Fictif', adresse: 'paul@acme.example' };
const lea = { nom: 'Léa Fictive', adresse: 'lea@acme.example' };
const ligne = (plus: Partial<LigneMail>): LigneMail => ({
  id: '1',
  boite: 'demo',
  objet: 'Objet',
  extrait: '',
  interlocuteurs: [paul],
  dernierDeMoi: false,
  moi: false,
  dernierLe: '2026-12-28T09:00:00.000Z',
  nbMessages: 1,
  nonLu: false,
  suivi: false,
  enBoite: true,
  spam: false,
  corbeille: false,
  attente: null,
  brouillonLe: null,
  aCreer: null,
  pieces: false,
  libelles: [],
  ...plus,
});

describe('Nom affiché d’une conversation', () => {
  it.each<[string, Partial<LigneMail>]>([
    ['Paul Fictif', {}],
    ['Paul, moi', { moi: true, nbMessages: 2 }],
    ['Moi, Paul', { moi: true, dernierDeMoi: true, nbMessages: 3 }],
    ['À : Paul Fictif', { moi: true, dernierDeMoi: true }],
    ['Paul, Léa', { interlocuteurs: [paul, lea], nbMessages: 2 }],
    ['Paul, Léa, moi', { interlocuteurs: [paul, lea], moi: true, nbMessages: 3 }],
    ['lea@acme.example', { interlocuteurs: [{ nom: null, adresse: 'lea@acme.example' }] }],
    [
      'Service Client Acme Groupe, moi',
      {
        interlocuteurs: [{ nom: 'Service Client Acme Groupe', adresse: 'a@b.example' }],
        moi: true,
        nbMessages: 2,
      },
    ],
    ['Expéditeur inconnu', { interlocuteurs: [] }],
    ['Sans destinataire', { interlocuteurs: [], moi: true, dernierDeMoi: true }],
  ])('%s', (attendu, plus) => expect(interlocuteur(ligne(plus))).toBe(attendu));
});

describe('Dates', () => {
  const maintenant = new Date(2026, 11, 28, 10, 30);
  it('écrit l’heure à la française', () => {
    expect(simple(heure(new Date(2026, 11, 28, 10, 5)))).toBe('10 h 05');
    expect(simple(heure(new Date(2026, 11, 28, 9, 0)))).toBe('9 h');
  });
  it('raccourcit selon l’ancienneté', () => {
    const court = (d: Date) => simple(quandCourt(d.toISOString(), maintenant));
    expect(court(new Date(2026, 11, 28, 9, 12))).toBe('9 h 12');
    expect(court(new Date(2026, 11, 3, 9))).toBe('3 déc.');
    expect(court(new Date(2025, 10, 3, 9))).toBe('03/11/2025');
    const long = (d: Date) => simple(quandLong(d.toISOString(), maintenant));
    expect(long(new Date(2026, 11, 28, 9, 12))).toBe('aujourd’hui à 9 h 12');
    expect(long(new Date(2026, 11, 27, 9, 12))).toBe('hier à 9 h 12');
    expect(long(new Date(2026, 11, 3, 9))).toBe('3 décembre à 9 h');
    expect(long(new Date(2025, 10, 3, 9))).toBe('3 novembre 2025 à 9 h');
  });
  it('signale un brouillon laissé plus de trois jours', () => {
    const laisse = (jour: number) =>
      laisseDepuis(new Date(2026, 11, jour, 18).toISOString(), maintenant);
    expect(laisse(25)).toBeNull();
    expect(laisse(24)).toBe('Laissé depuis 4 jours');
    expect(laisse(1)).toBe('Laissé depuis 27 jours');
  });
});

describe('Images distantes d’un mail', () => {
  it.each([
    ['<p>Bonjour</p><img alt="" src="https://images.example/a.png">', true],
    ['<IMG width=1 SRC = https://images.example/a.png>', true],
    ['<td style="background:url( \'https://images.example/f.png\')">', true],
    ['<img src="cid:logo@x"><a href="https://exemple.example">site</a>', false],
    ['<img alt="logo"> src="https://exemple.example"', false],
  ])('%s', (html, attendu) => expect(imagesDistantes(html)).toBe(attendu));

  it.each(['<img ', '<img src', 'url( '])('ne fige pas l’écran sur « %s » répété', (motif) => {
    const debut = performance.now();
    imagesDistantes(motif.repeat(Math.ceil(1_000_000 / motif.length)));
    expect(performance.now() - debut).toBeLessThan(1000);
  });
});

describe('Couleur d’un libellé', () => {
  const luminance = (hex: string) => {
    const [r = 0, v = 0, b = 0] = [1, 3, 5].map((i) => {
      const c = parseInt(hex.slice(i, i + 2), 16) / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * v + 0.0722 * b;
  };
  const contraste = (hex: string) => 1.05 / (luminance(hex) + 0.05);
  it.each(['#fad165', '#ffffff', '#f3f3f3', '#fef1d1', '#16a765', '#000000', '#b6cff5'])(
    'reste lisible pour %s',
    (fond) => expect(contraste(teinteLibelle(fond))).toBeGreaterThanOrEqual(5.5),
  );
  it('garde une couleur déjà lisible, et le gris sans couleur choisie', () => {
    expect(teinteLibelle('#0b4f30')).toBe('#0b4f30');
    expect(teinteLibelle(null)).toBe('#56677c');
    expect(teinteLibelle('rouge')).toBe('#56677c');
  });
});
