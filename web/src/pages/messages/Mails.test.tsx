// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../messages.js', () => ({
  fetchEtatBoite: vi.fn(),
  copierBoite: vi.fn(),
  fetchColonneMails: vi.fn(),
  fetchPageMails: vi.fn(),
  creerRedaction: vi.fn(),
  fetchRedaction: vi.fn(),
  fetchRedactions: vi.fn(() => Promise.resolve([])),
}));
vi.mock('./Lecture.js', () => ({ Lecture: ({ id }: { id: string }) => <p>Lecture de {id}</p> }));

import {
  copierBoite,
  fetchColonneMails,
  fetchEtatBoite,
  fetchPageMails,
  type LigneMail,
  type PageMails,
} from '../../messages.js';
import { boiteCopiee, colonneMails, libelleMail, ligneMail } from './essais.js';
import { Mails } from './Mails.js';
import { useBoite } from './useBoite.js';

type Props = Partial<Omit<Parameters<typeof Mails>[0], 'boite'>>;
function Ecran(p: Props) {
  const boite = useBoite('demo', true);
  return <Mails slug="demo" vue="boite" q="" {...p} boite={boite} />;
}
const ecran = (p: Props = {}) => <Ecran {...p} />;
const page = (lignes: LigneMail[], plus: Partial<PageMails> = {}): PageMails => ({
  revenues: [],
  aRepondre: [],
  lignes,
  suite: null,
  ...plus,
});
const simple = (texte: string | null | undefined) => (texte ?? '').replaceAll('\u00a0', ' ');
const liens = () =>
  within(screen.getByRole('region'))
    .getAllByRole('link')
    .map((l) => l.getAttribute('data-mail'));
const laListe = () => document.querySelector<HTMLElement>('.mails-defile')!;
const minute = () => act(() => vi.advanceTimersByTimeAsync(60_000));

