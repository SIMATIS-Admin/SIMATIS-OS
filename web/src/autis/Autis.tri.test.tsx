// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { Autis } from './Autis.js';
import { BibliothequeAutis } from './bibliotheque.js';
import type { Stockage } from './stockage.js';
import type { Brouillon, Note } from './types.js';

afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
});
const PROJETS = 'c7216363-b54c-48af-a312-144c96586684';

/** Bibliothèque réelle devant un serveur simulé : l’écran, la file et l’annulation sont exercés ensemble. */
function carnet(titres = ['Alpha fictif', 'Bravo fictif', 'Charlie fictif'], cadre = 'mac') {
  window.history.replaceState(null, '', cadre ? `/?cadre=${cadre}` : '/');
  const distantes = new Map<string, Note>(
    titres.map((titre, i) => [
      `n${i}`,
      {
        id: `n${i}`,
        titre,
        texte: `Texte fictif ${i}`,
        revision: 1,
        creeLe: new Date(2026, 11, 20 - i, 9, 30).toISOString(),
        modifieLe: '2026-12-01',
        archive: false,
        termine: true,
        morceaux: [],
        envoi: null,
      },
    ]),
  );
  let dossiers = {
    revision: 1,
    dossiers: [{ id: PROJETS, nom: 'Projets', parentId: null as string | null }],
  };
  const refus = new Set<string>();
  const appel = vi.fn((url: string, options?: RequestInit): Promise<unknown> => {
    if (url === '/etat') return Promise.resolve({ transcription: true, cerveau: true });
    if (url === '/notes') return Promise.resolve([...distantes.values()]);
    if (url === '/dossiers') return Promise.resolve(dossiers);
    const corps = JSON.parse((options?.body as string) ?? '{}') as Record<string, string>;
    const dossier = /^\/dossiers\/(.+)$/.exec(url);
    if (dossier) {
      dossiers = {
        revision: dossiers.revision + 1,
        dossiers: [
          ...dossiers.dossiers,
          { id: dossier[1]!, nom: corps.nom!, parentId: corps.parentId ?? null },
        ],
      };
      return Promise.resolve(dossiers);
    }
    const [, id, action] = /^\/notes\/([^/]+)\/?(.*)$/.exec(url)!;
    if (refus.has(id!)) return Promise.reject(new Error('Refus simulé.'));
    const n = distantes.get(id!)!;
    if (options?.method === 'DELETE') {
      distantes.delete(id!);
      return Promise.resolve({});
    }
    const suivante = {
      ...n,
      ...corps,
      revision: action === 'titre' || !action ? n.revision + 1 : n.revision,
    };
    distantes.set(id!, suivante);
    return Promise.resolve(suivante);
  });
  const stockage: Stockage = {
    notes: () => Promise.resolve([] as Brouillon[]),
    sauver: () => Promise.resolve(),
    audio: () => Promise.resolve([]),
    piece: () => Promise.resolve(),
    retirer: () => Promise.resolve(),
    supprimer: () => Promise.resolve(),
  };
  const b = new BibliothequeAutis(stockage, () => {}, appel as never);
  return {
    b,
    distantes,
    refus,
    perdreDossiers: () => {
      dossiers = { revision: 9, dossiers: [] };
    },
  };
}
const ouvrir = (nom: string) => screen.queryByRole('button', { name: new RegExp(`^${nom}`) });
const clic = (nom: string | RegExp) => fireEvent.click(screen.getByRole('button', { name: nom }));

