// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './App.js';
import { AMBIANCE_KEY } from './shell/ambiances.js';

vi.mock('./api.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./api.js')>()),
  fetchInstances: vi.fn().mockResolvedValue([
    { slug: 'leger', nom: 'Léger', type: 'propre', modules: ['essentiel'], phase: null },
    { slug: 'complet', nom: 'Complet', type: 'mandat', modules: [], phase: null },
  ]),
  fetchFavoris: vi.fn().mockResolvedValue([]),
  fetchCompteurTaches: vi.fn().mockResolvedValue(0),
  fetchCompteurInbox: vi.fn().mockResolvedValue(0),
  fetchCompteurRdv: vi.fn().mockResolvedValue(0),
  fetchDroitTransfert: vi.fn().mockResolvedValue({ autorise: false }),
}));
vi.mock('./shell/Sidebar.js', () => ({ Sidebar: () => null }));
vi.mock('./shell/Console.js', () => ({ Console: () => <p>Console</p> }));
vi.mock('./shell/EngagementIA.js', () => ({ EngagementIA: () => <p>IA</p> }));
vi.mock('./pages/Portefeuille.js', () => ({ Portefeuille: () => <p>Portefeuille démo</p> }));
vi.mock('./pages/Cockpit.js', () => ({ Cockpit: () => <p>Cockpit démo</p> }));

function naviguer(route: string) {
  act(() => {
    location.hash = route;
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  });
}

describe('module essentiel', () => {
  beforeEach(() => {
    localStorage.clear();
    location.hash = '#/leger/cockpit';
  });
  afterEach(() => {
    cleanup();
    delete document.documentElement.dataset.ambiance;
  });

  const absents = () => {
    expect(screen.queryByText('Console')).toBeNull();
    expect(screen.queryByText('IA')).toBeNull();
    expect(screen.queryByLabelText(/^Ambiance/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Pas à pas' })).toBeNull();
  };

  it('masque console, IA, thème et pas à pas', async () => {
    render(<App />);
    expect(await screen.findByText('Cockpit démo')).toBeTruthy();
    absents();
    expect(screen.getByRole('button', { name: 'Ajouter une entrée à « À traiter »' })).toBeTruthy();
    expect(screen.getByLabelText('Recherche globale')).toBeTruthy();
  });

  it('les rend en revenant sur un espace complet', async () => {
    render(<App />);
    await screen.findByText('Cockpit démo');
    naviguer('#/complet/cockpit');
    expect(await screen.findByText('Console')).toBeTruthy();
    expect(screen.getByText('IA')).toBeTruthy();
    expect(screen.getByLabelText(/^Ambiance/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Pas à pas' })).toBeTruthy();
    expect(screen.getByRole('button', { name: "Ajouter une entrée à l'Inbox" })).toBeTruthy();
  });

  it('applique le thème mémorisé sans montrer de sélecteur', async () => {
    localStorage.setItem(AMBIANCE_KEY, 'mont-blanc-hiver');
    render(<App />);
    await screen.findByText('Cockpit démo');
    expect(document.documentElement.dataset.ambiance).toBe('mont-blanc-hiver');
  });

  it('masque aussi le thème sur le Portefeuille', async () => {
    location.hash = '#/leger/portefeuille';
    render(<App />);
    expect(await screen.findByText('Portefeuille démo')).toBeTruthy();
    absents();
  });
});
