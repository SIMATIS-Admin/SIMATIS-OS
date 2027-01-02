// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Autis } from './Autis.js';
import { BibliothequeAutis } from './bibliotheque.js';
import type { Stockage } from './stockage.js';

const { etat, ecoutes } = vi.hoisted(() => ({
  etat: vi.fn(),
  ecoutes: [] as { annuler: ReturnType<typeof vi.fn> }[],
}));
vi.mock('./scribe/serveur.js', () => ({
  serveurScribe: { etat, dire: vi.fn(), transcrire: vi.fn(), sauverCles: vi.fn() },
}));
vi.mock('./scribe/voix.js', () => ({
  LecteurVoix: class {
    debloquer = vi.fn();
    couper = vi.fn();
    lire = () => Promise.resolve();
  },
}));
vi.mock('./scribe/ecoute.js', () => ({
  EcouteScribe: class {
    demarrer = () => Promise.resolve();
    resultat = new Promise(() => {});
    terminer = vi.fn();
    annuler = vi.fn();
    niveau = () => 0.5;
    constructor() {
      ecoutes.push(this);
    }
  },
}));
vi.mock('./microphone.js', () => ({
  MicrophoneAutis: class {
    demarrer = () => Promise.resolve();
    arreter = () => Promise.resolve();
    niveau = () => 0.5;
  },
}));
const PRET = {
  revision: 0,
  disponibles: { mistral: true, anthropic: true },
  voix: [{ id: 'voice_3161', nom: 'Baptiste' }],
  voixDefaut: 'voice_3161',
  cerveau: true,
};
const recus: [string, unknown][] = [];
const message = (nom: string) => ({ postMessage: (v: unknown) => void recus.push([nom, v]) });
const recu = (nom: string) => recus.filter(([n]) => n === nom).map(([, v]) => v);
const ordre = (detail: unknown) =>
  act(() => void window.dispatchEvent(new CustomEvent('autis-appli', { detail })));
beforeEach(() => {
  recus.length = 0;
  ecoutes.length = 0;
  localStorage.clear();
  etat.mockReset().mockResolvedValue(PRET);
  window.history.replaceState(null, '', '/?cadre=mac&reglages=appli&rubriques=appli');
  vi.stubGlobal('webkit', {
    messageHandlers: Object.fromEntries(
      ['autisCapture', 'autisDuree', 'autisPret', 'autisRubrique', 'autisScribe'].map((nom) => [
        nom,
        message(nom),
      ]),
    ),
  });
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('hors ligne')));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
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
  vi.spyOn(b, 'debut').mockResolvedValue();
  vi.spyOn(b, 'fin').mockResolvedValue();
  b.connecte = true;
  b.serveur = { transcription: true, cerveau: true };
  return b;
}
const bouton = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name });
const ouvrir = async () => {
  const vue = render(<Autis bibliotheque={carnet()} />);
  await waitFor(() => expect(bouton('Enregistrer').disabled).toBe(false));
  return vue;
};
const enEcoute = () => screen.findByText('Je vous écoute');