it('ouvre sur l’accueil, range sans ouvrir la note, passe à la suivante et annule', async () => {
  const { b, distantes } = carnet();
  render(<Autis bibliotheque={b} />);
  await waitFor(() => expect(ouvrir('Alpha fictif')).toBeTruthy());
  expect(screen.getByRole('heading', { level: 1, name: 'À trier' })).toBeTruthy();
  clic('Ranger Alpha fictif');
  fireEvent.click(
    within(screen.getByRole('dialog', { name: 'Ranger «\u00a0Alpha fictif\u00a0»' })).getByRole(
      'button',
      {
        name: 'Projets',
      },
    ),
  );
  await screen.findByText('Rangé dans Projets');
  expect(distantes.get('n0')?.dossierId).toBe(PROJETS);
  await waitFor(() => expect(document.activeElement).toBe(ouvrir('Bravo fictif')));
  expect(ouvrir('Alpha fictif')).toBeNull();
  clic('Annuler');
  await waitFor(() => expect(ouvrir('Alpha fictif')).toBeTruthy());
  expect(distantes.get('n0')?.dossierId ?? null).toBeNull();
  await waitFor(() => expect(document.activeElement).toBe(ouvrir('Alpha fictif')));
  expect(screen.queryByText('Rangé dans Projets')).toBeNull();
});
it('renomme sur la ligne et rend le focus au bouton', async () => {
  const { b, distantes } = carnet();
  render(<Autis bibliotheque={b} />);
  await waitFor(() => expect(ouvrir('Bravo fictif')).toBeTruthy());
  clic('Renommer Bravo fictif');
  const champ = screen.getByRole('textbox', { name: 'Nom de l’enregistrement' });
  fireEvent.change(champ, { target: { value: 'Atelier fictif' } });
  fireEvent.keyDown(champ, { key: 'Enter' });
  await waitFor(() => expect(ouvrir('Atelier fictif')).toBeTruthy());
  expect(distantes.get('n1')?.titre).toBe('Atelier fictif');
  await waitFor(() =>
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Renommer Atelier fictif'),
  );
});
it('archive puis annule, et supprime seulement après confirmation', async () => {
  const { b, distantes } = carnet();
  render(<Autis bibliotheque={b} />);
  await waitFor(() => expect(ouvrir('Charlie fictif')).toBeTruthy());
  clic('Autres actions pour Charlie fictif');
  clic('Archiver');
  await screen.findByText('Archivé');
  expect(distantes.get('n2')?.archive).toBe(true);
  clic('Annuler');
  await waitFor(() => expect(ouvrir('Charlie fictif')).toBeTruthy());
  expect(distantes.get('n2')?.archive).toBe(false);
  clic('Autres actions pour Charlie fictif');
  clic('Supprimer…');
  expect(distantes.has('n2')).toBe(true);
  clic('Supprimer définitivement');
  await screen.findByText('Enregistrement supprimé');
  expect(distantes.has('n2')).toBe(false);
  expect(screen.queryByRole('button', { name: 'Annuler' })).toBeNull();
});
it('crée un dossier depuis la fenêtre et range dedans', async () => {
  const { b, distantes } = carnet();
  render(<Autis bibliotheque={b} />);
  await waitFor(() => expect(ouvrir('Alpha fictif')).toBeTruthy());
  clic('Ranger Alpha fictif');
  fireEvent.change(screen.getByRole('searchbox', { name: 'Chercher un dossier' }), {
    target: { value: 'Bois clair' },
  });
  clic('Créer «\u00a0Bois clair\u00a0» et ranger');
  await screen.findByText('Rangé dans Bois clair');
  expect(distantes.get('n0')?.dossierId).toBeTruthy();
});
it('retrouve la recherche et la ligne au retour de la note', async () => {
  const { b, distantes } = carnet();
  render(<Autis bibliotheque={b} />);
  await waitFor(() => expect(ouvrir('Bravo fictif')).toBeTruthy());
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'bravo' } });
  fireEvent.click(ouvrir('Bravo fictif')!);
  const titre = screen.getByRole<HTMLInputElement>('textbox', { name: 'Titre de la note' });
  fireEvent.focus(titre);
  fireEvent.change(titre, { target: { value: '   ' } });
  fireEvent.blur(titre);
  expect(titre.value).toBe('Bravo fictif');
  fireEvent.change(titre, { target: { value: 'Bravo renommé' } });
  fireEvent.blur(titre);
  await waitFor(() => expect(b.notes.get('n1')?.titre).toBe('Bravo renommé'));
  clic('À trier');
  expect(screen.getByRole<HTMLInputElement>('searchbox').value).toBe('bravo');
  expect(ouvrir('Alpha fictif')).toBeNull();
  expect(document.activeElement).toBe(ouvrir('Bravo renommé'));
  await b.synchroniser();
  expect(distantes.get('n1')?.titre).toBe('Bravo renommé');
});
it('explique pourquoi le rangement est indisponible hors ligne', async () => {
  const { b } = carnet();
  const vue = render(<Autis bibliotheque={b} />);
  await waitFor(() => expect(ouvrir('Alpha fictif')).toBeTruthy());
  b.connecte = false;
  vue.rerender(<Autis bibliotheque={b} />);
  expect(screen.getByText(/Mac mini injoignable/)).toBeTruthy();
  for (const nom of ['Renommer Alpha fictif', 'Ranger Alpha fictif'])
    expect(screen.getByRole('button', { name: nom }).hasAttribute('disabled')).toBe(true);
  expect(ouvrir('Alpha fictif')!.hasAttribute('disabled')).toBe(false);
});
it('affiche le refus du serveur sans perdre l’enregistrement de vue', async () => {
  const { b, refus } = carnet();
  render(<Autis bibliotheque={b} />);
  await waitFor(() => expect(ouvrir('Alpha fictif')).toBeTruthy());
  refus.add('n0');
  clic('Ranger Alpha fictif');
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Projets' }));
  await screen.findByText('Refus simulé.');
  expect(ouvrir('Alpha fictif')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Annuler' })).toBeNull();
});
it('revient à tous les enregistrements si le dossier affiché disparaît', async () => {
  const { b, perdreDossiers } = carnet();
  const vue = render(<Autis bibliotheque={b} />);
  await screen.findByRole('button', { name: 'Ouvrir Projets' });
  clic('Ouvrir Projets');
  expect(screen.getByText('Ce dossier est vide')).toBeTruthy();
  perdreDossiers();
  await b.synchroniser();
  vue.rerender(<Autis bibliotheque={b} />);
  await screen.findByRole('heading', { level: 1, name: 'Tous les enregistrements' });
});
it('garde au téléphone les deux enregistrements et les dossiers au-dessus de la liste', async () => {
  const { b } = carnet(undefined, '');
  render(<Autis bibliotheque={b} />);
  await waitFor(() => expect(ouvrir('Alpha fictif')).toBeTruthy());
  expect(screen.getByRole('button', { name: 'Enregistrer une session' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Dicter une idée' })).toBeTruthy();
  clic('Ouvrir Tous');
  expect(screen.getAllByText(/· À trier$/)).toHaveLength(3);
});
