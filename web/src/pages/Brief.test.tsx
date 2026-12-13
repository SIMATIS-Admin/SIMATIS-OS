// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Brief as BriefData } from '../api.js';

const api = vi.hoisted(() => ({
  fetchBrief: vi.fn(),
  fetchRadar: vi.fn(),
  fetchCompteurRdv: vi.fn(),
}));
vi.mock('../api.js', () => api);

import { ActiviteRecente, Brief } from './Brief.js';

const compte = (total: number) => ({ email: total, appel: 0, autre: 0, total });
const brief = (retard: number): BriefData => ({
  source: 'natif',
  aFaire: { retard, jour: compte(4) },
  rdv: [],
  rdvEtat: 'ok',
  realisees: {
    veille: { ...compte(0), jour: '2026-11-12' },
    semaine: compte(0),
    mois: compte(0),
    aujourdhui: compte(1),
  },
  rdvTenus: null,
});

describe('Brief', () => {
  afterEach(() => {
    cleanup();
    vi.resetAllMocks();
  });

  it('affiche la tuile « À confirmer » seulement quand des blocs attendent un tri', async () => {
    api.fetchBrief.mockResolvedValue(brief(0));
    api.fetchRadar.mockResolvedValue({ ontRepondu: { total: 0 } });
    api.fetchCompteurRdv.mockResolvedValue(3);
    const { unmount } = render(<Brief slug="simatis" />);
    const tuile = (await screen.findByText('À confirmer')).closest('a')!;
    expect(tuile.textContent).toContain('3');
    expect(tuile.getAttribute('href')).toBe('#/simatis/rendez-vous');
    unmount();
    api.fetchCompteurRdv.mockResolvedValue(0);
    render(<Brief slug="simatis" />);
    expect(await screen.findByText('Tâches du jour')).toBeTruthy();
    expect(screen.queryByText('À confirmer')).toBeNull();
  });

  it('résume la journée en quatre tuiles, sans les détails (rangés dans les onglets)', async () => {
    api.fetchBrief.mockResolvedValue(brief(2));
    api.fetchRadar.mockResolvedValue({ ontRepondu: { total: 3 } });
    api.fetchCompteurRdv.mockResolvedValue(0);
    render(<Brief slug="simatis" />);
    expect(await screen.findByText('Ont répondu')).toBeTruthy();
    const tuile = (nom: string) => screen.getByText(nom).closest('a')!;
    expect(tuile('Ont répondu').textContent).toContain('3');
    expect(tuile('Ont répondu').getAttribute('href')).toBe('#/simatis/radar');
    expect(tuile('En retard').textContent).toContain('2');
    expect(tuile('En retard').classList.contains('alerte')).toBe(true);
    expect(tuile('Tâches du jour').textContent).toContain('4');
    expect(screen.queryByText('Mon activité récente')).toBeNull();
  });

  it("montre l'activité récente sur trois périodes dans son onglet", async () => {
    api.fetchBrief.mockResolvedValue(brief(0));
    render(<ActiviteRecente slug="simatis" />);
    expect(await screen.findByText('Dernier jour ouvré')).toBeTruthy();
    expect(screen.getByText('7 derniers jours')).toBeTruthy();
    expect(screen.getByText('30 derniers jours')).toBeTruthy();
  });

  it('garde les autres tuiles quand le Radar ne répond pas', async () => {
    api.fetchBrief.mockResolvedValue(brief(0));
    api.fetchRadar.mockRejectedValue(new Error('hors ligne'));
    api.fetchCompteurRdv.mockRejectedValue(new Error('hors ligne'));
    render(<Brief slug="simatis" />);
    expect(await screen.findByText('Tâches du jour')).toBeTruthy();
    expect(screen.queryByText('Ont répondu')).toBeNull();
    expect(screen.getByText('En retard').closest('a')!.classList.contains('alerte')).toBe(false);
  });

  it('montre directement le prochain rendez-vous sans répéter le détail de la journée', async () => {
    api.fetchBrief.mockResolvedValue({
      ...brief(2),
      rdv: [
        {
          titre: 'Rendez-vous fictif',
          debut: '2099-11-20T15:00:00Z',
          fin: '2099-11-20T16:00:00Z',
          journee: false,
          lieu: null,
        },
      ],
    });
    api.fetchRadar.mockResolvedValue({ ontRepondu: { total: 0 } });
    api.fetchCompteurRdv.mockResolvedValue(0);
    render(<Brief slug="simatis" />);
    const prochain = await screen.findByRole('region', { name: 'Prochain rendez-vous' });
    expect(prochain.textContent).toContain('Rendez-vous fictif');
    expect(prochain.textContent).not.toMatch(/tâches/);
    expect(screen.queryByText('Rendez-vous et réunions du jour')).toBeNull();
  });
});
