// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./inbox/Entrees.js', () => ({
  Entrees: ({ slug, vue }: { slug: string; vue: string }) => (
    <p>
      Inbox de {slug}, vue {vue}
    </p>
  ),
}));

vi.mock('../../messages.js', () => ({
  fetchEtatBoite: vi.fn(),
  fetchColonneMails: vi.fn(),
  copierBoite: vi.fn(),
  actualiserBoite: vi.fn(),
  effacerBoite: vi.fn(),
  fetchPageMails: vi.fn(),
  creerRedaction: vi.fn(),
  fetchRedaction: vi.fn(),
  fetchRedactions: vi.fn(() => Promise.resolve([])),
}));

import {
  actualiserBoite,
  effacerBoite,
  fetchColonneMails,
  fetchEtatBoite,
  fetchPageMails,
} from '../../messages.js';
import { ApiError } from '../../api.js';
import { EssentielContext } from '../../shell/essentiel.js';
import { boiteCopiee, colonneMails } from './essais.js';
import { Messages } from './Messages.js';
import { dernierOnglet } from './onglets.js';

type Props = Partial<Parameters<typeof Messages>[0]>;
const ecran = (p: Props = {}) => (
  <Messages
    slug="demo"
    onglet="inbox"
    aDecider={0}
    espaceMails="demo"
    mailsIci
    mails={{ vue: 'boite', q: '' }}
    inbox={{ vue: 'decider' }}
    {...p}
  />
);
const onglet = (nom: string | RegExp) => screen.getByRole('tab', { name: nom });

