// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ConsoleOS } from '../api.js';
import { Console } from './Console.js';

const lignes: ConsoleOS['lignes'] = [
  {
    id: 'j1',
    at: '2026-10-22T08:00:00Z',
    source: 'journal',
    acteur: 'pilote',
    niveau: 'info',
    texte: 'Tâche créée : Appeler',
  },
  {
    id: 'x1:attente0',
    at: '2026-10-22T08:05:00Z',
    source: 'routine',
    acteur: 'routine:inbox',
    niveau: 'attention',
    texte: 'Test de VMA reçu : ACME non rangé',
  },
];
let reponse: ConsoleOS;
let urls: string[];
const limites = {
  actualiseLe: '2026-11-12T13:18:00.000Z',
  fournisseurs: [
    {
      id: 'claude',
      nom: 'Claude',
      etat: 'ok',
      plan: 'Pro',
      fenetre5h: { restant: 72, reinitialiseLe: '2026-11-12T15:00:00.000Z' },
      hebdomadaire: { restant: 28, reinitialiseLe: '2026-11-16T08:00:00.000Z' },
    },
    {
      id: 'chatgpt',
      nom: 'ChatGPT',
      etat: 'ok',
      plan: 'Plus',
      fenetre5h: { restant: 84, reinitialiseLe: '2026-11-12T16:25:00.000Z' },
      hebdomadaire: { restant: 63, reinitialiseLe: '2026-11-14T23:00:00.000Z' },
    },
  ],
};

let limitesRecues: object;

