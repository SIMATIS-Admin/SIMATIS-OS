// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './App.js';
import { AMBIANCE_KEY } from './shell/ambiances.js';

vi.mock('./api.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./api.js')>()),
  fetchInstances: vi.fn().mockResolvedValue([
    { slug: 'demo', nom: 'Démo', type: 'propre', modules: [], phase: null },
    { slug: 'mandat-demo', nom: 'Mandat démo', type: 'mandat', modules: [], phase: null },
  ]),
  fetchFavoris: vi.fn().mockResolvedValue([]),
  fetchCompteurTaches: vi.fn().mockResolvedValue(0),
  fetchCompteurInbox: vi.fn().mockResolvedValue(0),
  fetchCompteurRdv: vi.fn().mockResolvedValue(0),
  fetchDroitTransfert: vi.fn().mockResolvedValue({ autorise: false }),
}));
vi.mock('./shell/Sidebar.js', () => ({ Sidebar: () => null }));
vi.mock('./shell/Console.js', () => ({ Console: () => null }));
vi.mock('./shell/EngagementIA.js', () => ({ EngagementIA: () => null }));
vi.mock('./pages/Portefeuille.js', () => ({ Portefeuille: () => <p>Portefeuille démo</p> }));
vi.mock('./pages/Cockpit.js', () => ({
  Cockpit: () => <div className="cockpit">Cockpit démo</div>,
}));

function naviguer(route: string) {
  act(() => {
    location.hash = route;
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  });
}

describe('ambiance commune à toutes les pages et instances', () => {
  beforeEach(() => {
    localStorage.clear();
    location.hash = '#/demo/portefeuille';
  });
  afterEach(() => {
    cleanup();
    delete document.documentElement.dataset.ambiance;
  });

  it('applique le thème mémorisé lors d’une ouverture directe du Portefeuille', async () => {
    localStorage.setItem(AMBIANCE_KEY, 'mont-blanc-hiver');
    render(<App />);
    expect(await screen.findByLabelText('Ambiance : Mont Blanc Hiver')).toBeTruthy();
    expect(await screen.findByText('Portefeuille démo')).toBeTruthy();
    expect(document.documentElement.dataset.ambiance).toBe('mont-blanc-hiver');
    expect(screen.queryByLabelText('Recherche globale')).toBeNull();
  });

  it('permet de choisir depuis le Portefeuille et conserve le fond en changeant de page et d’instance', async () => {
    render(<App />);
    fireEvent.click(await screen.findByLabelText('Ambiance : Classique'));
    fireEvent.click(screen.getByRole('radio', { name: 'Mont Blanc Été' }));
    naviguer('#/demo/cockpit');
    expect(await screen.findByText('Cockpit démo')).toBeTruthy();
    expect(screen.getByLabelText('Ambiance : Mont Blanc Été')).toBeTruthy();
    expect(document.documentElement.dataset.ambiance).toBe('mont-blanc-ete');
    naviguer('#/mandat-demo/portefeuille');
    expect(await screen.findByText('Portefeuille démo')).toBeTruthy();
    expect(screen.getByLabelText('Ambiance : Mont Blanc Été')).toBeTruthy();
    expect(document.documentElement.dataset.ambiance).toBe('mont-blanc-ete');
  });
});