it('annonce à l’appli qu’il est prêt, puis chaque changement de rubrique', async () => {
  await ouvrir();
  expect(recu('autisPret')).toEqual([true]);
  // Au départ, c’est l’appli qui choisit : lui imposer une rubrique défairait son choix.
  expect(recu('autisRubrique')).toEqual([]);
  ordre({ ordre: 'rubrique', valeur: 'classeur' });
  expect(screen.getByRole('heading', { level: 1, name: 'À trier' })).toBeTruthy();
  fireEvent(window, new Event('autis-reglages'));
  expect(recu('autisRubrique')).toEqual(['classeur', 'reglages']);
  ordre({ ordre: 'rubrique', valeur: 'classeur' });
  expect(recu('autisRubrique').at(-1)).toBe('classeur');
});
it('laisse la navigation à l’appli qui la propose, et la garde pour la version précédente', async () => {
  const { unmount } = await ouvrir();
  expect(screen.queryByRole('navigation', { name: 'Rubriques' })).toBeNull();
  ordre({ ordre: 'rubrique', valeur: 'scribe' });
  expect(await screen.findByRole('heading', { level: 1, name: 'Le scribe' })).toBeTruthy();
  // Toute la largeur revient à la conversation.
  expect(screen.queryByRole('complementary')).toBeNull();
  unmount();
  window.history.replaceState(null, '', '/?cadre=mac&reglages=appli&rubrique=scribe');
  render(<Autis bibliotheque={carnet()} />);
  expect(screen.getByRole('navigation', { name: 'Rubriques' })).toBeTruthy();
  expect(screen.getByRole('complementary')).toBeTruthy();
});
it('ouvre le scribe et écoute au raccourci du Mac', async () => {
  let repondre!: (v: typeof PRET) => void;
  etat.mockReturnValue(new Promise((r) => (repondre = r)));
  await ouvrir();
  ordre({ ordre: 'parler' });
  expect(await screen.findByRole('heading', { level: 1, name: 'Le scribe' })).toBeTruthy();
  // Le serveur n’a pas encore dit s’il a ses clés.
  expect(ecoutes).toHaveLength(0);
  await act(() => Promise.resolve(repondre(PRET)));
  await enEcoute();
  expect(ecoutes).toHaveLength(1);
  expect(recu('autisScribe').at(-1)).toBe(true);
  fireEvent.click(bouton('Arrêter'));
  expect(recu('autisScribe').at(-1)).toBe(false);
  // Un second appel, la rubrique déjà ouverte.
  ordre({ ordre: 'parler' });
  await waitFor(() => expect(ecoutes).toHaveLength(2));
});
it('n’ouvre pas le micro pour une demande devenue trop ancienne', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  let repondre!: (v: typeof PRET) => void;
  etat.mockReturnValue(new Promise((r) => (repondre = r)));
  await ouvrir();
  ordre({ ordre: 'parler' });
  await act(() => vi.advanceTimersByTimeAsync(11_000));
  await act(() => Promise.resolve(repondre(PRET)));
  await waitFor(() => expect(bouton('Parler').disabled).toBe(false));
  expect(ecoutes).toHaveLength(0);
});
it('oublie la demande en attente quand la fenêtre se ferme ou qu’on va ailleurs', async () => {
  let repondre!: (v: typeof PRET) => void;
  etat.mockReturnValue(new Promise((r) => (repondre = r)));
  await ouvrir();
  ordre({ ordre: 'parler' });
  ordre({ ordre: 'taire' });
  await act(() => Promise.resolve(repondre(PRET)));
  await waitFor(() => expect(bouton('Parler').disabled).toBe(false));
  expect(ecoutes).toHaveLength(0);
  ordre({ ordre: 'rubrique', valeur: 'classeur' });
  etat.mockReturnValue(new Promise((r) => (repondre = r)));
  ordre({ ordre: 'parler' });
  ordre({ ordre: 'rubrique', valeur: 'classeur' });
  ordre({ ordre: 'rubrique', valeur: 'scribe' });
  await act(() => Promise.resolve(repondre(PRET)));
  await waitFor(() => expect(bouton('Parler').disabled).toBe(false));
  expect(ecoutes).toHaveLength(0);
});
it('referme la fenêtre ouverte : elle cacherait de quoi arrêter l’écoute', async () => {
  await ouvrir();
  fireEvent.click(bouton('Nouveau dossier'));
  expect(screen.getByRole('dialog')).toBeTruthy();
  ordre({ ordre: 'parler' });
  await enEcoute();
  expect(screen.queryByRole('dialog')).toBeNull();
});
it('enregistre le nom en cours de saisie avant de changer de rubrique', async () => {
  const b = carnet();
  const renommer = vi.spyOn(b, 'renommer').mockResolvedValue();
  b.notes.set('n0', {
    id: 'n0',
    titre: 'Alpha fictif',
    texte: 'Texte fictif',
    revision: 1,
    creeLe: '2026-12-20T09:30:00.000Z',
    modifieLe: '2026-12-20T09:30:00.000Z',
    archive: false,
    termine: true,
    morceaux: [],
    envoi: null,
  });
  window.history.replaceState(null, '', `${window.location.search}&rubrique=classeur`);
  render(<Autis bibliotheque={b} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Renommer Alpha fictif' }));
  const champ = screen.getByRole('textbox', { name: 'Nom de l’enregistrement' });
  champ.focus();
  fireEvent.change(champ, { target: { value: 'Atelier fictif' } });
  ordre({ ordre: 'parler' });
  await enEcoute();
  expect(renommer).toHaveBeenCalledWith('n0', 'Atelier fictif');
});
it('n’interrompt ni une prise ni une visio au raccourci, et le dit', async () => {
  await ouvrir();
  fireEvent.click(bouton('Enregistrer'));
  await screen.findByRole('button', { name: 'Terminer' });
  ordre({ ordre: 'parler' });
  expect(await screen.findByText(/Terminez l’enregistrement en cours pour parler/)).toBeTruthy();
  expect(bouton('Terminer')).toBeTruthy();
  fireEvent.click(bouton('Terminer'));
  // La demande ne doit pas aboutir plus tard, quand le micro se libère.
  await waitFor(() => expect(bouton('Parler').disabled).toBe(false));
  expect(ecoutes).toHaveLength(0);
  ordre({ ordre: 'visio', valeur: true });
  ordre({ ordre: 'parler' });
  ordre({ ordre: 'visio', valeur: false });
  await waitFor(() => expect(bouton('Parler').disabled).toBe(false));
  expect(ecoutes).toHaveLength(0);
});
it('se tait et rend le micro quand une visio commence', async () => {
  await ouvrir();
  ordre({ ordre: 'parler' });
  await enEcoute();
  ordre({ ordre: 'visio', valeur: true });
  expect(ecoutes[0]!.annuler).toHaveBeenCalled();
  expect(screen.queryByText('Je vous écoute')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Parler' })).toBeNull();
  ordre({ ordre: 'rubrique', valeur: 'enregistrements' });
  expect(bouton('Enregistrer').disabled).toBe(true);
  ordre({ ordre: 'visio', valeur: false });
  expect(bouton('Enregistrer').disabled).toBe(false);
});
it('ne reprend pas une prise pendant une visio', async () => {
  await ouvrir();
  fireEvent.click(bouton('Enregistrer'));
  fireEvent.click(await screen.findByRole('button', { name: 'Pause' }));
  const reprendre = await screen.findByRole('button', { name: 'Reprendre' });
  ordre({ ordre: 'visio', valeur: true });
  fireEvent.click(reprendre);
  expect(
    await screen.findByText('Terminez la visio en cours pour enregistrer dans le carnet.'),
  ).toBeTruthy();
  expect(bouton('Reprendre')).toBeTruthy();
});
it('se tait quand la fenêtre du Mac se ferme', async () => {
  await ouvrir();
  ordre({ ordre: 'parler' });
  await enEcoute();
  ordre({ ordre: 'taire' });
  expect(ecoutes[0]!.annuler).toHaveBeenCalled();
  expect(bouton('Parler')).toBeTruthy();
});
it.each([null, 'scribe', { ordre: 'effacer' }, { ordre: 'rubrique', valeur: 'ailleurs' }])(
  'ignore un ordre inconnu (%j)',
  async (detail) => {
    await ouvrir();
    ordre(detail);
    expect(recu('autisRubrique')).toEqual([]);
    expect(recu('autisPret')).toEqual([true]);
  },
);
