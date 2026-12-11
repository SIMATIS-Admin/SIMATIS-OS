// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PlanEntete } from '../../api.js';
import { planFictif } from './fixture.js';
import { PremierJet } from './PremierJet.js';

const api = vi.hoisted(() => ({
  importerAtelierPlan: vi.fn(),
  demanderBrouillonPlan: vi.fn(),
  annulerBrouillonPlan: vi.fn(),
}));
vi.mock('../../api.js', () => api);

const plan = (extra: Partial<PlanEntete> = {}): PlanEntete => ({
  ...planFictif().plan,
  ...extra,
});
const rendre = (p: PlanEntete, onChange = vi.fn(), onErreur = vi.fn()) => {
  render(<PremierJet slug="demo" plan={p} onChange={onChange} onErreur={onErreur} />);
  return { onChange, onErreur };
};
const atelier = '{"schema":"simatis-os/plan-action-brouillon","taches":[]}';

describe('Plan d’action : premier jet', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.importerAtelierPlan.mockResolvedValue({ ok: true });
    api.demanderBrouillonPlan.mockResolvedValue({});
    api.annulerBrouillonPlan.mockResolvedValue({ ok: true });
  });
  afterEach(() => cleanup());

  it('propose deux départs : l’export de l’atelier ou Claude', () => {
    rendre(plan());
    expect(screen.getByRole('heading', { name: 'Premier jet du plan' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Reprendre l’export' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Demander à Claude' })).toBeTruthy();
  });

  it('reprend l’export collé, puis relit le plan', async () => {
    const { onChange, onErreur } = rendre(plan());
    fireEvent.change(screen.getByLabelText('Export de l’atelier stratégique'), {
      target: { value: atelier },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Reprendre l’export' }));
    await waitFor(() => expect(onChange).toHaveBeenCalled());
    expect(onErreur).toHaveBeenCalledWith('');
    expect(api.importerAtelierPlan).toHaveBeenCalledWith('demo', 'p1', JSON.parse(atelier));
  });

  it('un export illisible est refusé sans appeler le serveur', () => {
    const { onErreur } = rendre(plan());
    fireEvent.change(screen.getByLabelText('Export de l’atelier stratégique'), {
      target: { value: 'pas du json' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Reprendre l’export' }));
    expect(api.importerAtelierPlan).not.toHaveBeenCalled();
    expect(onErreur).toHaveBeenCalledWith(expect.stringMatching(/pas un fichier valide/));
  });

  it('demande à Claude depuis des notes collées', async () => {
    const { onChange } = rendre(plan());
    fireEvent.change(screen.getByLabelText('Notes à partir desquelles rédiger'), {
      target: { value: 'Notes fictives.' },
    });
    fireEvent.change(screen.getByLabelText('Précision (facultatif)'), {
      target: { value: 'Sur six mois' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Demander à Claude' }));
    await waitFor(() => expect(onChange).toHaveBeenCalled());
    expect(api.demanderBrouillonPlan).toHaveBeenCalledWith('demo', 'p1', {
      source: 'notes',
      texte: 'Notes fictives.',
      consigne: 'Sur six mois',
    });
  });

  it('le diagnostic n’est proposé que pour un plan commercial d’une entreprise', async () => {
    rendre(plan());
    expect(screen.queryByLabelText('Source')).toBeNull();
    cleanup();
    rendre(plan({ nature: 'commercial', entrepriseId: 'e1' }));
    fireEvent.change(screen.getByLabelText('Source'), { target: { value: 'diagnostic' } });
    expect(screen.queryByLabelText('Notes à partir desquelles rédiger')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Demander à Claude' }));
    await waitFor(() =>
      expect(api.demanderBrouillonPlan).toHaveBeenCalledWith('demo', 'p1', {
        source: 'diagnostic',
      }),
    );
  });

  it('pendant que Claude rédige : message, relecture régulière, annulation possible', async () => {
    vi.useFakeTimers();
    try {
      const { onChange } = rendre(
        plan({
          brouillon: { statut: 'demandee', source: 'notes', demandeLe: '2026-12-11T10:00:00Z' },
        }),
      );
      expect(screen.getByText(/Claude rédige le premier jet/)).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Demander à Claude' })).toBeNull();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(5000);
      });
      expect(onChange).toHaveBeenCalled();
      fireEvent.click(screen.getByRole('button', { name: 'Annuler' }));
      expect(api.annulerBrouillonPlan).toHaveBeenCalledWith('demo', 'p1');
    } finally {
      vi.useRealTimers();
    }
  });

  it('un échec affiche son message et laisse refaire une demande', () => {
    rendre(
      plan({
        brouillon: {
          statut: 'echec',
          source: 'notes',
          demandeLe: '2026-12-11T10:00:00Z',
          erreur: 'Claude n’a pas pu rédiger le plan. Réessayez.',
        },
      }),
    );
    expect(screen.getByText('Claude n’a pas pu rédiger le plan. Réessayez.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Demander à Claude' })).toBeTruthy();
  });
});
