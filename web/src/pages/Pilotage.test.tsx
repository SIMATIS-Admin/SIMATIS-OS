// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ActiviteRecente } from './Brief.js';

type Call = { url: string; method: string; body: unknown };
let calls: Call[] = [];

const compte = (total = 0) => ({ email: total, appel: 0, autre: 0, total });
const brief = {
  source: 'natif',
  aFaire: { retard: 4, jour: { email: 2, appel: 3, autre: 1, total: 6 } },
  rdv: [
    {
      debut: '2026-10-08T08:00:00Z',
      fin: '2026-10-08T09:00:00Z',
      titre: 'Point Fonderie',
      lieu: 'Rumilly',
      journee: false,
    },
  ],
  rdvEtat: 'ok',
  realisees: {
    veille: { jour: '2026-10-07', ...compte(3) },
    semaine: compte(9),
    mois: compte(30),
    aujourdhui: compte(0),
  },
  rdvTenus: { veille: 1, semaine: 5, mois: 17 },
};
function fakeFetch(url: string, init?: { method?: string; body?: string }) {
  const method = init?.method ?? 'GET';
  calls.push({ url, method, body: init?.body ? (JSON.parse(init.body) as unknown) : undefined });
  const json = (body: unknown) => Promise.resolve(new Response(JSON.stringify(body)));
  // Le Brief lit aussi le Radar pour sa tuile « Ont répondu ».
  return json(url.endsWith('/radar') ? { ontRepondu: { total: 2 } } : brief);
}

describe('pilot screens', () => {
  beforeEach(() => {
    calls = [];
    vi.stubGlobal('fetch', vi.fn(fakeFetch));
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('brief: activity with tasks done and meetings held per period', async () => {
    render(<ActiviteRecente slug="simatis" />);
    await screen.findByText('30 derniers jours');
    const mois = screen.getByText('30 derniers jours').closest('.activ-row');
    expect(mois?.textContent).toMatch(/30.*tâches.*17 RDV tenus/);
    expect(screen.getByText('Dernier jour ouvré').closest('.activ-row')?.textContent).toContain(
      '1 RDV tenu',
    );
  });
});
