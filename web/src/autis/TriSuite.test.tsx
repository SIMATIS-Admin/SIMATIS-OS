// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { BibliothequeAutis } from './bibliotheque.js';
import { TriSuite } from './TriSuite.js';
import type { Brouillon } from './types.js';

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});
function carnet(ids: string[]) {
  const notes = new Map<string, Brouillon>(
    ids.map((id) => [
      id,
      {
        id,
        titre: `Prise ${id}`,
        texte: `Texte ${id}`,
        revision: 1,
        creeLe: '2026-12-01T10:00:00Z',
        modifieLe: '2026-12-01',
        archive: false,
        termine: true,
        morceaux: [],
        envoi: null,
      },
    ]),
  );
  const change = (id: string, plus: Partial<Brouillon>) => {
    notes.set(id, { ...notes.get(id)!, ...plus });
    return Promise.resolve();
  };
  const espions = {
    renommer: vi.fn((id: string, titre: string) => change(id, { titre })),
    deplacer: vi.fn((id: string, dossierId: string | null) => change(id, { dossierId })),
    archiver: vi.fn((id: string, archive: boolean) => change(id, { archive })),
  };
  const b = {
    notes,
    connecte: true,
    nomAccueil: 'À trier',
    dossiers: { revision: 1, dossiers: [{ id: 'd1', nom: 'Projets', parentId: null }] },
    ...espions,
  } as unknown as BibliothequeAutis;
  return { b, notes, ...espions };
}
const quitter = vi.fn();
const annulable = vi.fn();
const signaler = vi.fn();
const sorties = () => ({ quitter, annulable, signaler });
const lent = () => {
  let finir!: () => void;
  const attente = new Promise<void>((resolve) => {
    finir = resolve;
  });
  return { attente, finir };
};
const nom = () => screen.getByRole<HTMLInputElement>('textbox', { name: 'Nom' });
// Une commande reste désactivée un instant après l’affichage du résultat : attendre comme une personne.
const clic = async (name: string) => {
  const bouton = screen.getByRole<HTMLButtonElement>('button', { name });
  await waitFor(() => expect(bouton.disabled).toBe(false));
  fireEvent.click(bouton);
};

