// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Ambiance } from './Ambiance.js';
import { AMBIANCE_KEY } from './ambiances.js';

describe('Ambiance', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => {
    cleanup();
    delete document.documentElement.dataset.ambiance;
    vi.restoreAllMocks();
  });

  const ouvrir = () => {
    const bouton = screen.getByLabelText(/^Ambiance :/);
    fireEvent.click(bouton);
    return bouton;
  };

  it('propose les quatre thèmes dans un menu fermé par défaut', () => {
    render(<Ambiance />);
    expect(document.querySelector('details')?.open).toBe(false);
    ouvrir();
    expect(screen.getAllByRole('radio').map((radio) => radio.getAttribute('value'))).toEqual([
      'classique',
      'vice-sunset',
      'mont-blanc-hiver',
      'mont-blanc-ete',
    ]);
    expect(document.documentElement.dataset.ambiance).toBe('classique');
  });

  it('applique, mémorise et restaure le choix ; ferme le menu et rend le focus', () => {
    const { unmount } = render(<Ambiance />);
    const bouton = ouvrir();
    fireEvent.click(screen.getByRole('radio', { name: 'Mont Blanc Été' }));
    expect(document.documentElement.dataset.ambiance).toBe('mont-blanc-ete');
    expect(localStorage.getItem(AMBIANCE_KEY)).toBe('mont-blanc-ete');
    expect(document.querySelector('details')?.open).toBe(false);
    expect(document.activeElement).toBe(bouton);
    unmount();
    render(<Ambiance />);
    expect(screen.getByLabelText('Ambiance : Mont Blanc Été')).toBeTruthy();
    ouvrir();
    fireEvent.click(screen.getByRole('radio', { name: 'Classique' }));
    expect(document.documentElement.dataset.ambiance).toBe('classique');
  });

  it('ferme avec Échap ou un clic à l’extérieur', () => {
    render(<Ambiance />);
    const bouton = ouvrir();
    fireEvent.keyDown(bouton, { key: 'Escape' });
    expect(document.querySelector('details')?.open).toBe(false);
    expect(document.activeElement).toBe(bouton);
    ouvrir();
    fireEvent.pointerDown(document.body);
    expect(document.querySelector('details')?.open).toBe(false);
  });

  it('reste utilisable sans stockage et ignore une préférence inconnue', () => {
    localStorage.setItem(AMBIANCE_KEY, 'inconnu');
    const { unmount } = render(<Ambiance />);
    expect(document.documentElement.dataset.ambiance).toBe('classique');
    unmount();
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('bloqué');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('bloqué');
    });
    render(<Ambiance />);
    ouvrir();
    fireEvent.click(screen.getByRole('radio', { name: 'Vice Sunset' }));
    expect(document.documentElement.dataset.ambiance).toBe('vice-sunset');
  });

  it('synchronise le thème entre onglets et revient au classique si le stockage est vidé', () => {
    render(<Ambiance />);
    localStorage.setItem(AMBIANCE_KEY, 'mont-blanc-hiver');
    fireEvent(window, new StorageEvent('storage', { key: AMBIANCE_KEY }));
    expect(document.documentElement.dataset.ambiance).toBe('mont-blanc-hiver');
    localStorage.clear();
    fireEvent(window, new StorageEvent('storage', { key: null }));
    expect(document.documentElement.dataset.ambiance).toBe('classique');
  });
});