describe('Mails', () => {
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem('simatis.mails.classer-dans-gmail', 'vu');
    location.hash = '#/demo/messages/onglet/mails';
    vi.mocked(fetchEtatBoite).mockReset().mockResolvedValue(boiteCopiee());
    vi.mocked(fetchColonneMails).mockReset().mockResolvedValue(colonneMails());
    vi.mocked(fetchPageMails)
      .mockReset()
      .mockResolvedValue(page([ligneMail('a')]));
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  describe('état de la boîte', () => {
    it('propose de copier la boîte, puis montre l’avancement', async () => {
      vi.mocked(fetchEtatBoite).mockResolvedValue({
        etat: 'a_copier',
        adresse: 'moi@exemple.example',
        accord: false,
      });
      vi.mocked(copierBoite).mockResolvedValue(
        boiteCopiee({ etat: 'copie', copies: 0, total: 1234 }),
      );
      render(ecran());
      expect(
        await screen.findByRole('heading', { name: /n’est pas encore dans l’OS/ }),
      ).toBeTruthy();
      expect(document.body.textContent).toContain(
        'L’OS en garde une copie, reliée à vos clients. Rien ne change dans votre boîte.',
      );
      expect(document.body.textContent).toContain('moi@exemple.example');
      expect(fetchPageMails).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole('button', { name: 'Copier ma boîte' }));
      expect(await screen.findByText(/Première copie de votre boîte/)).toBeTruthy();
      expect(simple(document.body.textContent).replaceAll('\u202f', ' ')).toContain(
        'Première copie de votre boîte : 0 mail sur 1 234',
      );
      expect(document.body.textContent).toContain(
        'Les plus récents arrivent d’abord. Vous pouvez déjà lire.',
      );
    });

    it('dit pourquoi la copie n’a pas pu commencer', async () => {
      vi.mocked(fetchEtatBoite).mockResolvedValue({
        etat: 'a_copier',
        adresse: null,
        accord: false,
      });
      vi.mocked(copierBoite).mockRejectedValue(new Error('Gmail ne répond pas.'));
      render(ecran());
      fireEvent.click(await screen.findByRole('button', { name: 'Copier ma boîte' }));
      expect((await screen.findByRole('alert')).textContent).toContain('Gmail ne répond pas.');
      expect(
        screen.getByRole<HTMLButtonElement>('button', { name: 'Copier ma boîte' }).disabled,
      ).toBe(false);
    });

    it('ne copie la boîte d’un client qu’une fois son accord confirmé', async () => {
      vi.mocked(fetchEtatBoite).mockResolvedValue({
        etat: 'a_copier',
        adresse: 'moi@client.example',
        accord: true,
      });
      vi.mocked(copierBoite).mockReset().mockResolvedValue(boiteCopiee());
      render(ecran());
      const copier = await screen.findByRole<HTMLButtonElement>('button', {
        name: 'Copier cette boîte',
      });
      expect(copier.disabled).toBe(true);
      fireEvent.click(
        screen.getByRole('checkbox', {
          name: 'J’ai l’accord de ce client pour garder une copie de cette boîte dans l’OS',
        }),
      );
      expect(copier.disabled).toBe(false);
      fireEvent.click(copier);
      await waitFor(() => expect(copierBoite).toHaveBeenCalledExactlyOnceWith('demo', true));
    });

    it('dit que la boîte branchée refuse l’accès', async () => {
      vi.mocked(fetchEtatBoite).mockResolvedValue({
        etat: 'indisponible',
        raison: 'refus',
        detail: 'Infomaniak refuse le mot de passe.',
      });
      render(ecran());
      expect(
        await screen.findByRole('heading', { name: 'La boîte de cet espace ne s’ouvre pas' }),
      ).toBeTruthy();
      expect(screen.getByText('Infomaniak refuse le mot de passe.')).toBeTruthy();
      expect(screen.getByRole('link', { name: 'Ouvrir les paramètres' })).toBeTruthy();
    });

    it('sans boîte branchée, mène aux paramètres', async () => {
      vi.mocked(fetchEtatBoite).mockResolvedValue({ etat: 'indisponible', raison: 'connexion' });
      render(ecran());
      expect(
        await screen.findByRole('heading', { name: 'Aucune boîte n’est branchée sur cet espace' }),
      ).toBeTruthy();
      expect(screen.getByRole('link', { name: 'Ouvrir les paramètres' }).getAttribute('href')).toBe(
        '#/demo/parametres',
      );
    });

    it('en panne, dit de quand date la copie et laisse lire', async () => {
      vi.mocked(fetchEtatBoite).mockResolvedValue(
        boiteCopiee({ erreur: 'Gmail ne répond pas.', releveLe: new Date().toISOString() }),
      );
      render(ecran());
      expect(await screen.findByText('Gmail ne répond pas')).toBeTruthy();
      expect(simple(document.body.textContent)).toMatch(
        /Vous lisez la copie de l’OS, à jour aujourd’hui à \d+ h/,
      );
      expect(await screen.findByRole('link', { name: /Objet a/ })).toBeTruthy();
      expect(screen.queryByRole('link', { name: 'Ouvrir les paramètres' })).toBeNull();
    });

    it('pendant la première copie, ne dit pas qu’une vue est vide', async () => {
      vi.mocked(fetchEtatBoite).mockResolvedValue(
        boiteCopiee({ etat: 'copie', copies: 0, total: 90, releveLe: null }),
      );
      vi.mocked(fetchPageMails).mockResolvedValue(page([]));
      const { rerender } = render(ecran());
      expect(await screen.findByRole('heading', { name: 'Vos mails arrivent' })).toBeTruthy();
      expect(screen.queryByText(/Tout est lu/)).toBeNull();
      rerender(ecran({ q: 'devis' }));
      expect(await screen.findByRole('heading', { name: 'Aucun mail trouvé' })).toBeTruthy();
      expect(document.body.textContent).toContain('les mails plus anciens ne sont pas encore là');
    });

    it('en panne avant le premier mail, dit que l’OS réessaie', async () => {
      vi.mocked(fetchEtatBoite).mockResolvedValue(
        boiteCopiee({ etat: 'copie', copies: 0, releveLe: null, erreur: 'Gmail ne répond pas.' }),
      );
      vi.mocked(fetchPageMails).mockResolvedValue(page([]));
      render(ecran());
      expect(await screen.findByText('Gmail ne répond pas')).toBeTruthy();
      expect(document.body.textContent).toContain('L’OS réessaie tout seul.');
      expect(document.body.textContent).not.toContain('Vous lisez la copie');
    });

    it('à reconnecter, reprend la raison et mène aux paramètres', async () => {
      vi.mocked(fetchEtatBoite).mockResolvedValue(
        boiteCopiee({ erreur: 'Google est connecté à un autre compte.', aReconnecter: true }),
      );
      render(ecran());
      expect(await screen.findByText('Google est connecté à un autre compte')).toBeTruthy();
      expect(screen.getByRole('link', { name: 'Ouvrir les paramètres' })).toBeTruthy();
    });

    it('charge avec des silhouettes, et propose de réessayer après un échec', async () => {
      vi.mocked(fetchPageMails).mockRejectedValueOnce(new Error('coupure'));
      render(ecran());
      expect(screen.getByRole('status', { name: 'Chargement des mails' })).toBeTruthy();
      fireEvent.click(await screen.findByRole('button', { name: 'Réessayer' }));
      expect(await screen.findByRole('link', { name: /Objet a/ })).toBeTruthy();
    });

    it('dit une seule fois ce qui se fait encore dans Gmail', async () => {
      localStorage.clear();
      vi.mocked(fetchEtatBoite).mockResolvedValue(
        boiteCopiee({ classement: { possible: false, raison: 'Plus tard.', enAttente: 0 } }),
      );
      const { unmount } = render(ecran());
      expect(await screen.findByText(/en attendant, cela se fait dans Gmail/)).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: 'Compris' }));
      expect(screen.queryByText(/cela se fait dans Gmail/)).toBeNull();
      unmount();
      render(ecran());
      await screen.findByRole('link', { name: /Objet a/ });
      expect(screen.queryByText(/cela se fait dans Gmail/)).toBeNull();
    });
  });

  describe('colonne', () => {
    it('range chaque libellé dans sa section', async () => {
      vi.mocked(fetchColonneMails).mockResolvedValue(
        colonneMails({
          nonLus: 3,
          suivis: 2,
          libelles: [
            libelleMail('l1', 'Clients/Acme', { entreprise: { id: 'e', nom: 'Acme' }, nonLus: 1 }),
            libelleMail('l2', 'Projets/Site'),
          ],
        }),
      );
      render(ecran());
      const clients = await screen.findByRole('group', { name: 'Clients' });
      expect(within(clients).getByRole('link').textContent).toBe('Acme1 non lu');
      const autres = screen.getByRole('group', { name: 'Autres' });
      expect(within(autres).getByRole('link').textContent).toBe('Projets / Site');
      expect(within(autres).getByRole('link').getAttribute('href')).toBe(
        '#/demo/messages/onglet/mails?vue=l%3Al2',
      );
      expect(screen.getByRole('link', { name: /^Boîte de réception/ }).textContent).toBe(
        'Boîte de réception3 non lus',
      );
      expect(screen.getByRole('link', { name: /^Suivis/ }).textContent).toBe('Suivis2 au total');
    });

    it('montre les autres dossiers à la demande, ou s’ils sont ouverts', async () => {
      const { rerender } = render(ecran());
      await screen.findByRole('link', { name: /Objet a/ });
      expect(screen.queryByRole('link', { name: 'Corbeille' })).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: 'Plus de dossiers' }));
      expect(screen.getByRole('link', { name: 'Corbeille' })).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: 'Moins de dossiers' }));
      rerender(ecran({ vue: 'corbeille' }));
      expect(screen.getByRole('link', { name: 'Corbeille' }).getAttribute('aria-current')).toBe(
        'page',
      );
    });

    it('s’ouvre par-dessus la liste sur un petit écran, et se referme avec Échap', async () => {
      render(ecran());
      const bouton = await screen.findByRole('button', {
        name: 'Boîte de réception, changer de dossier',
      });
      fireEvent.click(bouton);
      expect(bouton.getAttribute('aria-expanded')).toBe('true');
      const nav = screen.getByRole('navigation', { name: 'Dossiers et libellés' });
      expect(nav.contains(document.activeElement)).toBe(true);
      fireEvent.keyDown(nav, { key: 'Escape' });
      expect(bouton.getAttribute('aria-expanded')).toBe('false');
      expect(document.activeElement).toBe(bouton);
    });
  });

  describe('liste', () => {
    it('met « À répondre » avant « Le reste »', async () => {
      vi.mocked(fetchPageMails).mockResolvedValue(
        page([ligneMail('b')], { aRepondre: [ligneMail('a')] }),
      );
      render(ecran());
      await screen.findByRole('heading', { name: 'À répondre 1' });
      expect(screen.getByRole('heading', { name: 'Le reste' })).toBeTruthy();
      expect(liens()).toEqual(['a', 'b']);
      expect(screen.getByRole('link', { name: /Objet a/ }).getAttribute('href')).toBe(
        '#/demo/messages/mail/a',
      );
    });

    it('dit tout d’une ligne : non lu, objet absent, archivé, pièce, libellés', async () => {
      vi.mocked(fetchColonneMails).mockResolvedValue(
        colonneMails({
          libelles: [
            libelleMail('l2', 'À lire'),
            libelleMail('l1', 'Clients/Acme', { entreprise: { id: 'e', nom: 'Acme' } }),
            libelleMail('l3', 'Important'),
          ],
        }),
      );
      vi.mocked(fetchPageMails).mockResolvedValue(
        page([
          ligneMail('a', {
            objet: null,
            nonLu: true,
            enBoite: false,
            pieces: true,
            suivi: true,
            nbMessages: 4,
            moi: true,
            libelles: ['l1', 'l2', 'l3', 'inconnu'],
          }),
        ]),
      );
      render(ecran({ vue: 'tous' }));
      const texte = simple((await screen.findByRole('link', { name: /sans objet/ })).textContent);
      expect(texte).toContain('Paul, moi4 messages, non lu');
      expect(texte).toContain('(sans objet)');
      expect(texte).toContain('Extrait a');
      expect(texte).toContain('Archivé');
      // Le client d'abord ; sur un écran étroit, un seul libellé se voit et le compte change.
      expect(texte).toContain('ArchivéAcmeÀ lire+1+2');
      expect(texte).toContain('Pièce jointe');
      expect(screen.getByRole('button', { name: 'Ne plus suivre' })).toBeTruthy();
    });

    it('dit la visio à créer, avant le reste', async () => {
      const confirmee = { aCreer: '2027-01-07T09:00:00.000Z', objet: 'Votre venue', pieces: true };
      vi.mocked(fetchPageMails).mockResolvedValue(page([ligneMail('a', confirmee)]));
      render(ecran());
      const texte = simple((await screen.findByRole('link', { name: /Votre venue/ })).textContent);
      expect(texte).toContain('Extrait aVisio à créerPièce jointe');
    });

    it('filtre, et change d’avis d’un second appui', async () => {
      render(ecran());
      await screen.findByRole('link', { name: /Objet a/ });
      const nonLus = screen.getByRole('button', { name: 'Non lus' });
      fireEvent.click(nonLus);
      expect(nonLus.getAttribute('aria-pressed')).toBe('true');
      await waitFor(() =>
        expect(fetchPageMails).toHaveBeenLastCalledWith('demo', {
          vue: 'boite',
          filtre: 'nonlus',
          q: '',
        }),
      );
      fireEvent.click(nonLus);
      expect(nonLus.getAttribute('aria-pressed')).toBe('false');
    });

    it.each([
      [{ vue: 'boite' as const }, 'Votre boîte est vide'],
      [{ vue: 'brouillons' as const }, 'Aucun brouillon'],
      [{ vue: 'corbeille' as const }, 'Rien ici'],
      [{ q: 'introuvable' }, 'Aucun mail trouvé'],
    ])('explique une vue vide : %o', async (props, titre) => {
      vi.mocked(fetchPageMails).mockResolvedValue(page([]));
      render(ecran(props));
      expect(await screen.findByRole('heading', { name: titre })).toBeTruthy();
    });

    it('charge la suite en descendant, sans doublon', async () => {
      vi.mocked(fetchPageMails).mockImplementation((_slug, o) =>
        Promise.resolve(
          o.suite === 's1'
            ? page([ligneMail('b'), ligneMail('c')])
            : page([ligneMail('a'), ligneMail('b')], { suite: 's1' }),
        ),
      );
      render(ecran());
      await screen.findByRole('link', { name: /Objet a/ });
      // Une liste courte se remplit d'elle-même ; dans jsdom, toute liste a une hauteur nulle.
      await screen.findByRole('link', { name: /Objet c/ });
      fireEvent.scroll(laListe());
      expect(liens()).toEqual(['a', 'b', 'c']);
      expect(fetchPageMails).toHaveBeenCalledTimes(2);
    });

    it('n’affiche pas la réponse d’une vue déjà quittée', async () => {
      let rendre: (p: PageMails) => void = () => undefined;
      vi.mocked(fetchPageMails).mockImplementation((_slug, o) =>
        o.vue === 'boite'
          ? new Promise((ok) => {
              rendre = ok;
            })
          : Promise.resolve(page([ligneMail('envoyé')])),
      );
      const { rerender } = render(ecran());
      await waitFor(() => expect(fetchPageMails).toHaveBeenCalled());
      rerender(ecran({ vue: 'envoyes' }));
      await screen.findByRole('link', { name: /Objet envoyé/ });
      await act(async () => {
        rendre(page([ligneMail('ancien')]));
        await Promise.resolve();
      });
      expect(liens()).toEqual(['envoyé']);
    });
  });

  describe('actualisation', () => {
    const maintenant = '2026-12-28T10:00:00.000Z';
    // Chaque ligne fait 46 px, à partir du haut de la liste.
    const mesurer = () => {
      vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockImplementation(function (
        this: HTMLElement,
      ) {
        return [...document.querySelectorAll('[data-ligne]')].indexOf(this) * 46;
      });
      vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(46);
    };

    it('toutes les minutes, seulement si l’onglet du navigateur est visible', async () => {
      vi.useFakeTimers();
      render(ecran());
      await act(() => vi.advanceTimersByTimeAsync(0));
      const avant = vi.mocked(fetchPageMails).mock.calls.length;
      const visible = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
      await minute();
      expect(fetchPageMails).toHaveBeenCalledTimes(avant);
      visible.mockReturnValue('visible');
      await minute();
      expect(fetchPageMails).toHaveBeenCalledTimes(avant + 1);
    });

    it('garde le focus et la ligne regardée quand un mail arrive', async () => {
      vi.useFakeTimers();
      mesurer();
      const anciennes = ['a', 'b', 'c', 'd', 'e'].map((id) => ligneMail(id));
      vi.mocked(fetchPageMails).mockResolvedValue(page(anciennes));
      render(ecran());
      await act(() => vi.advanceTimersByTimeAsync(0));
      const c = screen.getByRole('link', { name: /Objet c/ });
      c.focus();
      laListe().scrollTop = 100;
      fireEvent.scroll(laListe());
      vi.mocked(fetchPageMails).mockResolvedValue(
        page([ligneMail('neuf', { dernierLe: maintenant }), ...anciennes]),
      );
      await minute();
      expect(liens()[0]).toBe('neuf');
      expect(document.activeElement).toBe(screen.getByRole('link', { name: /Objet c/ }));
      expect(laListe().scrollTop).toBe(146);
      const bouton = screen.getByRole('button', { name: '1 nouveau mail' });
      const monter = vi.fn();
      laListe().scrollTo = monter;
      fireEvent.click(bouton);
      expect(monter).toHaveBeenCalledWith(expect.objectContaining({ top: 0 }));
      laListe().scrollTop = 0;
      fireEvent.scroll(laListe());
      expect(screen.queryByRole('button', { name: /nouveau/ })).toBeNull();
    });

    it('garde le focus sur une conversation qui change de partie', async () => {
      vi.useFakeTimers();
      vi.mocked(fetchPageMails).mockResolvedValue(
        page([ligneMail('b')], { aRepondre: [ligneMail('a')] }),
      );
      render(ecran());
      await act(() => vi.advanceTimersByTimeAsync(0));
      screen.getByRole('link', { name: /Objet a/ }).focus();
      vi.mocked(fetchPageMails).mockResolvedValue(page([ligneMail('a'), ligneMail('b')]));
      await minute();
      expect(document.activeElement?.getAttribute('data-mail')).toBe('a');
    });

    it('relit toutes les pages déjà chargées', async () => {
      vi.useFakeTimers();
      vi.mocked(fetchPageMails).mockImplementation((_slug, o) =>
        Promise.resolve(o.suite ? page([ligneMail('b')]) : page([ligneMail('a')], { suite: 's1' })),
      );
      render(ecran());
      await act(() => vi.advanceTimersByTimeAsync(0));
      expect(liens()).toEqual(['a', 'b']);
      // Le bas de la liste est loin : rien ne la complète toute seule.
      vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(5000);
      await minute();
      expect(liens()).toEqual(['a', 'b']);
      expect(fetchPageMails).toHaveBeenCalledTimes(4);
    });
  });

  describe('clavier', () => {
    const touche = (key: string, plus: object = {}) =>
      fireEvent.keyDown(document.activeElement ?? document.body, { key, ...plus });
    const designee = () => (document.activeElement as HTMLElement).dataset.mail;
    beforeEach(() => {
      vi.mocked(fetchPageMails).mockResolvedValue(
        page([ligneMail('b'), ligneMail('c')], { aRepondre: [ligneMail('a')] }),
      );
    });

    it('j et k déplacent la ligne désignée, o l’ouvre', async () => {
      render(ecran());
      await screen.findByText('Objet a');
      const suite = ['j', 'j', 'j', 'j', 'k'].map((t) => (touche(t), designee()));
      expect(suite).toEqual(['a', 'b', 'c', 'c', 'b']);
      touche('o');
      await waitFor(() => expect(location.hash).toBe('#/demo/messages/mail/b'));
    });

    it('o sans ligne désignée n’ouvre rien', async () => {
      render(ecran());
      await screen.findByText('Objet a');
      touche('o');
      expect(location.hash).toBe('#/demo/messages/onglet/mails');
      touche('k');
      expect(designee()).toBe('a');
    });

    it.each(['metaKey', 'ctrlKey', 'altKey'])(
      'avec %s, la touche reste au navigateur',
      async (m) => {
        render(ecran());
        await screen.findByText('Objet a');
        expect(touche('j', { [m]: true })).toBe(true);
        expect(designee()).toBeUndefined();
      },
    );

    it('n’agit ni dans un champ, ni sous une fenêtre', async () => {
      render(
        <>
          {ecran()}
          <input aria-label="Champ" />
        </>,
      );
      await screen.findByText('Objet a');
      const champ = screen.getByLabelText('Champ');
      champ.focus();
      expect(touche('j')).toBe(true);
      expect(document.activeElement).toBe(champ);
      champ.blur();
      const fenetre = document.body.appendChild(document.createElement('div'));
      fenetre.setAttribute('role', 'dialog');
      touche('j');
      fenetre.remove();
      expect(document.activeElement).toBe(document.body);
    });

    it('se tait derrière une conversation ouverte', async () => {
      const { rerender } = render(ecran());
      await screen.findByText('Objet a');
      rerender(ecran({ conversation: 'a' }));
      expect(touche('j')).toBe(true);
      expect(document.activeElement).toBe(document.body);
    });
  });

  it('ouvre une conversation à la place de la liste, puis y revient sur la même ligne', async () => {
    vi.mocked(fetchPageMails).mockResolvedValue(page([ligneMail('a'), ligneMail('b')]));
    const { rerender } = render(ecran({ vue: 'suivis' }));
    await screen.findByRole('link', { name: /Objet b/ });
    // L'adresse d'une conversation ne dit plus de quel dossier elle vient.
    rerender(ecran({ conversation: 'b' }));
    expect(screen.getByText('Lecture de b')).toBeTruthy();
    expect(screen.queryByRole('link', { name: /Objet b/ })).toBeNull();
    rerender(ecran({ vue: 'suivis' }));
    expect(document.activeElement).toBe(screen.getByRole('link', { name: /Objet b/ }));
    expect(fetchPageMails).toHaveBeenCalledTimes(1);
  });
});
