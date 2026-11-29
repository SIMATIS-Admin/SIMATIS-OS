// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Plan } from './Plan.js';

type Call = { url: string; method: string; body: unknown };
let calls: Call[] = [];
let vue: Record<string, unknown>;

const plan = {
  cible: 'Dirigeants fictifs',
  objectif: 'Des rendez-vous',
  debut: '2026-12-01',
  fin: '2027-02-28',
  themes: [{ nom: 'Terrain', message: 'Une scène', jour: 1, mois: ['2026-12'] }],
};

beforeEach(() => {
  calls = [];
  vue = { aujourdhui: '2026-12-02', plan, brouillon: null, planEchu: false, enPreparation: false };
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      calls.push({ url, method, body: init?.body ? JSON.parse(init.body as string) : null });
      return Promise.resolve(new Response(JSON.stringify(method === 'GET' ? vue : {})));
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const afficher = async () => {
  render(<Plan slug="moi" />);
  fireEvent.click(await screen.findByRole('button', { name: 'Modifier le plan' }));
};
const envois = () => calls.filter((c) => c.method !== 'GET');
const clic = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

describe('Marketing : écran Plan', () => {
  it('modifie les thèmes et leurs mois, puis enregistre', async () => {
    await afficher();
    fireEvent.change(screen.getByLabelText('Nom du thème 1'), { target: { value: 'Méthode' } });
    fireEvent.change(screen.getByLabelText('Jour du thème 1'), { target: { value: '3' } });
    fireEvent.click(screen.getByLabelText('Thème 1, janvier 2027'));
    clic('Enregistrer le plan');
    await waitFor(() =>
      expect(envois()[0]).toEqual({
        url: '/api/i/moi/marketing/plan',
        method: 'PUT',
        body: {
          ...plan,
          themes: [{ nom: 'Méthode', message: 'Une scène', jour: 3, mois: ['2026-12', '2027-01'] }],
        },
      }),
    );
  });

  it('demande à Claude de revoir le plan', async () => {
    await afficher();
    clic('Revoir le plan avec Claude');
    await waitFor(() => expect(envois()[0]?.body).toEqual({ plan: true }));
  });

  it('montre le brouillon à côté, à adopter ou écarter', async () => {
    vue.brouillon = { ...plan, cible: 'Cible proposée' };
    await afficher();
    const bloc = screen.getByRole('region', { name: 'Plan proposé par Claude' });
    expect(within(bloc).getByText('Cible proposée')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Écarter' })).toBeTruthy();
    clic('Adopter');
    await waitFor(() => expect(envois()[0]?.url).toBe('/api/i/moi/marketing/plan/adopter'));
  });

  it('fait confirmer le premier plan proposé', async () => {
    vue.planARelire = true;
    render(<Plan slug="moi" />);
    fireEvent.click(await screen.findByRole('button', { name: 'C’est bon' }));
    await waitFor(() => expect(envois()[0]).toMatchObject({ method: 'PUT', body: plan }));
  });

  it('signale la période terminée', async () => {
    vue.planEchu = true;
    await afficher();
    expect(screen.getByText('La période est terminée : revoyez le plan.')).toBeTruthy();
  });

  it('se lit comme une page avant toute modification', async () => {
    render(<Plan slug="moi" />);
    expect(await screen.findByText('Dirigeants fictifs')).toBeTruthy();
    expect(
      screen.getByRole('row', { name: /Terrain.*Une scène.*Lundi.*décembre 2026/ }),
    ).toBeTruthy();
    expect(screen.queryByLabelText('Cible')).toBeNull();
    expect(screen.getByText('Du 1er décembre 2026 au 28 février 2027')).toBeTruthy();
  });

  it('propose trois mois à partir du mois courant quand il n’y a pas de plan', async () => {
    vue.plan = null;
    render(<Plan slug="moi" />);
    await screen.findByLabelText('Cible');
    expect(screen.getByLabelText<HTMLInputElement>('Début').value).toBe('2026-12-01');
    expect(screen.getByLabelText<HTMLInputElement>('Fin').value).toBe('2027-02-28');
    expect(screen.getByLabelText('Thème 1, février 2027')).toBeTruthy();
  });
});
