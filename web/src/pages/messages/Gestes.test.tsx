// @vitest-environment jsdom
import {
  act,
  cleanup,
  createEvent,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../messages.js', async (vrai) => ({
  ...(await vrai<typeof import('../../messages.js')>()),
  fetchEtatBoite: vi.fn(),
  fetchColonneMails: vi.fn(),
  fetchPageMails: vi.fn(),
  fetchRedactions: vi.fn(() => Promise.resolve([])),
  classerMails: vi.fn(),
  annulerGeste: vi.fn(),
  creerLibelle: vi.fn(),
  creerFiltre: vi.fn(),
  essayerFiltre: vi.fn(() => Promise.resolve({ conversations: 2 })),
  fetchFiltres: vi.fn(() => Promise.resolve([])),
}));
vi.mock('./Lecture.js', () => ({
  Lecture: ({ id, onFiltrer }: { id: string; onFiltrer: (de: string) => void }) => (
    <button type="button" onClick={() => onFiltrer('paul@acme.example')}>
      Lecture de {id}
    </button>
  ),
}));

import { ApiError } from '../../api.js';
import {
  annulerGeste,
  classerMails,
  creerFiltre,
  creerLibelle,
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

type Vue = { vue?: VueMails; q?: string; conversation?: string };
function Ecran({ vue = 'boite', q = '', conversation }: Vue) {
  const boite = useBoite('demo', true);
  return (
    <Mails slug="demo" vue={vue} q={q} boite={boite} {...(conversation ? { conversation } : {})} />
  );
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
  const monter = async (o: Vue = {}) => {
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
    vi.mocked(creerLibelle).mockReset();
    vi.mocked(creerFiltre).mockReset();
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

  it('rend le choix quand le serveur refuse', async () => {
    await monter();
    cocher('a');
    cocher('b');
    vi.mocked(classerMails).mockRejectedValueOnce(new ApiError('Refusé.', 500, {}));
    fireEvent.click(barre().getByRole('button', { name: 'Archiver' }));
    await waitFor(() =>
      expect(
        ['a', 'b'].map((id) => within(ligne(id)).getByRole<HTMLInputElement>('checkbox').checked),
      ).toEqual([true, true]),
    );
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

  describe('Glisser vers un dossier', () => {
    const transfert = () => ({ setData: vi.fn(), setDragImage: vi.fn(), effectAllowed: '' });
    const dossier = (nom: RegExp) => screen.getByRole('link', { name: nom });
    const saisir = (id: string) => {
      fireEvent.pointerDown(lien(id), { pointerType: 'mouse' });
      return fireEvent.dragStart(ligne(id), { dataTransfer: transfert() });
    };
    // Rend false quand le dossier accepte : le navigateur attend qu'on l'empêche de refuser.
    const survoler = (nom: RegExp) =>
      fireEvent.dragOver(dossier(nom), { dataTransfer: { dropEffect: 'none' } });
    const lacher = (nom: RegExp) => {
      survoler(nom);
      fireEvent.drop(dossier(nom), { dataTransfer: {} });
      fireEvent.dragEnd(document.body);
    };

    it('range la conversation dans le libellé, la sort de la boîte, le dit et l’annule', async () => {
      await monter();
      saisir('b');
      expect(survoler(/^Banque/)).toBe(false);
      expect(dossier(/^Banque/).className).toContain('survol');
      lacher(/^Banque/);
      expect(lignes()).toEqual(['a', 'c', 'd']);
      await waitFor(() =>
        expect(appels()).toEqual([
          [['b'], { geste: 'libeller', ajouter: ['banque'], retirer: [], horsBoite: true }],
        ]),
      );
      await waitFor(() => expect(annonce()).toContain('Conversation rangée dans « Banque ».'));
      fireEvent.click(screen.getByRole('button', { name: 'Annuler' }));
      await waitFor(() => expect(annulerGeste).toHaveBeenCalledWith('demo', 'lot'));
    });

    it('emporte tout le choix si la ligne en fait partie, sinon elle seule', async () => {
      await monter();
      cocher('a');
      cocher('c');
      saisir('b');
      lacher(/^Veille/);
      saisir('c');
      lacher(/^Acmé/);
      await waitFor(() => expect(appels().map(([ids]) => ids)).toEqual([['b'], ['a', 'c']]));
      expect(barre().queryByText(/conversation/)).toBeNull();
    });

    it('déplie la corbeille le temps du geste, et la replie s’il est abandonné', async () => {
      await monter();
      expect(screen.queryByRole('link', { name: 'Corbeille' })).toBeNull();
      saisir('b');
      expect(survoler(/^Corbeille/)).toBe(false);
      fireEvent.dragEnd(ligne('b'));
      expect(screen.queryByRole('link', { name: 'Corbeille' })).toBeNull();
      expect(classerMails).not.toHaveBeenCalled();
    });

    it('fait défiler les libellés près des bords de la colonne', async () => {
      await monter();
      const nav = screen.getByRole('navigation', { name: 'Dossiers et libellés' });
      const haut = (el: Element, top: number) =>
        vi.spyOn(el, 'getBoundingClientRect').mockReturnValue({ top } as DOMRect);
      haut(nav, 100);
      haut(nav.querySelector('.mails-autres')!, 500);
      nav.scrollTop = 40;
      const passer = (clientY: number) => {
        const e = createEvent.dragOver(dossier(/^Banque/), { dataTransfer: {} });
        Object.defineProperty(e, 'clientY', { value: clientY });
        fireEvent(dossier(/^Banque/), e);
        return nav.scrollTop;
      };
      expect(passer(490)).toBe(40);
      saisir('b');
      expect(passer(300)).toBe(40);
      expect(passer(490)).toBe(50);
      // Sur la corbeille, on vise la corbeille.
      expect(passer(520)).toBe(50);
      expect(passer(110)).toBe(40);
    });

    it('refuse un dossier qui n’a pas de sens, et le dossier où l’on est', async () => {
      await monter();
      saisir('b');
      for (const nom of [/^Envoyés/, /^En attente/, /^Boîte de réception/])
        expect(survoler(nom)).toBe(true);
    });

    it('ne se saisit ni au doigt, ni par un bouton, ni chez Gmail', async () => {
      const { unmount } = await monter();
      fireEvent.pointerDown(lien('b'), { pointerType: 'touch' });
      expect(fireEvent.dragStart(ligne('b'), { dataTransfer: transfert() })).toBe(false);
      fireEvent.pointerDown(bouton('b', 'Archiver'), { pointerType: 'mouse' });
      expect(fireEvent.dragStart(ligne('b'), { dataTransfer: transfert() })).toBe(false);
      unmount();
      vi.mocked(fetchEtatBoite).mockResolvedValue(
        boiteCopiee({ classement: { possible: false, raison: null, enAttente: 0 } }),
      );
      await monter();
      expect(ligne('b').draggable).toBe(false);
    });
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

    it('crée le libellé qui manque, et le pose', async () => {
      vi.mocked(creerLibelle).mockResolvedValue({ id: 'neuf' });
      await monter();
      cocher('a');
      cocher('b');
      ouvrir();
      const champ = screen.getByRole('searchbox', { name: 'Chercher un libellé' });
      const creer = () => screen.queryByRole('button', { name: /^Créer/ });
      expect(creer()).toBeNull();
      fireEvent.change(champ, { target: { value: 'banque' } });
      expect(creer()).toBeNull();
      fireEvent.change(champ, { target: { value: 'Banque du Sud' } });
      fireEvent.click(creer()!);
      await waitFor(() =>
        expect(appels()).toEqual([
          [['a', 'b'], { geste: 'libeller', ajouter: ['neuf'], retirer: [] }],
        ]),
      );
      expect(vi.mocked(creerLibelle).mock.calls).toEqual([
        ['demo', { nom: 'Banque du Sud', fond: '#2f6fb5' }],
      ]);
      expect(screen.queryByRole('searchbox', { name: 'Chercher un libellé' })).toBeNull();
    });

    it('Entrée ne crée que si aucun libellé ne correspond, et un refus se dit sur place', async () => {
      vi.mocked(creerLibelle).mockRejectedValue(new ApiError('Ce nom est pris.', 409, {}));
      await monter();
      cocher('a');
      ouvrir();
      const champ = screen.getByRole('searchbox', { name: 'Chercher un libellé' });
      fireEvent.change(champ, { target: { value: 'Corbeille' } });
      fireEvent.submit(champ.closest('form')!);
      expect((await screen.findByRole('alert')).textContent).toBe('Ce nom est pris.');
      expect(appels()).toEqual([]);
      fireEvent.change(champ, { target: { value: 'ban' } });
      expect(screen.queryByRole('alert')).toBeNull();
      fireEvent.submit(champ.closest('form')!);
      await waitFor(() => expect(appels()).toHaveLength(1));
      expect(creerLibelle).toHaveBeenCalledTimes(1);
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

  it('règle libellés et filtres depuis la colonne', async () => {
    await monter();
    const colonne = within(screen.getByRole('navigation', { name: 'Dossiers et libellés' }));
    fireEvent.click(colonne.getByRole('button', { name: 'Régler la section Clients' }));
    fireEvent.click(colonne.getByRole('button', { name: 'Nouveau libellé ici' }));
    const fenetre = () => screen.findByRole('dialog', { name: 'Libellés et filtres' });
    const nom = within(await fenetre()).getByLabelText('Nom');
    await waitFor(() => expect(document.activeElement).toBe(nom));
    const section = within(await fenetre()).getByLabelText<HTMLSelectElement>('Section');
    expect(section.value).toBe('clients');
    fireEvent.click(within(await fenetre()).getByRole('button', { name: 'Terminé' }));
    fireEvent.click(colonne.getByRole('button', { name: 'Libellés et filtres' }));
    expect(within(await fenetre()).queryByLabelText('Nom')).toBeNull();
    fireEvent.click(within(await fenetre()).getByRole('button', { name: 'Nouveau filtre' }));
    expect(await screen.findByRole('dialog', { name: 'Nouveau filtre' })).toBeTruthy();
    expect(screen.queryByRole('dialog', { name: 'Libellés et filtres' })).toBeNull();
  });

  it('filtre les mails d’une personne, l’annonce et l’annule', async () => {
    vi.mocked(creerFiltre).mockResolvedValue({ id: 'f', lot: 'lot-f', faits: 2 });
    await monter({ conversation: 'b' });
    fireEvent.click(screen.getByRole('button', { name: 'Lecture de b' }));
    const fenetre = within(await screen.findByRole('dialog', { name: 'Nouveau filtre' }));
    expect(fenetre.getByLabelText<HTMLInputElement>(/^De/).value).toBe('paul@acme.example');
    fireEvent.change(fenetre.getByLabelText('Ranger dans'), { target: { value: 'veille' } });
    fireEvent.click(await fenetre.findByLabelText(/Classer aussi/));
    fireEvent.click(fenetre.getByRole('button', { name: 'Créer le filtre' }));
    await waitFor(() =>
      expect(annonce()).toContain('Filtre créé, et 2 conversations déjà reçues classées.'),
    );
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Annuler' }));
    await waitFor(() => expect(annulerGeste).toHaveBeenCalledWith('demo', 'lot-f'));
  });

  it('chez Gmail, ne propose ni libellé ni filtre à régler', async () => {
    vi.mocked(fetchEtatBoite).mockResolvedValue(
      boiteCopiee({ classement: { possible: false, raison: null, enAttente: 0 } }),
    );
    await monter();
    fireEvent.click(screen.getByRole('button', { name: 'Régler la section Autres' }));
    expect(screen.getByRole('button', { name: 'Renommer' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Nouveau libellé ici' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Libellés et filtres' })).toBeNull();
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
