// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { BibliothequeAutis } from './bibliotheque.js';
import { RangementNotes, DeplacerNote } from './RangementNotes.js';
import { Autis } from './Autis.js';
import { TYPE_DOSSIER, TYPE_NOTE } from './dossiers.js';
import type { Stockage } from './stockage.js';
import type { Note } from './types.js';
afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
});
const A = 'c7216363-b54c-48af-a312-144c96586684';
const B = 'd7216363-b54c-48af-a312-144c96586684';
const N = 'e7216363-b54c-48af-a312-144c96586684';
function carnet(notifier = () => {}) {
  const stockage: Stockage = {
    notes: vi.fn().mockResolvedValue([]),
    sauver: vi.fn().mockResolvedValue(undefined),
    audio: vi.fn().mockResolvedValue([]),
    piece: vi.fn().mockResolvedValue(undefined),
    retirer: vi.fn().mockResolvedValue(undefined),
    supprimer: vi.fn().mockResolvedValue(undefined),
  };
  const b = new BibliothequeAutis(stockage, notifier);
  b.connecte = true;
  b.dossiers = {
    revision: 2,
    dossiers: [
      { id: A, nom: 'Visios', parentId: null },
      { id: B, nom: 'Préparation', parentId: A },
    ],
  };
  b.notes.set(N, {
    id: N,
    titre: 'Atelier fictif',
    texte: 'Texte fictif',
    revision: 1,
    creeLe: '2026-12-01',
    modifieLe: '2026-12-01',
    archive: false,
    termine: true,
    morceaux: [],
    envoi: null,
  });
  vi.spyOn(b, 'charger').mockResolvedValue();
  vi.spyOn(b, 'synchroniser').mockResolvedValue();
  return b;
}
const executer = (action: () => Promise<void>) => action();
function transfert(type: string, id: string) {
  return {
    types: [type],
    getData: (t: string) => (t === type ? id : ''),
    setData: vi.fn(),
    effectAllowed: '',
    dropEffect: '',
  };
}
it('déplace un enregistrement et un dossier par glisser-déposer, et annonce le succès', async () => {
  const b = carnet();
  const deplacer = vi.spyOn(b, 'deplacer').mockResolvedValue();
  const modifier = vi.spyOn(b, 'modifierDossier').mockResolvedValue();
  render(
    <RangementNotes
      b={b}
      selection={null}
      choisir={vi.fn()}
      archives={false}
      occupe={false}
      executer={executer}
    />,
  );
  const sousDossier = screen.getByRole('button', { name: 'Ouvrir Visios / Préparation' });
  expect(fireEvent.dragEnter(sousDossier, { dataTransfer: transfert(TYPE_NOTE, N) })).toBe(false);
  fireEvent.dragOver(sousDossier, { dataTransfer: transfert(TYPE_NOTE, N) });
  fireEvent.drop(sousDossier, { dataTransfer: transfert(TYPE_NOTE, N) });
  await waitFor(() => expect(deplacer).toHaveBeenCalledWith(N, B));
  expect(await screen.findByText('Enregistrement déplacé.')).toBeTruthy();
  fireEvent.drop(screen.getByRole('button', { name: /Sans dossier/ }), {
    dataTransfer: transfert(TYPE_DOSSIER, B),
  });
  await waitFor(() => expect(modifier).toHaveBeenCalledWith(B, 'Préparation', null));
});
it('crée un sous-dossier, puis propose les parents valides pour déplacer un dossier', async () => {
  const b = carnet();
  const modifier = vi.spyOn(b, 'modifierDossier').mockResolvedValue();
  render(
    <RangementNotes
      b={b}
      selection={A}
      choisir={vi.fn()}
      archives={false}
      occupe={false}
      executer={executer}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Nouveau dossier' }));
  expect(screen.getByRole<HTMLSelectElement>('combobox', { name: 'Dans le dossier' }).value).toBe(
    A,
  );
  fireEvent.change(screen.getByRole('textbox', { name: 'Nom du dossier' }), {
    target: { value: 'Compte rendu' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Enregistrer le dossier' }));
  await waitFor(() => expect(modifier).toHaveBeenCalledWith(expect.any(String), 'Compte rendu', A));
  fireEvent.click(screen.getByRole('button', { name: 'Gérer Visios' }));
  const parent = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Dans le dossier' });
  expect(parent.value).toBe('');
  expect([...parent.options].map((o) => o.value)).toEqual(['']);
});
it('classe une archive par le sélecteur accessible et désactive le rangement hors ligne', async () => {
  const b = carnet();
  const deplacer = vi.spyOn(b, 'deplacer').mockResolvedValue();
  const note = { ...b.notes.get(N)!, archive: true };
  const vue = render(<DeplacerNote b={b} note={note} occupe={false} executer={executer} />);
  fireEvent.change(screen.getByRole('combobox', { name: 'Déplacer l’enregistrement vers' }), {
    target: { value: B },
  });
  await waitFor(() => expect(deplacer).toHaveBeenCalledWith(N, B));
  b.connecte = false;
  vue.rerender(<DeplacerNote b={b} note={note} occupe={false} executer={executer} />);
  expect(screen.getByRole('combobox').hasAttribute('disabled')).toBe(true);
});
it('filtre par sous-dossier, cherche, trie les titres et crée un transfert de note dans la bibliothèque', async () => {
  const b = carnet();
  b.notes.set('autre', { ...b.notes.get(N)!, id: 'autre', titre: 'Autre idée', dossierId: B });
  b.notes.set('z', { ...b.notes.get(N)!, id: 'z', titre: 'Zèbre fictif', dossierId: B });
  window.history.replaceState(null, '', '/?cadre=mac');
  render(<Autis bibliotheque={b} />);
  await screen.findByRole('button', { name: /Atelier fictif/ });
  fireEvent.click(screen.getByRole('button', { name: 'Ouvrir Visios / Préparation' }));
  expect(screen.queryByRole('button', { name: /Atelier fictif/ })).toBeNull();
  fireEvent.change(screen.getByRole('combobox', { name: 'Trier par' }), {
    target: { value: 'nom' },
  });
  const notes = screen
    .getByRole('navigation', { name: 'Choisir une note' })
    .querySelectorAll('button');
  expect(notes[0]?.textContent).toContain('Autre idée');
  const data = transfert(TYPE_NOTE, '');
  fireEvent.dragStart(notes[0]!, { dataTransfer: data });
  expect(data.setData).toHaveBeenCalledWith(TYPE_NOTE, 'autre');
  fireEvent.change(screen.getByRole('searchbox', { name: 'Rechercher une note' }), {
    target: { value: 'zebre' },
  });
  expect(screen.queryByRole('button', { name: /Autre idée/ })).toBeNull();
  expect(screen.getByRole('button', { name: /Zèbre fictif/ })).toBeTruthy();
});
it('préserve une saisie locale pendant le retour d’un déplacement', async () => {
  let terminer!: (n: Note) => void;
  const retour = new Promise<Note>((resolve) => {
    terminer = resolve;
  });
  const stockage: Stockage = {
    notes: vi.fn().mockResolvedValue([]),
    sauver: vi.fn().mockResolvedValue(undefined),
    audio: vi.fn().mockResolvedValue([]),
    piece: vi.fn().mockResolvedValue(undefined),
    retirer: vi.fn().mockResolvedValue(undefined),
    supprimer: vi.fn().mockResolvedValue(undefined),
  };
  const appel = vi.fn().mockReturnValue(retour);
  const b = new BibliothequeAutis(stockage, () => {}, appel);
  const initial = carnet().notes.get(N)!;
  b.notes.set(N, initial);
  b.connecte = true;
  vi.spyOn(b, 'sauver').mockResolvedValue();
  const deplacement = b.deplacer(N, B);
  await waitFor(() => expect(appel).toHaveBeenCalled());
  b.modifier(N, { titre: 'Saisie récente', texte: 'Texte récent' });
  terminer({ ...initial, dossierId: B });
  await deplacement;
  expect(b.notes.get(N)).toMatchObject({
    titre: 'Saisie récente',
    texte: 'Texte récent',
    local: true,
    dossierId: B,
  });
});
