// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../messages.js', async (vrai) => ({
  ...(await vrai<typeof import('../../messages.js')>()),
  fetchEtatBoite: vi.fn(),
  fetchColonneMails: vi.fn(),
  fetchPageMails: vi.fn(),
  fetchRedactions: vi.fn(() => Promise.resolve([])),
  classerMails: vi.fn(),
  annulerGeste: vi.fn(),
}));
vi.mock('./Lecture.js', () => ({ Lecture: ({ id }: { id: string }) => <p>Lecture de {id}</p> }));

import {
  annulerGeste,
  classerMails,
  fetchColonneMails,
  fetchEtatBoite,
  fetchPageMails,
  type LigneMail,
  type PageMails,
  type VueMails,
} from '../../messages.js';
import { boiteCopiee, colonneMails, libelleMail, ligneMail } from './essais.js';
import { Mails } from './Mails.js';
import { useBoite } from './useBoite.js';

function Ecran({ vue = 'boite', q = '' }: { vue?: VueMails; q?: string }) {
  const boite = useBoite('demo', true);
  return <Mails slug="demo" vue={vue} q={q} boite={boite} />;
}
const page = (lignes: LigneMail[], plus: Partial<PageMails> = {}): PageMails => ({
  revenues: [],
  aRepondre: [],
  lignes,
  suite: null,
  ...plus,
});
const simple = (texte: string | null | undefined) => (texte ?? '').replaceAll('\u00a0', ' ');
const ligne = (id: string) => document.querySelector<HTMLElement>(`[data-ligne="${id}"]`)!;
const lignes = () =>
  [...document.querySelectorAll<HTMLElement>('[data-ligne]')].map((l) => l.dataset.ligne);
const lien = (id: string) => ligne(id).querySelector<HTMLElement>('a')!;
const bouton = (id: string, nom: string) => within(ligne(id)).getByRole('button', { name: nom });
const boutons = (id: string) =>
  within(ligne(id))
    .getAllByRole('button')
    .map((b) => b.getAttribute('aria-label'));
const cocher = (id: string, o = {}) =>
  fireEvent.click(within(ligne(id)).getByRole('checkbox'), { detail: 1, ...o });
const barre = () => within(document.querySelector<HTMLElement>('.mails-liste .mails-outils')!);
const touche = (key: string, o = {}) =>
  fireEvent.keyDown(document.activeElement ?? document.body, { key, ...o });
const appels = () => vi.mocked(classerMails).mock.calls.map(([, ids, geste]) => [ids, geste]);
const annonce = () =>
  simple(
    screen
      .getAllByRole('status')
      .map((s) => s.textContent)
      .join(' '),
  );

