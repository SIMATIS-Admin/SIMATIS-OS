// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Chrono, formatChrono } from './Chrono.js';

describe('Chrono de présentation', () => {
  beforeEach(() => {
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

  it('reste caché hors du plein écran', () => {
    render(<Chrono dureeMin={45} actif={false} />);
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('ne s’affiche pas sans durée prévue', () => {
    render(<Chrono dureeMin={0} actif />);
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('démarre au plein écran et décompte la durée du support', () => {
    render(<Chrono dureeMin={45} actif />);
    expect(screen.getByText('45:00')).toBeTruthy();
    expect(screen.getByText('restant')).toBeTruthy();
    act(() => void vi.advanceTimersByTime(60_000));
    expect(screen.getByText('44:00')).toBeTruthy();
  });

  it('se met en pause au clic, puis reprend', () => {
    render(<Chrono dureeMin={45} actif />);
    act(() => void vi.advanceTimersByTime(10_000));
    fireEvent.click(screen.getByRole('button'));
    expect(screen.getByText('pause')).toBeTruthy();
    act(() => void vi.advanceTimersByTime(120_000));
    expect(screen.getByText('44:50')).toBeTruthy();
    fireEvent.click(screen.getByRole('button'));
    act(() => void vi.advanceTimersByTime(5_000));
    expect(screen.getByText('44:45')).toBeTruthy();
  });

  it('continue sans repartir de zéro quand on sort du plein écran et qu’on y revient', () => {
    const { rerender } = render(<Chrono dureeMin={45} actif />);
    act(() => void vi.advanceTimersByTime(30_000));
    rerender(<Chrono dureeMin={45} actif={false} />);
    expect(screen.queryByRole('button')).toBeNull();
    act(() => void vi.advanceTimersByTime(30_000));
    rerender(<Chrono dureeMin={45} actif />);
    expect(screen.getByText('44:00')).toBeTruthy();
  });

  it('signale les dernières minutes puis le dépassement', () => {
    render(<Chrono dureeMin={45} actif />);
    act(() => void vi.advanceTimersByTime(41 * 60_000));
    expect(screen.getByRole('button').className).toContain('attention');
    act(() => void vi.advanceTimersByTime(5 * 60_000));
    expect(screen.getByText('+01:00')).toBeTruthy();
    expect(screen.getByText('dépassé')).toBeTruthy();
    expect(screen.getByRole('button').className).toContain('depasse');
  });
});
