// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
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
  window.history.replaceState(null, '', '/?cadre=mac&rubrique=classeur');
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
    expect(screen.getByRole('button', { name: 'Écrire une note' }).hasAttribute('disabled')).toBe(
      false,
    ),
  );
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'introuvable' } });
  expect(screen.getByText('Aucun résultat pour « introuvable »')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Ouvrir Archives' }));
  expect(screen.getByRole('searchbox').getAttribute('value')).toBe('');
  expect(screen.getByRole('button', { name: 'Ouvrir Archives' }).getAttribute('aria-current')).toBe(
    'true',
  );
  fireEvent.click(screen.getByRole('button', { name: /^Ancienne idée fictive/ }));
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
  window.history.replaceState(null, '', `/?cadre=mac&rubrique=classeur&note=${note.id}&cadre=mac`);
  const vue = render(<Autis bibliotheque={b} />);
  await screen.findByText('Modifiée depuis le dernier envoi');
  expect(envoyer).not.toHaveBeenCalled();
  expect(vue.container.querySelector('.autis-mac')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Envoyer la mise à jour' }));
  await waitFor(() => expect(envoyer).toHaveBeenCalledExactlyOnceWith(note.id));
  fireEvent.click(screen.getByRole('button', { name: 'À trier' }));
  expect(screen.getByText('À renvoyer')).toBeTruthy();
});
it('évite de proposer à nouveau l’envoi de la même version et explique une indisponibilité', async () => {
  const { b, note, envoyer } = carnet();
  note.envoi = { etat: 'envoye', empreinte: 'fictive', revision: note.revision };
  window.history.replaceState(null, '', `/?cadre=mac&rubrique=classeur&note=${note.id}`);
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
  window.history.replaceState(null, '', `/?cadre=mac&rubrique=classeur&note=${note.id}`);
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

it('montre la synthèse puis le texte entier, avec toutes les commandes au-dessus', async () => {
  const { b, note } = carnet();
  Object.assign(note, {
    nature: 'session',
    texte: 'Une très longue séance fictive.\n\n'.repeat(400),
    synthese: { etat: 'prete', revision: note.revision, texte: '## Synthèse\n\nIdée fictive.' },
    morceaux: [{ rang: 0, etat: 'pret', texte: '' }],
  });
  b.serveur!.relecture = true;
  window.history.replaceState(null, '', `/?rubrique=classeur&note=${note.id}`);
  render(<Autis bibliotheque={b} />);
  const texte = await screen.findByRole('textbox', { name: 'Texte de la note' });
  const precede = (e: Element) =>
    !!(e.compareDocumentPosition(texte) & Node.DOCUMENT_POSITION_FOLLOWING);
  // Sous un texte de plusieurs écrans, une commande serait introuvable.
  for (const commande of [
    screen.getByRole('button', { name: /^Ranger/ }),
    screen.getByRole('button', { name: 'Copier' }),
    screen.getByRole('button', { name: /au second cerveau/ }),
    screen.getByText(/^Écouter/),
    screen.getByText('Reprendre, relire, exporter'),
    screen.getByRole('region', { name: 'Synthèse' }),
  ])
    expect(precede(commande)).toBe(true);
  expect(screen.getByText('Idée fictive.')).toBeTruthy();
  // Le cadre prend la hauteur de ce reflet : le texte ne défile plus dans une lucarne.
  expect(texte.closest('label')?.dataset.texte).toBe(note.texte);
});

it('ne garde qu’un bouton tant que la synthèse n’existe pas, et rien pendant la capture', async () => {
  const { b, note } = carnet();
  Object.assign(note, { nature: 'session', synthese: undefined });
  b.serveur!.relecture = true;
  window.history.replaceState(null, '', `/?rubrique=classeur&note=${note.id}`);
  const vue = render(<Autis bibliotheque={b} />);
  const synthese = await screen.findByRole('region', { name: 'Synthèse' });
  expect(synthese.textContent).toBe('Générer la synthèse');
  note.capture = { nombre: 1, terminee: false };
  vue.rerender(<Autis bibliotheque={b} />);
  expect(screen.queryByRole('region', { name: 'Synthèse' })).toBeNull();
});
it('cherche dans tous les dossiers depuis n’importe lequel, le dit, et revient au dossier', async () => {
  const { b, note } = carnet();
  const d = 'c7216363-b54c-48af-a312-144c96586684';
  b.dossiers = { revision: 1, dossiers: [{ id: d, nom: 'Projets', parentId: null }] };
  b.notes.set('rangee', { ...note, id: 'rangee', titre: 'Atelier rangé fictif', dossierId: d });
  render(<Autis bibliotheque={b} />);
  await screen.findByRole('button', { name: /^Une idée fictive/ });
  expect(screen.queryByRole('button', { name: /^Atelier rangé fictif/ })).toBeNull();
  const chercher = (value: string) =>
    fireEvent.change(screen.getByRole('searchbox'), { target: { value } });
  chercher('atelier rangé');
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(
    'Résultats dans tous les dossiers',
  );
  expect(screen.getByRole('button', { name: /^Atelier rangé fictif/ }).textContent).toContain(
    'Projets',
  );
  expect(screen.queryByRole('button', { name: 'Trier à la suite' })).toBeNull();
  chercher('ancienne idée');
  fireEvent.click(screen.getByRole('button', { name: 'Voir 1 résultat dans les archives' }));
  expect(screen.getByRole('button', { name: /^Ancienne idée fictive/ })).toBeTruthy();
  chercher('');
  fireEvent.click(screen.getByRole('button', { name: 'Ouvrir À trier' }));
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('À trier');
  expect(screen.queryByRole('button', { name: /^Atelier rangé fictif/ })).toBeNull();
});
it('ouvre la note en touchant son extrait et montre sa durée dans la liste', async () => {
  const { b, note } = carnet();
  note.ecoute = { nombre: 0, secondes: 754 };
  render(<Autis bibliotheque={b} />);
  expect(await screen.findByText(/· 13 min$/)).toBeTruthy();
  fireEvent.click(screen.getByText('Préparer un atelier de démonstration.'));
  expect(screen.getByRole('textbox', { name: 'Titre de la note' })).toBeTruthy();
});
