// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { BibliothequeAutis } from './bibliotheque.js';
import { FenetreDossier, PucesDossiers, RangementNotes } from './RangementNotes.js';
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
    titre: 'À trier fictif',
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
it('range une note ou déplace un dossier par glisser-déposer', async () => {
  const b = carnet();
  const deposer = vi.fn();
  const modifier = vi.spyOn(b, 'modifierDossier').mockResolvedValue();
  render(
    <RangementNotes
      b={b}
      lieu=""
      choisir={vi.fn()}
      occupe={false}
      executer={executer}
      deposer={deposer}
      nouveau={vi.fn()}
    />,
  );
  const sousDossier = screen.getByRole('button', { name: 'Ouvrir Visios / Préparation' });
  expect(fireEvent.dragEnter(sousDossier, { dataTransfer: transfert(TYPE_NOTE, N) })).toBe(false);
  fireEvent.drop(sousDossier, { dataTransfer: transfert(TYPE_NOTE, N) });
  expect(deposer).toHaveBeenLastCalledWith(N, B);
  fireEvent.drop(screen.getByRole('button', { name: 'Ouvrir Archives' }), {
    dataTransfer: transfert(TYPE_NOTE, N),
  });
  expect(deposer).toHaveBeenLastCalledWith(N, 'archives');
  fireEvent.drop(screen.getByRole('button', { name: 'Ouvrir Tous' }), {
    dataTransfer: transfert(TYPE_NOTE, N),
  });
  expect(deposer).toHaveBeenCalledTimes(2);
  fireEvent.drop(screen.getByRole('button', { name: 'Ouvrir À trier' }), {
    dataTransfer: transfert(TYPE_DOSSIER, B),
  });
  await waitFor(() => expect(modifier).toHaveBeenCalledWith(B, 'Préparation', null));
  expect(await screen.findByText('Dossier déplacé.')).toBeTruthy();
});
it('replie les sous-dossiers et ne montre au téléphone que ceux du dossier ouvert', () => {
  const b = carnet();
  render(
    <RangementNotes
      b={b}
      lieu=""
      choisir={vi.fn()}
      occupe={false}
      executer={executer}
      deposer={vi.fn()}
      nouveau={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Sous-dossiers de Visios' }));
  expect(screen.queryByRole('button', { name: 'Ouvrir Visios / Préparation' })).toBeNull();
  cleanup();
  const vue = render(<PucesDossiers b={b} lieu="" choisir={vi.fn()} occupe={false} />);
  expect(screen.queryByRole('button', { name: 'Ouvrir Visios / Préparation' })).toBeNull();
  vue.rerender(<PucesDossiers b={b} lieu={A} choisir={vi.fn()} occupe={false} />);
  expect(screen.getByRole('button', { name: 'Ouvrir Visios / Préparation' })).toBeTruthy();
});
it('crée un sous-dossier, garde la saisie après un refus et propose les parents valides', async () => {
  const b = carnet();
  const modifier = vi
    .spyOn(b, 'modifierDossier')
    .mockRejectedValueOnce(new Error('Un dossier porte déjà ce nom à cet endroit.'))
    .mockResolvedValue();
  const fait = vi.fn();
  render(<FenetreDossier b={b} parentInitial={A} fermer={vi.fn()} fait={fait} />);
  const nom = screen.getByRole<HTMLInputElement>('textbox', { name: 'Nom du dossier' });
  fireEvent.change(nom, { target: { value: 'Compte rendu' } });
  fireEvent.click(screen.getByRole('button', { name: 'Créer le dossier' }));
  expect((await screen.findByRole('alert')).textContent).toContain('porte déjà ce nom');
  expect(nom.value).toBe('Compte rendu');
  fireEvent.click(screen.getByRole('button', { name: 'Créer le dossier' }));
  await waitFor(() => expect(fait).toHaveBeenCalledOnce());
  expect(modifier).toHaveBeenLastCalledWith(expect.any(String), 'Compte rendu', A);
  cleanup();
  render(<FenetreDossier b={b} edition={b.dossiers.dossiers[0]} fermer={vi.fn()} fait={fait} />);
  const parent = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Dans le dossier' });
  expect([...parent.options].map((o) => o.value)).toEqual(['']);
  fireEvent.click(screen.getByRole('button', { name: 'Supprimer le dossier vide' }));
  await waitFor(() => expect(modifier).toHaveBeenLastCalledWith(A, 'Visios', null, true));
  expect(fait).toHaveBeenLastCalledWith('tous');
});
it('filtre par sous-dossier, cherche, trie les noms et glisse une ligne', async () => {
  const b = carnet();
  b.notes.set('autre', { ...b.notes.get(N)!, id: 'autre', titre: 'Autre idée', dossierId: B });
  b.notes.set('z', { ...b.notes.get(N)!, id: 'z', titre: 'Zèbre fictif', dossierId: B });
  window.history.replaceState(null, '', '/?cadre=mac&rubrique=classeur');
  render(<Autis bibliotheque={b} />);
  await screen.findByRole('button', { name: /^À trier fictif/ });
  fireEvent.click(screen.getByRole('button', { name: 'Ouvrir Visios / Préparation' }));
  expect(screen.queryByRole('button', { name: /^À trier fictif/ })).toBeNull();
  fireEvent.change(screen.getByRole('combobox', { name: 'Trier par' }), {
    target: { value: 'nom' },
  });
  const lignes = within(screen.getByRole('region', { name: 'Visios / Préparation' })).getAllByRole(
    'listitem',
  );
  expect(lignes[0]?.textContent).toContain('Autre idée');
  const data = transfert(TYPE_NOTE, '');
  fireEvent.dragStart(lignes[0]!, { dataTransfer: data });
  expect(data.setData).toHaveBeenCalledWith(TYPE_NOTE, 'autre');
  fireEvent.change(screen.getByRole('searchbox', { name: 'Rechercher un enregistrement' }), {
    target: { value: 'zebre' },
  });
  expect(screen.queryByRole('button', { name: /^Autre idée/ })).toBeNull();
  expect(screen.getByRole('button', { name: /^Zèbre fictif/ })).toBeTruthy();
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

it('renomme le dossier d’accueil sans proposer sa suppression ni son déplacement', async () => {
  const b = carnet();
  b.notes.clear();
  const modifier = vi.spyOn(b, 'modifierDossier').mockResolvedValue();
  const fait = vi.fn();
  render(
    <FenetreDossier
      b={b}
      edition={{ id: 'accueil', nom: 'À trier', parentId: null }}
      fermer={vi.fn()}
      fait={fait}
    />,
  );
  expect(screen.queryByRole('combobox', { name: 'Dans le dossier' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Supprimer le dossier vide' })).toBeNull();
  fireEvent.change(screen.getByRole('textbox', { name: 'Nom du dossier' }), {
    target: { value: 'Carnet de travail' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
  await waitFor(() => expect(modifier).toHaveBeenCalledWith('accueil', 'Carnet de travail', null));
  await waitFor(() => expect(fait).toHaveBeenCalledWith(''));
});
