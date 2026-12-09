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
  };
  const b = new BibliothequeAutis(stockage, () => {});
  vi.spyOn(b, 'charger').mockResolvedValue();
  vi.spyOn(b, 'synchroniser').mockResolvedValue();
  b.connecte = true;
  b.serveur = { transcription: true, cerveau: true, relecture: true };
  return b;
}
it('présente seulement les deux entrées vocales et démarre une réunion sans proposer l’envoi à l’Inbox', async () => {
  const b = carnet();
  render(<Autis bibliotheque={b} />);
  await waitFor(() =>
    expect(
      screen.getByRole('button', { name: /Enregistrer une réunion/ }).hasAttribute('disabled'),
    ).toBe(false),
  );
  expect(screen.queryByRole('button', { name: 'Nouvelle note' })).toBeNull();
  expect(screen.queryByText('Ou commencer par écrire')).toBeNull();
  expect(screen.getByRole('button', { name: /Dicter une idée/ })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: /Enregistrer une réunion/ }));
  await screen.findByRole('button', { name: 'Terminer la réunion' });
  expect(demarrer).toHaveBeenCalledTimes(1);
  expect([...b.notes.values()][0]?.nature).toBe('reunion');
  expect(screen.queryByRole('button', { name: 'Envoyer au second cerveau' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Terminer la réunion' }));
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