it('nomme, range et avance en un choix, puis revient avec Annuler', async () => {
  const { b, notes, renommer, deplacer } = carnet(['a', 'b']);
  render(<TriSuite b={b} ids={['a', 'b']} {...sorties()} />);
  expect(screen.getByText('Tri à la suite · 1 sur 2')).toBeTruthy();
  expect(document.activeElement).toBe(nom());
  fireEvent.change(nom(), { target: { value: 'Atelier fictif' } });
  fireEvent.blur(nom());
  await clic('Projets');
  await screen.findByText('Tri à la suite · 2 sur 2');
  expect(renommer).toHaveBeenCalledExactlyOnceWith('a', 'Atelier fictif');
  expect(deplacer).toHaveBeenCalledExactlyOnceWith('a', 'd1');
  expect(nom().value).toBe('Prise b');
  await waitFor(() => expect(document.activeElement).toBe(nom()));
  expect(screen.getByText('Rangé dans Projets')).toBeTruthy();
  await clic('Annuler');
  await screen.findByText('Tri à la suite · 1 sur 2');
  expect(notes.get('a')).toMatchObject({ titre: 'Atelier fictif', dossierId: null });
});
it('dresse le bilan et saute un enregistrement supprimé', async () => {
  const { b, notes } = carnet(['a', 'b', 'c', 'd', 'e']);
  render(<TriSuite b={b} ids={['a', 'b', 'c', 'd', 'e']} {...sorties()} />);
  await clic('Projets');
  await screen.findByText(/2 sur 5/, { selector: 'strong' });
  notes.delete('c');
  await clic('Projets');
  await screen.findByText(/4 sur 5/, { selector: 'strong' });
  await clic('Archiver');
  await screen.findByText(/5 sur 5/, { selector: 'strong' });
  await clic('Passer');
  await screen.findByRole('heading', { name: 'Tri terminé' });
  expect(screen.getByText('2 rangés, 1 archivé, 1 passé.')).toBeTruthy();
  expect(notes.get('d')?.archive).toBe(true);
  await clic('Revenir à la liste');
  expect(quitter).toHaveBeenCalledOnce();
});
it('reste sur l’enregistrement avec la saisie quand le nom ou le rangement échoue', async () => {
  const { b, renommer, deplacer } = carnet(['a', 'b']);
  render(<TriSuite b={b} ids={['a', 'b']} {...sorties()} />);
  renommer.mockRejectedValueOnce(new Error('Nom refusé.'));
  fireEvent.change(nom(), { target: { value: 'À garder' } });
  await clic('Projets');
  await screen.findByText('Nom refusé.');
  expect(deplacer).not.toHaveBeenCalled();
  expect(nom().value).toBe('À garder');
  deplacer.mockRejectedValueOnce(new Error('Dossier refusé.'));
  await clic('Projets');
  await screen.findByText('Dossier refusé.');
  expect(screen.getByText('Tri à la suite · 1 sur 2')).toBeTruthy();
  expect(nom().value).toBe('À garder');
});
it('garde le nom saisi en quittant', async () => {
  const { b, renommer } = carnet(['a']);
  render(<TriSuite b={b} ids={['a']} {...sorties()} />);
  fireEvent.change(nom(), { target: { value: 'Dernier nom' } });
  await clic('Quitter');
  await waitFor(() => expect(quitter).toHaveBeenCalledOnce());
  expect(renommer).toHaveBeenCalledWith('a', 'Dernier nom');
});
it('ne range rien quand Entrée valide le nom, et prépare le choix du dossier', () => {
  const { b, deplacer } = carnet(['a']);
  render(<TriSuite b={b} ids={['a']} {...sorties()} />);
  // Sans cela, WebKit transmet la même frappe au bouton qui reçoit le focus.
  expect(fireEvent.keyDown(nom(), { key: 'Enter' })).toBe(false);
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Projets' }));
  expect(deplacer).not.toHaveBeenCalled();
});
it('ne donne pas à B le nom tapé pour A, supprimé ailleurs, et le dit', async () => {
  const { b, notes, renommer, deplacer } = carnet(['a', 'b']);
  const vue = render(<TriSuite b={b} ids={['a', 'b']} {...sorties()} />);
  fireEvent.change(nom(), { target: { value: 'Nom de A' } });
  await clic('Autre dossier…');
  notes.delete('a');
  vue.rerender(<TriSuite b={b} ids={['a', 'b']} {...sorties()} />);
  await screen.findByText('Tri à la suite · 2 sur 2');
  expect(nom().value).toBe('Prise b');
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.getByText(/supprimé sur un autre appareil/)).toBeTruthy();
  await clic('Projets');
  await waitFor(() => expect(deplacer).toHaveBeenCalledWith('b', 'd1'));
  expect(renommer.mock.calls.filter(([id]) => id === 'b')).toEqual([]);
});
it('saute un enregistrement déjà archivé ou rangé ailleurs', async () => {
  const { b, notes } = carnet(['a', 'b', 'c']);
  render(<TriSuite b={b} ids={['a', 'b', 'c']} {...sorties()} />);
  notes.set('b', { ...notes.get('b')!, archive: true });
  notes.set('c', { ...notes.get('c')!, dossierId: 'd1' });
  await clic('Passer');
  await screen.findByRole('heading', { name: 'Tri terminé' });
  expect(screen.getByText('0 rangé, 0 archivé, 1 passé.')).toBeTruthy();
});
it('enregistre la dernière version du nom quand le serveur est lent', async () => {
  const { b, notes, renommer, deplacer } = carnet(['a', 'b']);
  const { attente, finir } = lent();
  const reel = renommer.getMockImplementation()!;
  renommer.mockImplementationOnce((id, t) => attente.then(() => reel(id, t)));
  render(<TriSuite b={b} ids={['a', 'b']} {...sorties()} />);
  fireEvent.change(nom(), { target: { value: 'Atelier' } });
  fireEvent.blur(nom());
  fireEvent.change(nom(), { target: { value: 'Atelier du nord' } });
  await clic('Projets');
  finir();
  await screen.findByText('Tri à la suite · 2 sur 2');
  expect(notes.get('a')?.titre).toBe('Atelier du nord');
  expect(deplacer).toHaveBeenCalledOnce();
});
it('enregistre le nom si l’écran se ferme autrement, et signale un refus', async () => {
  const { b, renommer } = carnet(['a']);
  renommer.mockRejectedValueOnce(new Error('Refus simulé.'));
  const vue = render(<TriSuite b={b} ids={['a']} {...sorties()} />);
  fireEvent.change(nom(), { target: { value: 'Nom précieux' } });
  vue.unmount();
  await waitFor(() =>
    expect(signaler).toHaveBeenCalledExactlyOnceWith(
      'Le nom «\u00a0Nom précieux\u00a0» n’a pas été enregistré. Refus simulé.',
    ),
  );
});
it('laisse annulable un rangement qui aboutit après la fermeture', async () => {
  const { b, deplacer } = carnet(['a', 'b']);
  const { attente, finir } = lent();
  const reel = deplacer.getMockImplementation()!;
  deplacer.mockImplementationOnce((id, d) => attente.then(() => reel(id, d)));
  const vue = render(<TriSuite b={b} ids={['a', 'b']} {...sorties()} />);
  await clic('Projets');
  await waitFor(() => expect(deplacer).toHaveBeenCalled());
  vue.unmount();
  finir();
  await waitFor(() =>
    expect(annulable).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ texte: 'Rangé dans Projets' }),
    ),
  );
});
it('permet de corriger ou de quitter hors ligne avec un nom non enregistré', async () => {
  const { b, renommer } = carnet(['a']);
  b.connecte = false;
  renommer.mockRejectedValue(new Error('Hors ligne.'));
  render(<TriSuite b={b} ids={['a']} {...sorties()} />);
  expect(nom().disabled).toBe(false);
  fireEvent.change(nom(), { target: { value: 'Nom hors ligne' } });
  await clic('Quitter');
  await screen.findByText('Hors ligne.');
  expect(quitter).not.toHaveBeenCalled();
  await clic('Quitter sans enregistrer le nom');
  expect(quitter).toHaveBeenCalledOnce();
  expect(renommer).toHaveBeenCalledOnce();
});
it('garde un nom refusé quand on annule l’action précédente', async () => {
  const { b, renommer } = carnet(['a', 'b']);
  render(<TriSuite b={b} ids={['a', 'b']} {...sorties()} />);
  await clic('Projets');
  await screen.findByText('Tri à la suite · 2 sur 2');
  renommer.mockRejectedValueOnce(new Error('Nom refusé.'));
  fireEvent.change(nom(), { target: { value: 'Nom de B' } });
  fireEvent.blur(nom());
  await screen.findByText('Nom refusé.');
  await clic('Annuler');
  await screen.findByText('Tri à la suite · 1 sur 2');
  await clic('Passer');
  await screen.findByText('Tri à la suite · 2 sur 2');
  expect(nom().value).toBe('Nom de B');
  fireEvent.blur(nom());
  await waitFor(() => expect(renommer).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(screen.queryByText('Nom refusé.')).toBeNull());
  await clic('Passer');
  await screen.findByText('0 rangé, 0 archivé, 2 passés.');
});
