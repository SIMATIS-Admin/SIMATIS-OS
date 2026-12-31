// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReservationReponse } from '../../api.js';
import { PageReservation } from './PageReservation.js';

const ETEINTE = {
  possible: true,
  active: false,
  publieLe: null,
  nombre: 0,
  empeche: null,
  erreur: null,
} as const;

describe('Paramètres > Connexions > Page de rendez-vous du site', () => {
  let page: ReservationReponse;
  let envois: unknown[];
  let refus: string | null;
  beforeEach(() => {
    [page, envois, refus] = [ETEINTE, [], null];
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string, init?: { method?: string; body?: string }) => {
        expect(url).toBe('/api/i/pilote/reservation');
        if (init?.method === 'PUT') {
          if (refus) return Promise.resolve(Response.json({ error: refus }, { status: 400 }));
          const corps = JSON.parse(init.body!) as { active: boolean };
          envois.push(corps);
          page = { ...(page as typeof ETEINTE), ...corps };
        }
        return Promise.resolve(Response.json(page));
      }),
    );
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });
  const montrer = () => render(<PageReservation slug="pilote" />);
  const interrupteur = () =>
    screen.findByRole<HTMLInputElement>('checkbox', { name: /Proposer mes heures libres/ });

  it('un espace sans page de rendez-vous ne montre rien', async () => {
    page = { possible: false };
    const { container } = montrer();
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    expect(container.textContent).toBe('');
  });

  it('s’allume, et dit que les heures arrivent', async () => {
    montrer();
    expect((await interrupteur()).checked).toBe(false);
    expect(screen.getByRole('status').textContent).toContain('Éteinte');
    fireEvent.click(await interrupteur());
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('Allumée'));
    expect(envois).toEqual([{ active: true }]);
    expect((await interrupteur()).checked).toBe(true);
  });

  it('dit combien d’heures sont proposées, pourquoi il n’y en a aucune, et la panne du site', async () => {
    const publiee = { ...ETEINTE, active: true, publieLe: new Date().toISOString() };
    page = { ...publiee, nombre: 42 };
    montrer();
    expect((await screen.findByRole('status')).textContent).toBe(
      "42 heures proposées, mises à jour à l'instant.",
    );
    cleanup();
    page = { ...publiee, empeche: 'Aucune boîte mail n’est branchée.', erreur: 'Site muet.' };
    montrer();
    expect(await screen.findByText(/aucune heure pour l’instant\. Aucune boîte mail/)).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toBe('Site muet.');
  });

  it('un refus laisse l’interrupteur où il était', async () => {
    refus = 'Refus fictif.';
    montrer();
    fireEvent.click(await interrupteur());
    expect((await screen.findByRole('alert')).textContent).toBe('Refus fictif.');
    expect((await interrupteur()).checked).toBe(false);
  });
});
