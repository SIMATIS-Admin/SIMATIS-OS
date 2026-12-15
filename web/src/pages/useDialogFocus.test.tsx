// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/react';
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
