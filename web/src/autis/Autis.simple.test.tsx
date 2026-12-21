// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { Autis } from './Autis.js';
import { BibliothequeAutis } from './bibliotheque.js';
import type { Stockage } from './stockage.js';
const { demarrer, arreter } = vi.hoisted(() => ({
  demarrer: vi.fn().mockResolvedValue(undefined),
  arreter: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('./microphone.js', () => ({
  MicrophoneAutis: class {
    demarrer = demarrer;
    arreter = arreter;
  },
}));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  window.history.replaceState(null, '', '/');
});
function carnet() {
  const stockage: Stockage = {
    notes: vi.fn().mockResolvedValue([]),
    sauver: vi.fn().mockResolvedValue(undefined),
    audio: vi.fn().mockResolvedValue([]),
    piece: vi.fn().mockResolvedValue(undefined),
    retirer: vi.fn().mockResolvedValue(undefined),
    supprimer: vi.fn().mockResolvedValue(undefined),
  };
  const b = new BibliothequeAutis(stockage, () => {});
  vi.spyOn(b, 'charger').mockResolvedValue();
  vi.spyOn(b, 'synchroniser').mockResolvedValue();
  b.connecte = true;
  b.serveur = { transcription: true, cerveau: true, relecture: true };
  return b;
}
it('distingue la session longue de la dictée d’idée', async () => {
  const b = carnet();
  render(<Autis bibliotheque={b} />);
  await waitFor(() =>
    expect(
      screen.getByRole('button', { name: /Enregistrer une session/ }).hasAttribute('disabled'),
    ).toBe(false),
  );
  expect(screen.queryByRole('button', { name: 'Nouvelle note' })).toBeNull();
  expect(screen.queryByText('Ou commencer par écrire')).toBeNull();
  expect(screen.getByRole('button', { name: /Dicter une idée/ })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: /Enregistrer une session/ }));
  await screen.findByRole('button', { name: 'Terminer la session' });
  expect(demarrer).toHaveBeenCalledTimes(1);
  expect([...b.notes.values()][0]?.nature).toBe('session');
  expect(
    screen.getByRole('button', { name: 'Envoyer au second cerveau' }).hasAttribute('disabled'),
  ).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Terminer la session' }));
  await waitFor(() => expect(arreter).toHaveBeenCalled());
});
it('distingue la dictée d’idée et attend une demande explicite pour l’envoyer', async () => {
  const b = carnet();
  const envoyer = vi.spyOn(b, 'envoyer').mockResolvedValue();
  render(<Autis bibliotheque={b} />);
  await waitFor(() =>
    expect(screen.getByRole('button', { name: /Dicter une idée/ }).hasAttribute('disabled')).toBe(
      false,
    ),
  );
  fireEvent.click(screen.getByRole('button', { name: /Dicter une idée/ }));
  await screen.findByRole('button', { name: 'Terminer' });
  expect([...b.notes.values()][0]?.nature).toBe('idee');
  expect(envoyer).not.toHaveBeenCalled();
  expect(
    screen.getByRole('button', { name: 'Envoyer au second cerveau' }).hasAttribute('disabled'),
  ).toBe(true);
});

it('continue en arrière-plan et pendant la navigation, puis termine la session active', async () => {
  const b = carnet();
  const autre = await b.nouvelle('idee');
  b.modifier(autre, { titre: 'Autre idée fictive', texte: 'Autre texte' });
  const fin = vi.spyOn(b, 'fin');
  render(<Autis bibliotheque={b} />);
  await waitFor(() =>
    expect(
      screen.getByRole('button', { name: /Enregistrer une session/ }).hasAttribute('disabled'),
    ).toBe(false),
  );
  fireEvent.click(screen.getByRole('button', { name: /Enregistrer une session/ }));
  await screen.findByRole('button', { name: 'Terminer la session' });
  const actif = [...b.notes.keys()].find((id) => id !== autre)!;
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
  fireEvent(document, new Event('visibilitychange'));
  expect(arreter).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'À trier' }));
  fireEvent.click(screen.getByRole('button', { name: /^Autre idée fictive/ }));
  expect(screen.getByRole('textbox', { name: 'Titre de la note' }).getAttribute('value')).toBe(
    'Autre idée fictive',
  );
  expect(arreter).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Terminer la session' }));
  await waitFor(() => expect(fin).toHaveBeenCalledWith(actif));
  expect(fin).not.toHaveBeenCalledWith(autre);
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
});
it('met en pause et reprend le même enregistrement sans clôturer ni créer de note', async () => {
  const b = carnet();
  const fin = vi.spyOn(b, 'fin');
  render(<Autis bibliotheque={b} />);
  await waitFor(() =>
    expect(
      screen.getByRole('button', { name: /Enregistrer une session/ }).hasAttribute('disabled'),
    ).toBe(false),
  );
  fireEvent.click(screen.getByRole('button', { name: /Enregistrer une session/ }));
  await screen.findByRole('button', { name: 'Pause' });
  fireEvent.click(screen.getByRole('button', { name: 'Pause' }));
  await screen.findByRole('button', { name: 'Reprendre la session' });
  expect(fin).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Reprendre la session' }));
  await screen.findByRole('button', { name: 'Pause' });
  expect(b.notes.size).toBe(1);
  expect(demarrer).toHaveBeenCalledTimes(2);
  fireEvent.click(screen.getByRole('button', { name: 'Terminer la session' }));
  await waitFor(() => expect(fin).toHaveBeenCalledOnce());
});
