// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EntreeHistoriquePlan, SuiviPlan } from '../../api.js';
import { Suivi } from './Suivi.js';

const api = vi.hoisted(() => ({ fetchSuiviPlan: vi.fn(), fetchHistoriquePlan: vi.fn() }));
vi.mock('../../api.js', () => api);

const suivi = (o: Partial<SuiviPlan> = {}): SuiviPlan => ({
  avancement: { faites: 2, total: 3, pourcentage: 67 },
  retards: [{ ref: '1.1', titre: 'Grille', fin: '2027-03-10', jours: 5 }],
  jalonsManques: [{ libelle: 'Bilan', date: '2027-03-01', jours: 14 }],
  prochainsJalons: [{ libelle: 'Revue', date: '2027-04-01', type: 'revue' }],
  ...o,
});
const entree = (o: Partial<EntreeHistoriquePlan> = {}): EntreeHistoriquePlan => ({
  id: 'h1',
  quand: '2027-03-15T10:30:00Z',
  acteur: 'marc',
  resume: 'Action 1.1 « Grille » : fin 01/02/2027 → 01/03/2027',
  raison: null,
  ...o,
});
const rendre = (statut: 'brouillon' | 'valide' = 'valide') =>
  render(<Suivi slug="demo" id="p1" statut={statut} version="v1" onErreur={vi.fn()} />);

describe('Suivi du plan (écran)', () => {
  beforeEach(() => {
    api.fetchSuiviPlan.mockResolvedValue(suivi());
    api.fetchHistoriquePlan.mockResolvedValue([entree()]);
  });
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("montre l'avancement, les retards avec leurs jours, les jalons manqués et à venir", async () => {
    rendre();
    expect(await screen.findByText('2 actions faites sur 3 (67 %)')).toBeTruthy();
    expect(screen.getByText(/1\.1 Grille/)).toBeTruthy();
    expect(screen.getByText(/5 jours de retard/)).toBeTruthy();
    expect(screen.getByText(/Bilan/)).toBeTruthy();
    expect(screen.getByText(/14 jours de retard/)).toBeTruthy();
    expect(screen.getByText(/Revue/)).toBeTruthy();
    expect(screen.getByText(/01\/04\/2027/)).toBeTruthy();
  });

  it('dit que rien n’est en retard quand c’est le cas', async () => {
    api.fetchSuiviPlan.mockResolvedValue(
      suivi({ retards: [], jalonsManques: [], prochainsJalons: [] }),
    );
    rendre();
    expect(await screen.findByText('Rien n’est en retard.')).toBeTruthy();
    expect(screen.getByText('Aucun jalon manqué.')).toBeTruthy();
    expect(screen.getByText('Aucun jalon à venir.')).toBeTruthy();
  });

  it('un jour de retard s’écrit au singulier', async () => {
    api.fetchSuiviPlan.mockResolvedValue(
      suivi({ retards: [{ ref: '1.1', titre: 'Grille', fin: '2027-03-14', jours: 1 }] }),
    );
    rendre();
    expect(await screen.findByText(/1 jour de retard/)).toBeTruthy();
  });

  it('l’historique liste les changements, avec la raison quand il y en a une', async () => {
    api.fetchHistoriquePlan.mockResolvedValue([
      entree({
        id: 'h2',
        resume: 'Chantier ajouté : 2 « Ventes »',
        raison: 'Ajoute un chantier ventes',
      }),
      entree(),
    ]);
    rendre();
    expect(await screen.findByText('Chantier ajouté : 2 « Ventes »')).toBeTruthy();
    expect(screen.getByText(/Ajoute un chantier ventes/)).toBeTruthy();
    expect(screen.getByText(/fin 01\/02\/2027 → 01\/03\/2027/)).toBeTruthy();
  });

  it('un brouillon explique que l’historique commence à la validation', async () => {
    api.fetchHistoriquePlan.mockResolvedValue([]);
    rendre('brouillon');
    expect(await screen.findByText(/L’historique commence à la validation du plan/)).toBeTruthy();
  });

  it('un plan validé sans changement le dit', async () => {
    api.fetchHistoriquePlan.mockResolvedValue([]);
    rendre('valide');
    expect(await screen.findByText('Aucune modification pour l’instant.')).toBeTruthy();
  });

  it('relit le suivi quand le plan change (version)', async () => {
    const { rerender } = rendre();
    await waitFor(() => expect(api.fetchSuiviPlan).toHaveBeenCalledTimes(1));
    rerender(<Suivi slug="demo" id="p1" statut="valide" version="v2" onErreur={vi.fn()} />);
    await waitFor(() => expect(api.fetchSuiviPlan).toHaveBeenCalledTimes(2));
  });

  it('signale une erreur de lecture sans casser l’écran', async () => {
    api.fetchSuiviPlan.mockRejectedValue(new Error('Lecture impossible'));
    const onErreur = vi.fn();
    render(<Suivi slug="demo" id="p1" statut="valide" version="v1" onErreur={onErreur} />);
    await waitFor(() => expect(onErreur).toHaveBeenCalledWith('Lecture impossible'));
  });
});