describe('Console (journal en lecture seule)', () => {
  beforeEach(() => {
    reponse = { lignes, enCours: false };
    limitesRecues = limites;
    urls = [];
    localStorage.clear();
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string) => {
        urls.push(url);
        return Promise.resolve(
          new Response(JSON.stringify(url === '/api/limites-ia' ? limitesRecues : reponse)),
        );
      }),
    );
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('is folded on the latest message, and opens on a click to list everything', async () => {
    render(<Console slug="simatis" />);
    expect(await screen.findByText('Test de VMA reçu : ACME non rangé')).toBeTruthy();
    expect(screen.queryByText('Tâche créée : Appeler')).toBeNull();
    expect(urls).toContain('/api/i/simatis/console');
    fireEvent.click(screen.getByLabelText('Déplier la console'));
    expect(await screen.findByText('Tâche créée : Appeler')).toBeTruthy();
    expect(screen.getByRole('log').textContent).toContain('ACME non rangé');
  });

  it('labels each line with what its colour means', async () => {
    render(<Console slug="simatis" />);
    await screen.findByText('Test de VMA reçu : ACME non rangé');
    fireEvent.click(screen.getByLabelText('Déplier la console'));
    const journal = screen.getByRole('log');
    expect(journal.textContent).toContain('INFO');
    expect(journal.textContent).toContain('À VOIR');
  });

  it('shows the IA-ext / IA-int label on consumption lines instead of the level', async () => {
    reponse = {
      lignes: [
        {
          id: 'conso:claude:a',
          at: '2026-10-22T08:10:00Z',
          source: 'conso',
          acteur: 'ia',
          niveau: 'attention',
          etiquette: 'IA-int',
          texte: 'IA-int · Claude · Code · PR #1 · L5 +11,0 % · LH +2,0 %',
        },
      ],
      enCours: false,
    };
    render(<Console slug="simatis" />);
    await screen.findByText(/PR #1/);
    fireEvent.click(screen.getByLabelText('Déplier la console'));
    const journal = screen.getByRole('log');
    expect(journal.textContent).toContain('IA-int');
    expect(journal.textContent).not.toContain('À VOIR');
  });

  it('keeps the 5-hour and weekly limits visible when the log is folded', async () => {
    render(<Console slug="simatis" />);
    await screen.findByText('Test de VMA reçu : ACME non rangé');

    expect(await screen.findByText('Claude')).toBeTruthy();
    expect(screen.queryByText('ChatGPT')).toBeNull();
    expect(screen.getByText('72 %')).toBeTruthy();
    expect(screen.getByText('28 %')).toBeTruthy();
    expect(screen.queryByText('84 %')).toBeNull();
    expect(screen.getAllByText('5 h')).toHaveLength(1);
    expect(screen.getAllByText('Sem.')).toHaveLength(1);
    expect(screen.queryByRole('log')).toBeNull();

    fireEvent.click(screen.getByLabelText('Déplier la console'));
    expect(screen.getByRole('log')).toBeTruthy();
    expect(screen.getByText('Claude')).toBeTruthy();
    expect(screen.getByText('72 % restant')).toBeTruthy();
    expect(screen.getByText('28 % restant')).toBeTruthy();
    expect(screen.queryByText('84 % restant')).toBeNull();
    expect(screen.getAllByText('Fenêtre 5 h')).toHaveLength(1);
    expect(screen.getAllByText('Hebdomadaire')).toHaveLength(1);
    expect(screen.queryByText('Sem.')).toBeNull();
    expect(screen.getAllByText('Test de VMA reçu : ACME non rangé')).toHaveLength(1);

    fireEvent.click(screen.getByLabelText('Actualiser les limites IA'));
    await waitFor(() =>
      expect(urls.filter((url) => url === '/api/limites-ia').length).toBeGreaterThan(1),
    );
  });

  it('says « À connecter » only when Claude is really signed out', async () => {
    const sansMesure = (etat: string) => ({
      actualiseLe: '2026-12-31T17:30:00.000Z',
      fournisseurs: [
        { id: 'claude', nom: 'Claude', etat, plan: null, fenetre5h: null, hebdomadaire: null },
      ],
    });
    limitesRecues = sansMesure('indisponible');
    render(<Console slug="simatis" />);
    expect(await screen.findByText('Mesure indisponible')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('Déplier la console'));
    expect(screen.getByText('Mesure indisponible')).toBeTruthy();
    cleanup();

    localStorage.clear();
    limitesRecues = sansMesure('deconnecte');
    render(<Console slug="simatis" />);
    expect(await screen.findByText('À connecter')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('Déplier la console'));
    expect(screen.getByText('Claude à connecter')).toBeTruthy();
  });

  it('keeps the last measure with its time, and copes with no open 5 h window', async () => {
    limitesRecues = {
      actualiseLe: '2026-12-31T17:30:00.000Z',
      fournisseurs: [
        {
          id: 'claude',
          nom: 'Claude',
          etat: 'ok',
          mesureLe: '2026-12-31T17:10:00.000Z',
          plan: 'Max',
          fenetre5h: { restant: 100, reinitialiseLe: null },
          hebdomadaire: { restant: 42, reinitialiseLe: '2027-01-01T13:00:00.000Z' },
        },
      ],
    };
    render(<Console slug="simatis" />);
    expect(await screen.findByText('100 %')).toBeTruthy();
    expect(screen.getByText('18:10')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('Déplier la console'));
    expect(screen.getByText('100 % restant')).toBeTruthy();
    expect(screen.getByText('Pas de fenêtre en cours')).toBeTruthy();
    expect(screen.getByText(/Màj 18:10/)).toBeTruthy();
  });

  it('shows no time next to a fresh measure', async () => {
    limitesRecues = {
      ...limites,
      fournisseurs: [{ ...limites.fournisseurs[0], mesureLe: limites.actualiseLe }],
    };
    render(<Console slug="simatis" />);
    expect(await screen.findByText('72 %')).toBeTruthy();
    expect(screen.queryByText('14:18')).toBeNull();
  });

  it('folds the log back with a small arrow at its top left', async () => {
    render(<Console slug="simatis" />);
    await screen.findByText('Test de VMA reçu : ACME non rangé');
    fireEvent.click(screen.getByLabelText('Déplier la console'));
    fireEvent.click(screen.getByLabelText('Replier la console'));
    expect(screen.queryByRole('log')).toBeNull();
    expect(localStorage.getItem('console-ouverte')).toBe('0');
  });

  it('squeezes the gauge to the right to widen the log, and remembers it', async () => {
    render(<Console slug="simatis" />);
    await screen.findByText('Test de VMA reçu : ACME non rangé');
    fireEvent.click(screen.getByLabelText('Déplier la console'));
    await screen.findByText('72 % restant');
    fireEvent.click(screen.getByLabelText('Replier les jauges IA'));
    expect(screen.queryByText('72 % restant')).toBeNull();
    expect(screen.getByText('72 %')).toBeTruthy();
    expect(screen.getAllByText('5')).toHaveLength(1);
    expect(screen.getAllByText('H')).toHaveLength(1);
    expect(screen.getByRole('log')).toBeTruthy();
    expect(localStorage.getItem('console-jauges-repliees')).toBe('1');
    fireEvent.click(screen.getByLabelText('Déplier les jauges IA'));
    expect(screen.getByText('72 % restant')).toBeTruthy();
    expect(localStorage.getItem('console-jauges-repliees')).toBe('0');
  });

  it('keeps the squeezed gauges when the console is folded down', async () => {
    localStorage.setItem('console-jauges-repliees', '1');
    render(<Console slug="simatis" />);
    await screen.findByText('Test de VMA reçu : ACME non rangé');
    expect(await screen.findByText('72 %')).toBeTruthy();
    expect(screen.getAllByText('H')).toHaveLength(1);
    expect(screen.queryByText('Sem.')).toBeNull();
    fireEvent.click(screen.getByLabelText('Déplier les jauges IA'));
    expect(await screen.findAllByText('Sem.')).toHaveLength(1);
    expect(localStorage.getItem('console-jauges-repliees')).toBe('0');
  });

  it('empties the display without losing anything, then shows everything again', async () => {
    render(<Console slug="simatis" />);
    await screen.findByText('Test de VMA reçu : ACME non rangé');
    fireEvent.click(screen.getByText('Vider'));
    expect(await screen.findByText('Tout est calme, rien à signaler.')).toBeTruthy();
    expect(localStorage.getItem('console-vide-simatis')).toBe('2026-10-22T08:05:00Z');
    fireEvent.click(screen.getByText('tout réafficher (2)'));
    expect(await screen.findByText('Test de VMA reçu : ACME non rangé')).toBeTruthy();
    expect(localStorage.getItem('console-vide-simatis')).toBeNull();
  });

  it('shows a line that arrives after a clear, and Claude working', async () => {
    reponse = { lignes, enCours: true };
    render(<Console slug="simatis" />);
    await screen.findByText('Test de VMA reçu : ACME non rangé');
    fireEvent.click(screen.getByText('Vider'));
    reponse = {
      lignes: [
        ...lignes,
        {
          id: 'j2',
          at: '2026-10-22T09:00:00Z',
          source: 'journal',
          acteur: 'os',
          niveau: 'info',
          texte: 'Nouveau message',
        },
      ],
      enCours: true,
    };
    fireEvent.click(screen.getByLabelText('Déplier la console'));
    await waitFor(() =>
      expect(urls.filter((url) => url === '/api/i/simatis/console').length).toBeGreaterThan(1),
    );
    await waitFor(() => expect(screen.getByRole('log').textContent).toContain('Nouveau message'));
    expect(screen.getByText(/Claude travaille/)).toBeTruthy();
    expect(screen.queryByText('Tâche créée : Appeler')).toBeNull();
  });

  it('says so when the console cannot be reached', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new Error('hors ligne'))),
    );
    render(<Console slug="simatis" />);
    expect(await screen.findByText('Console injoignable…')).toBeTruthy();
  });
});
