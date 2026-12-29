// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { fermerVisio, oublierVisio, ouvrirVisio } from './onglet.js';

const KMEET = 'https://kmeet.infomaniak.com/salle-fictive';
const AUTRE = 'https://kmeet.infomaniak.com/autre-salle';
const MEET = 'https://meet.example.test/salle';
type Onglet = { closed: boolean; opener: unknown; location: { href: string } };
let onglets: Onglet[];

beforeEach(() => {
  oublierVisio();
  onglets = [];
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  vi.stubGlobal('open', () => {
    const o = {
      closed: false,
      opener: window as unknown,
      location: { href: '' },
      focus: () => undefined,
      // Chrome refuse de fermer l'onglet d'un autre site qui n'a plus de lien avec l'OS.
      close: () => {
        o.closed = o.opener !== null;
      },
    };
    onglets.push(o);
    return o;
  });
});
afterEach(() => vi.unstubAllGlobals());

it('ferme vraiment une visio kMeet, et aucune autre', async () => {
  ouvrirVisio(KMEET);
  ouvrirVisio(AUTRE);
  expect(await fermerVisio(KMEET)).toBe(true);
  expect(onglets.map((o) => o.closed)).toEqual([true, false]);
  expect(await fermerVisio(KMEET)).toBe(false);
  expect(await fermerVisio(AUTRE)).toBe(true);
});

it('ne laisse à aucun autre site de prise sur l’OS', async () => {
  ouvrirVisio(MEET);
  expect(onglets[0]?.opener).toBeNull();
  expect(await fermerVisio(MEET)).toBe(false);
});

it('au doigt, laisse le navigateur suivre le lien', () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  expect(ouvrirVisio(KMEET)).toBe(false);
  expect(onglets).toEqual([]);
});
