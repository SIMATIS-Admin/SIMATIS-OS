// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { NiveauSonore } from './NiveauSonore.js';

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});
const passer = (ms: number) => {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
};

it('fait bouger les barres avec la voix, la plus récente à droite', () => {
  let niveau = 0.8;
  const { container } = render(<NiveauSonore lire={() => niveau} />);
  const hauteurs = () =>
    [...container.querySelectorAll<HTMLElement>('.autis-niveau i')].map((b) =>
      Number(b.style.getPropertyValue('--niveau')),
    );
  passer(100);
  expect(hauteurs().at(-1)).toBe(0.8);
  niveau = 0.3;
  passer(100);
  expect(hauteurs().slice(-2)).toEqual([0.8, 0.3]);
});
it('prévient après plusieurs secondes sans aucun son, puis se tait dès que la voix revient', () => {
  let niveau = 0.5;
  render(<NiveauSonore lire={() => niveau} />);
  passer(2000);
  niveau = 0;
  passer(5000);
  expect(screen.queryByText(/n’entend rien/)).toBeNull();
  passer(2000);
  expect(screen.getByRole('status').textContent).toMatch(/n’entend rien/);
  niveau = 0.4;
  passer(200);
  expect(screen.queryByText(/n’entend rien/)).toBeNull();
});
it('ne prétend rien quand le navigateur ne sait pas mesurer le son', () => {
  const { container } = render(<NiveauSonore lire={() => null} />);
  passer(20_000);
  expect(container.querySelector('.autis-niveau')).toBeNull();
  expect(screen.queryByText(/n’entend rien/)).toBeNull();
});
