// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ConversationScribe } from './conversation.js';
import { ReglagesScribe } from './ReglagesScribe.js';

const { etat, sauverCles } = vi.hoisted(() => ({ etat: vi.fn(), sauverCles: vi.fn() }));
vi.mock('./serveur.js', () => ({ serveurScribe: { etat, sauverCles } }));
const PRET = {
  revision: 0,
  disponibles: { mistral: true, anthropic: true },
  voix: [
    { id: 'voice_3161', nom: 'Baptiste' },
    { id: 'voice_589', nom: 'Lea' },
  ],
  voixDefaut: 'voice_3161',
  cerveau: true,
};
const choisirVoix = vi.fn();
const arreter = vi.fn();
const conversation = () =>
  ({
    voix: 'voice_3161',
    etat: 'lecture',
    avis: '',
    choisirVoix,
    arreter,
  }) as unknown as ConversationScribe;
beforeEach(() => {
  choisirVoix.mockReset().mockResolvedValue(undefined);
  arreter.mockReset();
  sauverCles
    .mockReset()
    .mockResolvedValue({ revision: 1, disponibles: { mistral: true, anthropic: true } });
  etat.mockReset().mockResolvedValue(PRET);
});
afterEach(cleanup);

it('fait entendre la voix dès qu’elle est choisie, et se tait en quittant', async () => {
  const { unmount } = render(<ReglagesScribe conversation={conversation()} />);
  const choix = await screen.findByRole<HTMLSelectElement>('combobox', { name: 'Voix du scribe' });
  expect(choix.selectedOptions[0]!.textContent).toBe('Baptiste');
  fireEvent.change(choix, { target: { value: 'voice_589' } });
  expect(choisirVoix).toHaveBeenCalledWith('voice_589');
  fireEvent.click(screen.getByRole('button', { name: 'Écouter' }));
  expect(choisirVoix).toHaveBeenLastCalledWith('voice_3161');
  unmount();
  expect(arreter).toHaveBeenCalled();
});
it('n’affiche que les pannes de voix, pas les messages de la conversation', async () => {
  const c = conversation();
  c.avis = 'Je ne vous entends plus.';
  const { rerender } = render(<ReglagesScribe conversation={c} />);
  await screen.findByRole('combobox');
  expect(screen.queryByText('Je ne vous entends plus.')).toBeNull();
  c.avis = 'Le crédit Mistral est épuisé.';
  c.panne = true;
  rerender(<ReglagesScribe conversation={c} />);
  expect(screen.getByText('Le crédit Mistral est épuisé.')).toBeTruthy();
});
it('enregistre une clé sans jamais la réafficher', async () => {
  etat.mockResolvedValue({ ...PRET, disponibles: { mistral: false, anthropic: true } });
  render(<ReglagesScribe conversation={conversation()} />);
  const champ = await screen.findByLabelText<HTMLInputElement>(/Clé Mistral/);
  expect(champ.type).toBe('password');
  expect(screen.getByText(/Aucune clé enregistrée/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Enregistrer les clés' }));
  expect(sauverCles).not.toHaveBeenCalled();
  fireEvent.change(champ, { target: { value: ' cle-fictive-mistral-saisie ' } });
  fireEvent.click(screen.getByRole('button', { name: 'Enregistrer les clés' }));
  await waitFor(() => expect(champ.value).toBe(''));
  expect(sauverCles).toHaveBeenCalledWith(0, { mistral: 'cle-fictive-mistral-saisie' });
  expect(screen.getByText('Clés enregistrées sur le serveur.')).toBeTruthy();
  expect(screen.queryByText(/Aucune clé enregistrée/)).toBeNull();
});
