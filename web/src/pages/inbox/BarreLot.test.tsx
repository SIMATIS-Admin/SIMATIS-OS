// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BarreLot } from './BarreLot.js';

describe('Inbox : barre des actions groupées', () => {
  afterEach(cleanup);
  const monter = (nombre = 2, total = 5) => {
    const props = { onAction: vi.fn(), onToutSelectionner: vi.fn(), onVider: vi.fn() };
    render(<BarreLot nombre={nombre} total={total} occupe={false} {...props} />);
    return props;
  };

  it('dit combien d’entrées sont sélectionnées', () => {
    monter(1);
    expect(screen.getByText('1 sélectionnée')).toBeTruthy();
    cleanup();
    monter(3);
    expect(screen.getByText('3 sélectionnées')).toBeTruthy();
  });

  it('demande chaque action', () => {
    const p = monter();
    fireEvent.click(screen.getByRole('button', { name: 'Traité' }));
    fireEvent.click(screen.getByRole('button', { name: 'Sans suite' }));
    fireEvent.change(screen.getByLabelText('Priorité de la sélection'), { target: { value: '5' } });
    fireEvent.change(screen.getByLabelText('Échéance de la sélection'), {
      target: { value: '2027-01-15' },
    });
    expect(p.onAction.mock.calls.map((c) => c[0] as unknown)).toEqual([
      { action: 'traite' },
      { action: 'sans_suite' },
      { action: 'modifier', priorite: 5 },
      { action: 'modifier', echeance: new Date('2027-01-15T12:00:00').toISOString() },
    ]);
  });

  it('ne propose que les priorités de 1 à 5', () => {
    monter();
    const options = [
      ...screen.getByLabelText<HTMLSelectElement>('Priorité de la sélection').options,
    ].map((o) => o.value);
    expect(options).toEqual(['', '1', '2', '3', '4', '5']);
  });

  it('propose de tout sélectionner tant que tout ne l’est pas', () => {
    const p = monter(2, 5);
    fireEvent.click(screen.getByRole('button', { name: 'Tout sélectionner (5)' }));
    fireEvent.click(screen.getByRole('button', { name: 'Désélectionner' }));
    expect(p.onToutSelectionner).toHaveBeenCalledOnce();
    expect(p.onVider).toHaveBeenCalledOnce();
    cleanup();
    monter(5, 5);
    expect(screen.queryByRole('button', { name: /Tout sélectionner/ })).toBeNull();
  });
});