describe('Classer depuis la liste', () => {
  const monter = async (o: { vue?: VueMails; q?: string } = {}) => {
    const rendu = render(<Ecran {...o} />);
    await waitFor(() => expect(lignes().length).toBeGreaterThan(0));
    return rendu;
  };
  beforeEach(() => {
    localStorage.clear();
    location.hash = '#/demo/messages/onglet/mails';
    vi.mocked(fetchEtatBoite).mockReset().mockResolvedValue(boiteCopiee());
    vi.mocked(fetchColonneMails)
      .mockReset()
      .mockResolvedValue(
        colonneMails({
          attente: 2,
          libelles: [
            libelleMail('acme', 'Clients/Acmé', { entreprise: { id: 'e', nom: 'Acmé' } }),
            libelleMail('banque', 'Banque'),
            libelleMail('veille', 'Veille'),
          ],
        }),
      );
    vi.mocked(fetchPageMails)
      .mockReset()
      .mockResolvedValue(page(['a', 'b', 'c', 'd'].map((id) => ligneMail(id))));
    vi.mocked(classerMails)
      .mockReset()
      .mockImplementation((_slug, ids) => Promise.resolve({ lot: 'lot', faits: ids.length }));
    vi.mocked(annulerGeste).mockReset().mockResolvedValue({});
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('archive au survol, l’annonce et l’annule', async () => {
    await monter();
    // La liste relue après le geste ne l'a plus.
    vi.mocked(fetchPageMails).mockResolvedValue(page(['a', 'c', 'd'].map((id) => ligneMail(id))));
    fireEvent.click(bouton('b', 'Archiver'));
    expect(lignes()).toEqual(['a', 'c', 'd']);
    await waitFor(() => expect(annonce()).toContain('Conversation archivée.'));
    expect(appels()).toEqual([[['b'], { geste: 'archiver' }]]);
    vi.mocked(fetchPageMails).mockResolvedValue(
      page(['a', 'b', 'c', 'd'].map((id) => ligneMail(id))),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Annuler' }));
    await waitFor(() => expect(annulerGeste).toHaveBeenCalledWith('demo', 'lot'));
    await waitFor(() => expect(lignes()).toEqual(['a', 'b', 'c', 'd']));
  });

  it('ouvre la conversation au clic sur la ligne, jamais par un bouton', async () => {
    await monter();
    fireEvent.click(bouton('b', 'Archiver'));
    cocher('c');
    expect(location.hash).toBe('#/demo/messages/onglet/mails');
    expect(lien('a').getAttribute('href')).toBe('#/demo/messages/mail/a');
    // Le second clic d'un double-clic tomberait sur la ligne d'après.
    fireEvent.click(bouton('c', 'Archiver'), { detail: 2 });
    expect(appels()).toHaveLength(1);
    await act(() => Promise.resolve());
  });

  it('suit et ne suit plus d’un clic sur l’étoile, sans l’annoncer', async () => {
    await monter();
    fireEvent.click(bouton('a', 'Suivre'));
    expect(bouton('a', 'Ne plus suivre').getAttribute('aria-pressed')).toBe('true');
    await waitFor(() => expect(appels()).toEqual([[['a'], { geste: 'suivre' }]]));
    fireEvent.click(bouton('a', 'Ne plus suivre'));
    await waitFor(() => expect(appels()[1]).toEqual([['a'], { geste: 'ne_plus_suivre' }]));
    expect(screen.queryByRole('button', { name: 'Annuler' })).toBeNull();
  });

  it('classe un choix de plusieurs, avec Maj pour en prendre une suite', async () => {
    await monter();
    cocher('a');
    expect(barre().getByRole('status').textContent).toBe('1 conversation');
    cocher('c', { shiftKey: true });
    expect(barre().getByRole('status').textContent).toBe('3 conversations');
    fireEvent.click(barre().getByRole('button', { name: 'Mettre à la corbeille' }));
    expect(lignes()).toEqual(['d']);
    await waitFor(() => expect(annonce()).toContain('3 conversations mises à la corbeille.'));
    expect(appels()).toEqual([[['a', 'b', 'c'], { geste: 'corbeille' }]]);
    // Plus rien de choisi : la barre redevient celle de la liste.
    expect(barre().queryByRole('button', { name: 'Mettre à la corbeille' })).toBeNull();
  });

  it('choisit tout, puis plus rien', async () => {
    await monter();
    fireEvent.click(barre().getByRole('checkbox', { name: 'Tout sélectionner' }));
    expect(barre().getByRole('status').textContent).toBe('4 conversations');
    fireEvent.click(barre().getByRole('checkbox', { name: 'Tout désélectionner' }));
    expect(barre().queryByRole('button', { name: 'Archiver' })).toBeNull();
    cocher('b');
    touche('Escape');
    expect(barre().queryByRole('button', { name: 'Archiver' })).toBeNull();
  });

  it('obéit aux touches de Gmail, sur la ligne puis sur le choix', async () => {
    await monter();
    // La liste relue tarde : les touches s'enchaînent sans elle.
    vi.mocked(fetchPageMails).mockReturnValue(new Promise(() => undefined));
    lien('a').focus();
    touche('e');
    expect(lignes()).toEqual(['b', 'c', 'd']);
    // Celle qui prend la place est prête pour la touche suivante.
    expect(document.activeElement).toBe(lien('b'));
    touche('#');
    expect(document.activeElement).toBe(lien('c'));
    touche('U', { shiftKey: true });
    expect(ligne('c').className).toContain('non-lu');
    touche('I', { shiftKey: true });
    expect(ligne('c').className).not.toContain('non-lu');
    touche('s');
    touche('x');
    expect(barre().getByRole('status').textContent).toBe('1 conversation');
    touche('!');
    expect(lignes()).toEqual(['d']);
    await waitFor(() =>
      expect(appels().map(([ids, g]) => [ids, (g as { geste: string }).geste])).toEqual([
        [['a'], 'archiver'],
        [['b'], 'corbeille'],
        [['c'], 'non_lu'],
        [['c'], 'lu'],
        [['c'], 'suivre'],
        [['c'], 'spam'],
      ]),
    );
    await waitFor(() => expect(annonce()).toContain('signalée comme indésirable'));
    touche('z');
    await waitFor(() => expect(annulerGeste).toHaveBeenCalled());
  });

  it('obéit aussi quand on vient de cocher une case à la souris', async () => {
    await monter();
    const boite = within(ligne('b')).getByRole('checkbox');
    cocher('b');
    boite.focus();
    touche('e');
    expect(lignes()).toEqual(['a', 'c', 'd']);
    await waitFor(() => expect(appels()).toEqual([[['b'], { geste: 'archiver' }]]));
  });

  it('met en attente depuis le menu, et le dit', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-28T09:00:00Z') });
    await monter();
    lien('a').focus();
    touche('b');
    fireEvent.click(within(ligne('a')).getByRole('button', { name: /^Demain/ }));
    expect(lignes()).toEqual(['b', 'c', 'd']);
    await waitFor(() =>
      expect(annonce()).toContain('Conversation en attente, elle revient demain à 8 h.'),
    );
    expect(appels()).toEqual([[['a'], { geste: 'attente', jusqua: '2026-12-29T07:00:00.000Z' }]]);
  });

  it('range ce qui est revenu en tête, et dit quand revient ce qui attend', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-28T09:00:00Z') });
    vi.mocked(fetchPageMails).mockResolvedValue(
      page([ligneMail('a')], {
        revenues: [ligneMail('r', { attente: '2026-12-28T07:00:00.000Z', enBoite: false })],
        aRepondre: [ligneMail('q')],
      }),
    );
    const { rerender } = await monter();
    expect(
      screen.getAllByRole('heading', { level: 3 }).map((h) => simple(h.textContent).trim()),
    ).toEqual(['De retour 1', 'À répondre 1', 'Le reste']);
    expect(lignes()).toEqual(['r', 'q', 'a']);
    vi.mocked(fetchPageMails).mockResolvedValue(
      page([ligneMail('w', { attente: '2026-12-29T07:00:00.000Z' })]),
    );
    rerender(<Ecran vue="attente" />);
    await waitFor(() => expect(lignes()).toEqual(['w']));
    expect(simple(ligne('w').textContent)).toContain('Revient demain');
    fireEvent.click(bouton('w', 'Remettre dans la boîte de réception'));
    expect(lignes()).toEqual([]);
    expect(await screen.findByText('Rien en attente')).toBeTruthy();
    expect(screen.getByRole('link', { name: /En attente\s*2/ })).toBeTruthy();
  });

  describe('Libellés', () => {
    const ouvrir = () => fireEvent.click(barre().getByRole('button', { name: 'Libellés' }));
    const casier = (nom: string) => screen.getByRole<HTMLInputElement>('checkbox', { name: nom });

    it('pose et retire en une fois, et montre ce qui n’est que sur certaines', async () => {
      vi.mocked(fetchPageMails).mockResolvedValue(
        page([
          ligneMail('a', { libelles: ['acme', 'banque'] }),
          ligneMail('b', { libelles: ['acme'] }),
        ]),
      );
      await monter();
      cocher('a');
      cocher('b');
      ouvrir();
      expect(casier('Clients / Acmé').checked).toBe(true);
      expect(casier('Banque').indeterminate).toBe(true);
      expect(casier('Veille').checked).toBe(false);
      fireEvent.click(casier('Clients / Acmé'));
      fireEvent.click(casier('Banque'));
      fireEvent.click(screen.getByRole('button', { name: 'Appliquer' }));
      await waitFor(() =>
        expect(appels()).toEqual([
          [['a', 'b'], { geste: 'libeller', ajouter: ['banque'], retirer: ['acme'] }],
        ]),
      );
      expect(annonce()).toContain('Libellés changés sur 2 conversations.');
    });

    it('se cherche sans les accents, et Entrée pose le premier trouvé', async () => {
      await monter();
      cocher('a');
      ouvrir();
      const champ = screen.getByRole('searchbox', { name: 'Chercher un libellé' });
      expect(document.activeElement).toBe(champ);
      fireEvent.change(champ, { target: { value: 'acme' } });
      expect(screen.queryByRole('checkbox', { name: 'Veille' })).toBeNull();
      fireEvent.submit(champ.closest('form')!);
      await waitFor(() =>
        expect(appels()).toEqual([[['a'], { geste: 'libeller', ajouter: ['acme'], retirer: [] }]]),
      );
    });

    it('au doigt, attend qu’on cherche pour sortir le clavier, et lui survit', async () => {
      vi.stubGlobal('matchMedia', (q: string) => ({ matches: q === '(hover: none)' }));
      await monter();
      cocher('a');
      ouvrir();
      expect(document.activeElement).toBe(casier('Clients / Acmé'));
      // Le clavier qui s'ouvre puis se ferme déplace la page entière.
      fireEvent.scroll(document);
      fireEvent(window, new Event('resize'));
      expect(screen.getByRole('searchbox', { name: 'Chercher un libellé' })).toBeTruthy();
      fireEvent.scroll(document.querySelector('.mails-defile')!);
      expect(screen.queryByRole('searchbox', { name: 'Chercher un libellé' })).toBeNull();
      vi.unstubAllGlobals();
    });

    it('ne fait rien si rien n’a changé', async () => {
      await monter();
      cocher('a');
      ouvrir();
      fireEvent.click(screen.getByRole('button', { name: 'Appliquer' }));
      expect(appels()).toEqual([]);
      expect(screen.queryByRole('searchbox', { name: 'Chercher un libellé' })).toBeNull();
    });
  });

  it('au doigt, archive à droite et remet à demain à gauche', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-28T09:00:00Z') });
    await monter();
    const glisser = (id: string, dx: number) => {
      const o = { pointerType: 'touch', pointerId: 1, clientY: 10 };
      fireEvent.pointerDown(ligne(id), { ...o, clientX: 200 });
      fireEvent.pointerMove(ligne(id), { ...o, clientX: 200 + dx });
      fireEvent.pointerUp(ligne(id), { ...o, clientX: 200 + dx });
    };
    glisser('a', 120);
    glisser('b', -120);
    expect(lignes()).toEqual(['c', 'd']);
    await waitFor(() =>
      expect(appels()).toEqual([
        [['a'], { geste: 'archiver' }],
        [['b'], { geste: 'attente', jusqua: '2026-12-29T07:00:00.000Z' }],
      ]),
    );
  });

  describe('Sur Gmail', () => {
    beforeEach(() => {
      vi.mocked(fetchEtatBoite).mockResolvedValue(
        boiteCopiee({
          classement: {
            possible: false,
            raison: 'Une boîte Gmail se classe dans Gmail.',
            enAttente: 0,
          },
        }),
      );
    });

    it('ne propose que la mise en attente, et le dit une fois', async () => {
      vi.mocked(fetchPageMails).mockResolvedValue(page([ligneMail('a', { suivi: true })]));
      await monter();
      expect(boutons('a')).toEqual(['Mettre en attente']);
      expect(simple(ligne('a').textContent)).toContain('Suivi');
      expect(screen.getByText(/Archiver, supprimer et classer/)).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: 'Compris' }));
      expect(screen.queryByText(/Archiver, supprimer et classer/)).toBeNull();
      lien('a').focus();
      touche('e');
      touche('#');
      touche('s');
      expect(appels()).toEqual([]);
    });
  });

  it('dit que les écritures sont coupées, ou que des rangements attendent Infomaniak', async () => {
    vi.mocked(fetchEtatBoite).mockResolvedValue(
      boiteCopiee({
        classement: { possible: true, raison: 'Les écritures réelles sont coupées.', enAttente: 0 },
      }),
    );
    const { unmount } = await monter();
    expect(screen.getByText(/Les écritures réelles sont coupées/)).toBeTruthy();
    expect(screen.queryByText(/Archiver, supprimer et classer/)).toBeNull();
    unmount();
    vi.mocked(fetchEtatBoite).mockResolvedValue(
      boiteCopiee({ classement: { possible: true, raison: null, enAttente: 3 } }),
    );
    await monter();
    expect(screen.getByText(/3 mails/)).toBeTruthy();
  });

  it('montre les touches du clavier', async () => {
    await monter();
    touche('?');
    const aide = within(screen.getByRole('dialog', { name: 'Raccourcis du clavier' }));
    expect(aide.getByText('Archiver')).toBeTruthy();
    expect(aide.getByText('Maj+U')).toBeTruthy();
  });
});
