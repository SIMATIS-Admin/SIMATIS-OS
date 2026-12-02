// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Chrono, formatChrono } from './Chrono.js';

const chrono = () => screen.getByRole('button', { name: /restant|pause|dépassée/ });
const avancer = (ms: number) => act(() => void vi.advanceTimersByTime(ms));
// Un clic simple : appui puis relâche sans bouger, puis le délai qui écarte le double-clic.
const cliquer = () => {
  fireEvent.pointerDown(chrono(), { clientX: 10, clientY: 10, pointerId: 1 });
  fireEvent.pointerUp(chrono(), { clientX: 10, clientY: 10, pointerId: 1 });
  avancer(300);
};

describe('Chrono de présentation', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-03T09:00:00Z'));
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('formate les minutes et les secondes', () => {
    expect(formatChrono(45 * 60)).toBe('45:00');
    expect(formatChrono(61)).toBe('01:01');
    expect(formatChrono(-3)).toBe('00:00');
  });

  it('reste caché hors du mode présentation', () => {
    render(<Chrono cle="essai" dureeMin={45} actif={false} />);
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('démarre en présentation et décompte la durée prévue', () => {
    render(<Chrono cle="essai" dureeMin={45} actif />);
    expect(screen.getByText('45:00')).toBeTruthy();
    expect(screen.getByText('restant')).toBeTruthy();
    avancer(60_000);
    expect(screen.getByText('44:00')).toBeTruthy();
  });

  it('se met en pause au clic, puis reprend', () => {
    render(<Chrono cle="essai" dureeMin={45} actif />);
    avancer(10_000);
    cliquer();
    expect(screen.getByText('pause')).toBeTruthy();
    avancer(120_000);
    expect(screen.getByText('44:50')).toBeTruthy();
    cliquer();
    avancer(5_000);
    expect(screen.getByText('44:45')).toBeTruthy();
  });

  it('continue sans repartir de zéro quand on quitte la présentation et qu’on y revient', () => {
    const { rerender } = render(<Chrono cle="essai" dureeMin={45} actif />);
    avancer(30_000);
    rerender(<Chrono cle="essai" dureeMin={45} actif={false} />);
    expect(screen.queryByRole('button')).toBeNull();
    avancer(30_000);
    rerender(<Chrono cle="essai" dureeMin={45} actif />);
    expect(screen.getByText('44:00')).toBeTruthy();
  });

  it('signale les dernières minutes puis le dépassement', () => {
    render(<Chrono cle="essai" dureeMin={45} actif />);
    avancer(41 * 60_000);
    expect(chrono().className).toContain('attention');
    avancer(5 * 60_000);
    expect(screen.getByText('+01:00')).toBeTruthy();
    expect(screen.getByText('dépassé')).toBeTruthy();
    expect(chrono().className).toContain('depasse');
  });

  it('se déplace à la souris sans se mettre en pause, et retient sa place', () => {
    const { container } = render(
      <div>
        <Chrono cle="essai" dureeMin={45} actif />
      </div>,
    );
    const scene = container.firstElementChild as HTMLElement;
    scene.getBoundingClientRect = () => ({ left: 0, top: 0, width: 1000, height: 500 }) as DOMRect;
    chrono().getBoundingClientRect = () => ({ left: 930, top: 6 }) as DOMRect;
    fireEvent.pointerDown(chrono(), { clientX: 940, clientY: 16, pointerId: 1 });
    fireEvent.pointerMove(chrono(), { clientX: 510, clientY: 260, pointerId: 1 });
    fireEvent.pointerUp(chrono(), { clientX: 510, clientY: 260, pointerId: 1 });
    avancer(300);
    expect(screen.getByText('restant')).toBeTruthy();
    expect(chrono().style.getPropertyValue('--chrono-x')).toBe('50.000%');
    expect(chrono().style.getPropertyValue('--chrono-y')).toBe('50.000%');
    cleanup();
    render(<Chrono cle="essai" dureeMin={45} actif />);
    expect(chrono().style.getPropertyValue('--chrono-x')).toBe('50.000%');
  });

  it('règle la durée au double-clic, recommence et revient au coin', () => {
    render(<Chrono cle="essai" dureeMin={45} actif />);
    avancer(60_000);
    fireEvent.doubleClick(chrono());
    const champ = screen.getByRole('spinbutton');
    expect((champ as HTMLInputElement).value).toBe('45');
    fireEvent.change(champ, { target: { value: '20' } });
    fireEvent.click(screen.getByRole('button', { name: 'Appliquer' }));
    // La durée change, le temps déjà passé reste compté.
    expect(screen.getByText('19:00')).toBeTruthy();
    fireEvent.doubleClick(chrono());
    fireEvent.click(screen.getByRole('button', { name: 'Recommencer' }));
    expect(screen.getByText('20:00')).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('reprend après un rechargement, mais repart de zéro après une longue absence', () => {
    render(<Chrono cle="essai" dureeMin={45} actif />);
    avancer(5 * 60_000);
    cleanup();
    render(<Chrono cle="essai" dureeMin={45} actif />);
    expect(screen.getByText('40:00')).toBeTruthy();
    cleanup();
    vi.setSystemTime(new Date('2026-12-03T20:00:00Z'));
    render(<Chrono cle="essai" dureeMin={45} actif />);
    expect(screen.getByText('45:00')).toBeTruthy();
  });

  it('garde la durée réglée pour ce support', () => {
    render(<Chrono cle="essai" dureeMin={45} actif />);
    fireEvent.doubleClick(chrono());
    fireEvent.change(screen.getByRole('spinbutton'), { target: { value: '30' } });
    fireEvent.click(screen.getByRole('button', { name: 'Recommencer' }));
    cleanup();
    vi.setSystemTime(new Date('2026-12-04T09:00:00Z'));
    render(<Chrono cle="essai" dureeMin={45} actif />);
    expect(screen.getByText('30:00')).toBeTruthy();
  });
});
