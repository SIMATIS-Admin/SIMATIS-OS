// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { Autis } from './Autis.js';
import { BibliothequeAutis } from './bibliotheque.js';
import type { Stockage } from './stockage.js';
import type { Brouillon } from './types.js';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.history.replaceState(null, '', '/');
});
function carnet() {
  window.history.replaceState(null, '', '/?cadre=mac');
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
  const envoyer = vi.spyOn(b, 'envoyer').mockResolvedValue();
  b.connecte = true;
  b.serveur = { transcription: true, cerveau: true };
  const note: Brouillon = {
    id: 'b7216363-b54c-48af-a312-144c96586684',
    titre: 'Une idée fictive',
    texte: 'Préparer un atelier de démonstration.',
    revision: 3,
    creeLe: '2026-12-01T10:00:00Z',
    modifieLe: '2026-12-01T10:00:00Z',
    archive: false,
    termine: true,
    morceaux: [],
    envoi: null,
  };
  b.notes.set(note.id, note);
  b.notes.set('archive', { ...note, id: 'archive', titre: 'Ancienne idée fictive', archive: true });
  return { b, note, envoyer };
}
it('permet de retrouver les archives même après une recherche sans résultat', async () => {
  const { b, envoyer } = carnet();
  render(<Autis bibliotheque={b} />);
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Nouvelle note' }).hasAttribute('disabled')).toBe(
      false,
    ),
  );
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'introuvable' } });
  expect(screen.getByText('Aucune note ne correspond à cette recherche.')).toBeTruthy();
  const dossiers = within(screen.getByRole('navigation', { name: 'Bibliothèque' }));
  fireEvent.click(dossiers.getByRole('button', { name: 'Archives' }));
  expect(screen.getByRole('searchbox').getAttribute('value')).toBe('');
  expect(dossiers.getByRole('button', { name: 'Archives' }).getAttribute('aria-pressed')).toBe(
    'true',
  );
  fireEvent.click(screen.getByRole('button', { name: /Ancienne idée fictive/ }));
  expect(screen.getByRole('textbox', { name: 'Texte de la note' }).hasAttribute('disabled')).toBe(
    true,
  );
  expect(screen.getByRole('button', { name: 'Restaurer' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Envoyer au second cerveau' })).toBeNull();
  expect(envoyer).not.toHaveBeenCalled();
});
it('annonce une correction à renvoyer et attend le clic explicite pour l’envoyer', async () => {
  const { b, note, envoyer } = carnet();
  note.envoi = {
    etat: 'envoye',
    empreinte: 'fictive',
    revision: 2,
    chemin: 'brain/inbox/essai.md',
  };
  window.history.replaceState(null, '', `/?cadre=mac&note=${note.id}&cadre=mac`);
  const vue = render(<Autis bibliotheque={b} />);
  await screen.findByText('Modifiée depuis le dernier envoi');
  expect(screen.getByText('À renvoyer')).toBeTruthy();
  expect(envoyer).not.toHaveBeenCalled();
  expect(vue.container.querySelector('.autis-mac')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Envoyer la mise à jour' }));
  await waitFor(() => expect(envoyer).toHaveBeenCalledExactlyOnceWith(note.id));
});
it('évite de proposer à nouveau l’envoi de la même version et explique une indisponibilité', async () => {
  const { b, note, envoyer } = carnet();
  note.envoi = { etat: 'envoye', empreinte: 'fictive', revision: note.revision };
  window.history.replaceState(null, '', `/?cadre=mac&note=${note.id}`);
  render(<Autis bibliotheque={b} />);
  await screen.findByText('Envoyée au second cerveau');
  expect(
    screen
      .getByRole('button', { name: 'Note déjà envoyée au second cerveau' })
      .hasAttribute('disabled'),
  ).toBe(true);
  expect(envoyer).not.toHaveBeenCalled();
  cleanup();
  note.envoi = null;
  b.serveur!.cerveau = false;
  render(<Autis bibliotheque={b} />);
  expect(screen.getByText(/L’envoi au second cerveau attend sa configuration/)).toBeTruthy();
  expect(
    screen.getByRole('button', { name: 'Envoyer au second cerveau' }).hasAttribute('disabled'),
  ).toBe(true);
});

it('attend la relecture avant de copier ou envoyer et donne accès au texte brut', async () => {
  const { b, note, envoyer } = carnet();
  note.relecture = { etat: 'en_cours', brut: 'Texte avant correction.' };
  b.serveur!.relecture = true;
  window.history.replaceState(null, '', `/?cadre=mac&note=${note.id}`);
  const vue = render(<Autis bibliotheque={b} />);
  await screen.findByText('Relecture IA avec votre vocabulaire…');
  expect(screen.getByRole('button', { name: 'Copier' }).hasAttribute('disabled')).toBe(true);
  expect(
    screen.getByRole('button', { name: 'Envoyer au second cerveau' }).hasAttribute('disabled'),
  ).toBe(true);
  expect(screen.getByRole('textbox', { name: 'Texte de la note' }).hasAttribute('disabled')).toBe(
    true,
  );
  note.relecture = { ...note.relecture, etat: 'corrige' };
  vue.rerender(<Autis bibliotheque={b} />);
  expect(screen.getByText('Voir le texte avant relecture')).toBeTruthy();
  expect(screen.getByText('Texte relu par l’IA avec votre vocabulaire.')).toBeTruthy();
  expect(envoyer).not.toHaveBeenCalled();
});
