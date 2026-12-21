// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ChampNom } from './ChampNom.js';
import { ChoisirDossier } from './ChoisirDossier.js';
import type { BibliothequeAutis } from './bibliotheque.js';

afterEach(cleanup);

const champ = () => screen.getByRole<HTMLInputElement>('textbox', { name: 'Nom' });
function nommer(enregistrer = vi.fn().mockResolvedValue(undefined)) {
  const fermer = vi.fn();
  const vue = render(
    <ChampNom
      etiquette="Nom"
      initial="Session fictive"
      enregistrer={enregistrer}
      fermer={fermer}
    />,
  );
  return { enregistrer, fermer, vue };
}
it('sélectionne le nom, puis l’enregistre avec Entrée', async () => {
  const { enregistrer, fermer } = nommer();
  expect(document.activeElement).toBe(champ());
  expect(champ().selectionEnd).toBe('Session fictive'.length);
  fireEvent.change(champ(), { target: { value: '  Atelier fictif ' } });
  fireEvent.keyDown(champ(), { key: 'Enter' });
  fireEvent.blur(champ());
  await waitFor(() => expect(fermer).toHaveBeenCalledExactlyOnceWith(true));
  expect(enregistrer).toHaveBeenCalledExactlyOnceWith('Atelier fictif');
});
it('annule avec Échap et ne garde jamais un nom vide', async () => {
  const premier = nommer();
  fireEvent.change(champ(), { target: { value: 'Autre' } });
  fireEvent.keyDown(champ(), { key: 'Escape' });
  fireEvent.blur(champ());
  expect(premier.fermer).toHaveBeenCalledExactlyOnceWith(true);
  expect(premier.enregistrer).not.toHaveBeenCalled();
  cleanup();
  const second = nommer();
  fireEvent.change(champ(), { target: { value: '   ' } });
  fireEvent.blur(champ());
  await waitFor(() => expect(second.fermer).toHaveBeenCalledWith(false));
  expect(second.enregistrer).not.toHaveBeenCalled();
});
it('garde la saisie et explique un échec, même si la liste se rafraîchit', async () => {
  const enregistrer = vi.fn().mockRejectedValue(new Error('Reconnectez cet appareil.'));
  const { fermer, vue } = nommer(enregistrer);
  fireEvent.change(champ(), { target: { value: 'Nom à garder' } });
  vue.rerender(
    <ChampNom
      etiquette="Nom"
      initial="Venu d’ailleurs"
      enregistrer={enregistrer}
      fermer={fermer}
    />,
  );
  fireEvent.keyDown(champ(), { key: 'Enter' });
  expect((await screen.findByRole('alert')).textContent).toContain('Reconnectez cet appareil.');
  expect(champ().value).toBe('Nom à garder');
  expect(fermer).not.toHaveBeenCalled();
  fireEvent.keyDown(champ(), { key: 'Enter' });
  await waitFor(() => expect(enregistrer).toHaveBeenCalledTimes(2));
});

const clicCreer = () => fireEvent.click(screen.getByRole('button', { name: /^Créer/ }));
function choix(actuel?: string | null) {
  const modifierDossier = vi.fn().mockResolvedValue(undefined);
  const b = {
    nomAccueil: 'À trier',
    connecte: true,
    notes: new Map([
      ['n', { id: 'n', dossierId: 'd2', modifieLe: '2026-12-02' }],
      ['m', { id: 'm', dossierId: 'd1', modifieLe: '2026-12-01' }],
    ]),
    dossiers: {
      revision: 1,
      dossiers: [
        { id: 'd1', nom: 'Projets', parentId: null },
        { id: 'd2', nom: 'Éclairage', parentId: 'd1' },
        { id: 'd3', nom: 'Personnel', parentId: null },
      ],
    },
    modifierDossier,
  } as unknown as BibliothequeAutis;
  const choisir = vi.fn();
  const fermer = vi.fn();
  render(<ChoisirDossier b={b} titre="Ranger" actuel={actuel} fermer={fermer} choisir={choisir} />);
  return { choisir, modifierDossier, fermer };
}
it('propose d’abord les dossiers récents et désactive l’emplacement actuel', () => {
  const { choisir } = choix(null);
  const noms = screen
    .getAllByRole('button')
    .map((x) => x.textContent)
    .filter(Boolean);
  expect(noms).toEqual([
    'Projets / Éclairage',
    'Projets',
    'À trierActuel',
    'Personnel',
    'Nouveau dossier',
  ]);
  expect(screen.getByRole('button', { name: /À trier/ }).hasAttribute('disabled')).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Personnel' }));
  expect(choisir).toHaveBeenCalledWith('d3');
});
it('cherche sans accents et range au premier résultat avec Entrée', () => {
  const { choisir } = choix();
  const recherche = screen.getByRole('searchbox', { name: 'Chercher un dossier' });
  fireEvent.change(recherche, { target: { value: 'eclai' } });
  expect(screen.queryByRole('button', { name: 'Personnel' })).toBeNull();
  fireEvent.keyDown(recherche, { key: 'Enter' });
  expect(choisir).toHaveBeenCalledWith('d2');
});
it('crée un dossier puis range dedans, et garde le nom si la création échoue', async () => {
  const { choisir, modifierDossier } = choix();
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Atelier fictif' } });
  modifierDossier.mockRejectedValueOnce(new Error('Ce nom existe déjà.'));
  fireEvent.click(
    screen.getByRole('button', { name: 'Créer «\u00a0Atelier fictif\u00a0» et ranger' }),
  );
  expect((await screen.findByRole('alert')).textContent).toBe('Ce nom existe déjà.');
  expect(choisir).not.toHaveBeenCalled();
  fireEvent.click(
    screen.getByRole('button', { name: 'Créer «\u00a0Atelier fictif\u00a0» et ranger' }),
  );
  await waitFor(() => expect(choisir).toHaveBeenCalledOnce());
  const [id, nom, parent] = modifierDossier.mock.calls[1] as [string, string, string | null];
  expect([nom, parent]).toEqual(['Atelier fictif', null]);
  expect(choisir).toHaveBeenCalledWith(id);
});
it('attend la fin de la création avant de se fermer', async () => {
  const { choisir, modifierDossier, fermer } = choix();
  let creer!: () => void;
  modifierDossier.mockReturnValueOnce(
    new Promise<void>((resolve) => {
      creer = resolve;
    }),
  );
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Lent' } });
  clicCreer();
  fireEvent.click(screen.getByRole('button', { name: 'Fermer' }));
  expect(fermer).not.toHaveBeenCalled();
  creer();
  await waitFor(() => expect(choisir).toHaveBeenCalledOnce());
});
it('ne ferme le champ qu’une fois le clic terminé, pour que la liste ne bouge pas dessous', async () => {
  const { fermer } = nommer();
  fireEvent.pointerDown(document.body);
  fireEvent.blur(champ());
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(fermer).not.toHaveBeenCalled();
  fireEvent.pointerUp(document.body);
  await waitFor(() => expect(fermer).toHaveBeenCalledExactlyOnceWith(false));
});
