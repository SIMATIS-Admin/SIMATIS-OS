// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { LecteurSession } from './GestionSessions.js';
import type { Brouillon } from './types.js';

const note = (plus: Partial<Brouillon> = {}): Brouillon => ({
  id: 'n',
  titre: 'Prise fictive',
  texte: '',
  revision: 1,
  creeLe: '2026-12-01T10:00:00Z',
  modifieLe: '2026-12-01T10:00:00Z',
  archive: false,
  termine: true,
  morceaux: [0, 1, 2].map((rang) => ({ rang, etat: 'pret' as const, texte: '' })),
  envoi: null,
  ...plus,
});
const jouer = vi.fn().mockResolvedValue(undefined);
const suspendre = vi.fn();
beforeEach(() => {
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(jouer);
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(suspendre);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  jouer.mockClear();
  suspendre.mockClear();
});
const son = (c: HTMLElement) => c.querySelector('audio')!;
const basculer = (c: HTMLElement, ouvert: boolean) => {
  const repli = c.querySelector('details')!;
  repli.open = ouvert;
  fireEvent(repli, new Event('toggle'));
};

it('lit toute la prise dans un seul lecteur, dès l’ouverture, avec sa durée', () => {
  const { container } = render(
    <LecteurSession note={note({ ecoute: { nombre: 3, secondes: 1210 } })} />,
  );
  expect(screen.getByText('Écouter · 20 min')).toBeTruthy();
  expect(screen.queryByRole('combobox')).toBeNull();
  expect(son(container).getAttribute('src')).toBe('/api/autis/notes/n/audio');
  basculer(container, true);
  expect(jouer).toHaveBeenCalledOnce();
  basculer(container, false);
  expect(suspendre).toHaveBeenCalledOnce();
});
it('enchaîne les parties tant que le son d’un seul tenant n’est pas prêt', () => {
  const { container, rerender } = render(<LecteurSession note={note()} />);
  expect(screen.getByText('Écouter')).toBeTruthy();
  expect(son(container).getAttribute('src')).toBe('/api/autis/notes/n/morceaux/0/audio');
  fireEvent.ended(son(container));
  expect(son(container).getAttribute('src')).toBe('/api/autis/notes/n/morceaux/1/audio');
  expect(screen.getByText(/Partie 2 sur 3/)).toBeTruthy();
  fireEvent.loadedMetadata(son(container));
  expect(jouer).toHaveBeenCalledOnce();
  // Une prise reprise depuis : l’ancien son ne contient pas la suite.
  rerender(<LecteurSession note={note({ ecoute: { nombre: 2, secondes: 20 } })} />);
  expect(son(container).getAttribute('src')).toContain('/morceaux/');
});
it('revient aux parties si le son d’un seul tenant est introuvable', () => {
  const { container } = render(
    <LecteurSession note={note({ ecoute: { nombre: 3, secondes: 30 } })} />,
  );
  fireEvent.error(son(container));
  expect(son(container).getAttribute('src')).toBe('/api/autis/notes/n/morceaux/0/audio');
});
it('ne coupe pas une écoute commencée quand le son d’un seul tenant arrive', () => {
  const { container, rerender } = render(<LecteurSession note={note()} />);
  fireEvent.play(son(container));
  rerender(<LecteurSession note={note({ ecoute: { nombre: 3, secondes: 30 } })} />);
  expect(son(container).getAttribute('src')).toBe('/api/autis/notes/n/morceaux/0/audio');
});
