// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Brief as BriefData } from '../api.js';

const api = vi.hoisted(() => ({ fetchBrief: vi.fn() }));
vi.mock('../api.js', () => api);

import { ActiviteRecente } from './Brief.js';

const compte = (total: number) => ({ email: total, appel: 0, autre: 0, total });
const brief: BriefData = {
  source: 'natif',
  aFaire: { retard: 0, jour: compte(4) },
  rdv: [],
  rdvEtat: 'ok',
  realisees: {
    veille: { ...compte(0), jour: '2026-11-12' },
    semaine: compte(0),
    mois: compte(0),
    aujourdhui: compte(1),
  },
  rdvTenus: null,
};

describe('Activité récente', () => {
  afterEach(() => {
    cleanup();
    vi.resetAllMocks();
  });

  it("montre l'activité récente sur trois périodes", async () => {
    api.fetchBrief.mockResolvedValue(brief);
    render(<ActiviteRecente slug="simatis" />);
    expect(await screen.findByText('Dernier jour ouvré')).toBeTruthy();
    expect(screen.getByText('7 derniers jours')).toBeTruthy();
    expect(screen.getByText('30 derniers jours')).toBeTruthy();
  });
});
