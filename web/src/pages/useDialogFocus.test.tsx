// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { Fenetre } from './Fenetre.js';

afterEach(cleanup);

it('Échap ne ferme que la fenêtre du dessus, ouverte dans une autre ou à côté', () => {
  const dehors = vi.fn();
  const dedans = vi.fn();
  const ecran = (interieure: boolean) => (
    <Fenetre titre="Dehors" onFermer={dehors}>
      {interieure && (
        <Fenetre titre="Dedans" onFermer={dedans}>
          contenu
        </Fenetre>
      )}
    </Fenetre>
  );
  const { rerender } = render(ecran(false));
  rerender(ecran(true));
  fireEvent.keyDown(document, { key: 'Escape' });
  expect(dedans).toHaveBeenCalledTimes(1);
  expect(dehors).not.toHaveBeenCalled();
  rerender(ecran(false));
  fireEvent.keyDown(document, { key: 'Escape' });
  expect(dehors).toHaveBeenCalledTimes(1);
});

it('le champ désigné reçoit le clavier, qui revient ensuite d’où il venait', () => {
  const ecran = (ouverte: boolean) => (
    <>
      <button>Ouvrir</button>
      {ouverte && (
        <Fenetre titre="Saisie" onFermer={vi.fn()}>
          <input aria-label="Titre" autoFocus />
        </Fenetre>
      )}
    </>
  );
  const { rerender } = render(ecran(false));
  const bouton = screen.getByRole('button', { name: 'Ouvrir' });
  bouton.focus();
  rerender(ecran(true));
  expect(document.activeElement).toBe(screen.getByLabelText('Titre'));
  rerender(ecran(false));
  expect(document.activeElement).toBe(bouton);
});
