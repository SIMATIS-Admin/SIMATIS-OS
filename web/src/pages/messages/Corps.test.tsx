// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CorpsHtml } from './Corps.js';

describe('Hauteur du cadre d’un mail', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  // Un navigateur rappelle l'observateur à chaque changement de taille du contenu.
  const ouvrir = (hauteurDuContenu: (fenetre: number) => number) => {
    let mesurer = () => undefined as void;
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(rappel: () => void) {
          mesurer = rappel;
        }
        observe = () => undefined;
        disconnect = () => undefined;
      },
    );
    render(<CorpsHtml html="<p>Bonjour</p>" integrees={{}} distantes={false} />);
    const cadre = screen.getByTitle<HTMLIFrameElement>('Contenu du mail');
    const { body, documentElement } = cadre.contentDocument!;
    vi.spyOn(body, 'getBoundingClientRect').mockImplementation(
      () => ({ height: hauteurDuContenu(parseFloat(cadre.style.height) || 0) }) as DOMRect,
    );
    fireEvent.load(cadre);
    return { cadre, defile: () => documentElement.style.overflowY, mesurer: () => mesurer() };
  };

  it('suit la hauteur du mail', () => {
    let hauteur = 300;
    const { cadre, defile, mesurer } = ouvrir(() => hauteur);
    expect(cadre.style.height).toBe('300px');
    // Une image vient de s'afficher.
    hauteur = 700;
    mesurer();
    expect(cadre.style.height).toBe('700px');
    expect(defile()).toBe('hidden');
  });

  it('ne grandit pas sans fin quand le mail se règle sur la hauteur de la fenêtre', () => {
    const { cadre, defile, mesurer } = ouvrir((fenetre) => Math.max(400, fenetre) + 32);
    for (let i = 0; i < 20; i += 1) mesurer();
    expect(cadre.style.height).toBe('432px');
    // Ce qui dépasse reste lisible en faisant défiler le mail.
    expect(defile()).toBe('auto');
  });
});