describe('Messages', () => {
  beforeEach(() => {
    localStorage.clear();
    location.hash = '#/demo/messages/onglet/inbox';
    vi.mocked(fetchEtatBoite).mockReset().mockResolvedValue({
      etat: 'a_copier',
      adresse: null,
      accord: false,
    });
    vi.mocked(fetchColonneMails).mockReset().mockResolvedValue(colonneMails());
    vi.mocked(fetchPageMails)
      .mockReset()
      .mockResolvedValue({ revenues: [], aRepondre: [], lignes: [], suite: null });
    vi.mocked(actualiserBoite).mockReset().mockResolvedValue(boiteCopiee());
    vi.mocked(effacerBoite).mockReset().mockResolvedValue({});
  });
  afterEach(cleanup);

  it('montre deux onglets et seulement le contenu de celui qui est ouvert', () => {
    render(ecran());
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['Mails', 'Inbox']);
    expect(onglet('Inbox').getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole('tabpanel', { name: 'Inbox' }).textContent).toContain(
      'Inbox de demo, vue decider',
    );
    expect(screen.queryByText(/pas encore dans l’OS/)).toBeNull();
  });

  it('montre les mails de Mon activité', async () => {
    render(ecran({ onglet: 'mails' }));
    await screen.findByRole('button', { name: 'Copier ma boîte' });
    expect(screen.getByRole('tabpanel', { name: 'Mails' }).textContent).toContain(
      'Votre boîte n’est pas encore dans l’OS',
    );
    expect(screen.queryByText(/Inbox de demo/)).toBeNull();
  });

  it('annonce le nombre de mails non lus, même depuis l’Inbox', async () => {
    vi.mocked(fetchEtatBoite).mockResolvedValue(boiteCopiee());
    vi.mocked(fetchColonneMails).mockResolvedValue(colonneMails({ nonLus: 3 }));
    render(ecran());
    expect(await screen.findByRole('tab', { name: 'Mails 3 non lus' })).toBeTruthy();
    expect(fetchPageMails).not.toHaveBeenCalled();
  });

  it('dans un mandat, montre sa boîte à lui', async () => {
    vi.mocked(fetchEtatBoite).mockResolvedValue(boiteCopiee({ adresse: 'moi@client.example' }));
    vi.mocked(fetchColonneMails).mockResolvedValue(colonneMails({ nonLus: 2 }));
    render(ecran({ slug: 'mandat', onglet: 'mails' }));
    expect(await screen.findByRole('tab', { name: 'Mails 2 non lus' })).toBeTruthy();
    expect(vi.mocked(fetchEtatBoite).mock.calls).toEqual([['mandat']]);
    expect(vi.mocked(fetchPageMails).mock.calls.map(([slug]) => slug)).toEqual(['mandat']);
  });

  it('sans copie, ne rouvre pas la boîte chaque minute', async () => {
    vi.useFakeTimers();
    try {
      render(ecran({ onglet: 'mails' }));
      await act(() => vi.advanceTimersByTimeAsync(0));
      await act(() => vi.advanceTimersByTimeAsync(180_000));
      expect(fetchEtatBoite).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('dans une démonstration, mène aux mails de Mon activité', () => {
    render(ecran({ slug: 'essai', onglet: 'mails', mailsIci: false }));
    expect(screen.queryByText(/pas encore dans l’OS/)).toBeNull();
    expect(screen.getByRole('link', { name: 'Ouvrir vos mails' }).getAttribute('href')).toBe(
      '#/demo/messages/onglet/mails',
    );
    expect(fetchEtatBoite).not.toHaveBeenCalled();
  });

  it('annonce le nombre d’entrées à décider', () => {
    render(ecran({ onglet: 'mails', aDecider: 4 }));
    expect(onglet(/^Inbox/).textContent).toBe('Inbox 4 à décider');
  });

  it('change d’onglet au clic, par l’adresse', () => {
    render(ecran());
    fireEvent.click(onglet('Mails'));
    expect(location.hash).toBe('#/demo/messages/onglet/mails');
  });

  it('change d’onglet aux flèches, le focus suit', () => {
    render(ecran());
    fireEvent.keyDown(onglet('Inbox'), { key: 'ArrowRight' });
    expect(location.hash).toBe('#/demo/messages/onglet/mails');
    expect(document.activeElement).toBe(onglet('Mails'));
    fireEvent.keyDown(onglet('Mails'), { key: 'ArrowLeft' });
    expect(document.activeElement).toBe(onglet('Inbox'));
    fireEvent.keyDown(onglet('Inbox'), { key: 'Home' });
    expect(document.activeElement).toBe(onglet('Mails'));
  });

  it('retient le dernier onglet ouvert', () => {
    expect(dernierOnglet()).toBe('inbox');
    render(ecran({ onglet: 'mails' }));
    expect(dernierOnglet()).toBe('mails');
    localStorage.setItem('simatis.messages.onglet', 'autre chose');
    expect(dernierOnglet()).toBe('inbox');
  });

  it('version essentielle : l’Inbox s’appelle « À traiter »', () => {
    render(<EssentielContext.Provider value>{ecran()}</EssentielContext.Provider>);
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['Mails', 'À traiter']);
  });

  describe('fraîcheur', () => {
    const a = (heures: number, minutes: number, jours = 0) => {
      const d = new Date();
      d.setDate(d.getDate() - jours);
      d.setHours(heures, minutes, 0, 0);
      return d.toISOString();
    };
    const copiee = (plus: Parameters<typeof boiteCopiee>[0] = {}) =>
      vi.mocked(fetchEtatBoite).mockResolvedValue(boiteCopiee(plus));
    const menu = (nom: RegExp) => screen.findByRole('button', { name: nom });

    it('dit de quand date la copie', async () => {
      copiee({ releveLe: a(0, 0) });
      const { unmount } = render(ecran({ onglet: 'mails' }));
      expect((await menu(/^À jour/)).textContent).toBe('À jour à 0\u00a0h');
      unmount();
      copiee({ releveLe: a(10, 18, 1) });
      render(ecran({ onglet: 'mails' }));
      expect((await menu(/^À jour/)).textContent).toBe('À jour hier à 10\u00a0h\u00a018');
    });

    it('ne se dit pas à jour pendant la première copie', async () => {
      copiee({ etat: 'copie', copies: 60 });
      render(ecran({ onglet: 'mails' }));
      expect(await menu(/^Première copie en cours$/)).toBeTruthy();
    });

    it('dit combien de mails manquent, et que l’OS réessaie', async () => {
      copiee({ nonCopies: 2 });
      const { unmount } = render(ecran({ onglet: 'mails' }));
      fireEvent.click(await menu(/^À jour/));
      const liste = () => document.querySelector('.aj-plus-liste')?.textContent;
      expect(liste()).toContain('2 mails non copiés. L’OS réessaie seul.');
      unmount();
      copiee({ nonCopies: 0 });
      render(ecran({ onglet: 'mails' }));
      fireEvent.click(await menu(/^À jour/));
      expect(liste()).not.toContain('non copié');
    });

    it('dit combien de pièces jointes restent à garder dans l’OS', async () => {
      const liste = () => document.querySelector('.aj-plus-liste')?.textContent;
      copiee({ sansOriginal: 1200 });
      const { unmount } = render(ecran({ onglet: 'mails' }));
      fireEvent.click(await menu(/^À jour/));
      expect(liste()).toMatch(
        /1\s200 mails restent à garder en entier, pièces jointes comprises\./,
      );
      unmount();
      for (const sansOriginal of [0, null]) {
        copiee({ sansOriginal });
        const { unmount: fermer } = render(ecran({ onglet: 'mails' }));
        fireEvent.click(await menu(/^À jour/));
        expect(liste()).not.toContain('pièces jointes');
        fermer();
      }
    });

    it('prévient que des mails n’existent que dans l’OS avant de les effacer', async () => {
      copiee({ seulIci: 2 });
      render(ecran({ onglet: 'mails' }));
      fireEvent.click(await menu(/^À jour/));
      fireEvent.click(screen.getByRole('button', { name: 'Arrêter et effacer la copie' }));
      const fenetre = await screen.findByRole('dialog', { name: 'Effacer la copie ?' });
      expect(fenetre.textContent).toContain(
        '2 mails ne sont pas chez Infomaniak : l’OS n’en gardera rien.',
      );
    });

    it('ne se montre ni sur l’Inbox, ni sans copie', async () => {
      copiee();
      const { unmount } = render(ecran());
      await waitFor(() => expect(fetchColonneMails).toHaveBeenCalled());
      expect(screen.queryByRole('button', { name: 'Actualiser les mails' })).toBeNull();
      unmount();
      vi.mocked(fetchEtatBoite).mockResolvedValue({
        etat: 'a_copier',
        adresse: null,
        accord: false,
      });
      render(ecran({ onglet: 'mails' }));
      await screen.findByRole('button', { name: 'Copier ma boîte' });
      expect(screen.queryByRole('button', { name: 'Actualiser les mails' })).toBeNull();
    });

    it('relève la boîte tout de suite, une fois à la fois', async () => {
      copiee();
      let finir: (e: ReturnType<typeof boiteCopiee>) => void = () => undefined;
      vi.mocked(actualiserBoite).mockReturnValue(
        new Promise((r) => {
          finir = r;
        }),
      );
      render(ecran({ onglet: 'mails' }));
      const bouton = await menu(/^Actualiser les mails$/);
      const avant = vi.mocked(fetchPageMails).mock.calls.length;
      fireEvent.click(bouton);
      fireEvent.click(bouton);
      expect(actualiserBoite).toHaveBeenCalledExactlyOnceWith('demo');
      expect(bouton.getAttribute('aria-busy')).toBe('true');
      finir(boiteCopiee());
      await waitFor(() => expect(bouton.getAttribute('aria-busy')).toBe('false'));
      expect(vi.mocked(fetchPageMails).mock.calls.length).toBeGreaterThan(avant);
      expect(screen.getByText('Vos mails sont à jour.')).toBeTruthy();
    });

    it('dit quand l’actualisation échoue', async () => {
      copiee();
      vi.mocked(actualiserBoite).mockRejectedValue(new Error('réseau'));
      render(ecran({ onglet: 'mails' }));
      fireEvent.click(await menu(/^Actualiser les mails$/));
      expect((await screen.findByRole('alert')).textContent).toBe('Actualisation impossible');
    });

    it('efface la copie après confirmation, et repropose de copier', async () => {
      copiee({ copies: 1234, total: 1234 });
      render(ecran({ onglet: 'mails' }));
      const bouton = await menu(/^À jour/);
      fireEvent.click(bouton);
      expect(bouton.getAttribute('aria-expanded')).toBe('true');
      expect(document.querySelector('.aj-plus-liste')?.textContent).toMatch(
        /1\s234 mails copiés depuis moi@exemple\.example/,
      );
      fireEvent.click(screen.getByRole('button', { name: 'Arrêter et effacer la copie' }));
      const fenetre = within(await screen.findByRole('dialog', { name: 'Effacer la copie ?' }));
      expect(
        fenetre.getByText('La copie sera effacée de l’OS. Vos mails restent dans votre boîte.'),
      ).toBeTruthy();
      expect(effacerBoite).not.toHaveBeenCalled();
      vi.mocked(fetchEtatBoite).mockResolvedValue({
        etat: 'a_copier',
        adresse: null,
        accord: false,
      });
      fireEvent.click(fenetre.getByRole('button', { name: 'Arrêter et effacer' }));
      expect(await screen.findByRole('button', { name: 'Copier ma boîte' })).toBeTruthy();
      expect(effacerBoite).toHaveBeenCalledExactlyOnceWith('demo');
      expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('un effacement refusé se dit dans la fenêtre', async () => {
      copiee();
      vi.mocked(effacerBoite).mockRejectedValue(new Error('réseau'));
      render(ecran({ onglet: 'mails' }));
      fireEvent.click(await menu(/^À jour/));
      fireEvent.click(screen.getByRole('button', { name: 'Arrêter et effacer la copie' }));
      const fenetre = within(await screen.findByRole('dialog'));
      fireEvent.click(fenetre.getByRole('button', { name: 'Arrêter et effacer' }));
      expect((await fenetre.findByRole('alert')).textContent).toBe(
        'La copie n’a pas été effacée. Réessayez dans un instant.',
      );
      const raison = 'Un mail écrit ici n’est pas encore parti.';
      vi.mocked(effacerBoite).mockRejectedValue(new ApiError(raison, 409, {}));
      fireEvent.click(fenetre.getByRole('button', { name: 'Arrêter et effacer' }));
      expect(await fenetre.findByText(raison)).toBeTruthy();
    });
  });
});
