// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../messages.js', async (vrai) => ({
  ...(await vrai<typeof import('../../messages.js')>()),
  actualiserBoite: vi.fn(),
  annulerEnvoi: vi.fn(),
  annulerGeste: vi.fn(),
  classerMails: vi.fn(),
  creerRedaction: vi.fn(),
  deplacerRedaction: vi.fn(),
  envoyerRedaction: vi.fn(),
  fetchAutresBoites: vi.fn(),
  fetchColonneMails: vi.fn(),
  fetchEtatBoite: vi.fn(),
  fetchPageMails: vi.fn(),
  fetchRedactions: vi.fn(),
}));
vi.mock('../../api.js', async (vrai) => ({
  ...(await vrai<typeof import('../../api.js')>()),
  fetchSignatures: vi.fn((slug: string) =>
    Promise.resolve([{ id: `s-${slug}`, nom: slug, alt: '', lien: null, largeur: 300 }]),
  ),
}));
vi.mock('./Lecture.js', () => ({
  Lecture: ({ slug, id, moi, retour }: Record<string, string>) => (
    <p>
      Lecture de {id} dans {slug}, {moi}, retour {retour}
    </p>
  ),
}));

import { ApiError } from '../../api.js';
import {
  actualiserBoite,
  annulerEnvoi,
  annulerGeste,
  classerMails,
  creerRedaction,
  deplacerRedaction,
  envoyerRedaction,
  fetchAutresBoites,
  fetchColonneMails,
  fetchEtatBoite,
  fetchPageMails,
  fetchRedactions,
  type AutreBoite,
} from '../../messages.js';
import { boiteCopiee, colonneMails, libelleMail, ligneMail, redactionMail } from './essais.js';
import { Messages } from './Messages.js';

const acme = (plus: Partial<AutreBoite> = {}): AutreBoite => ({
  slug: 'acme',
  nom: 'Acme',
  couleur: '#9A7BE0',
  etat: boiteCopiee({ adresse: 'moi@acme.example' }),
  colonne: colonneMails({ nonLus: 3, libelles: [libelleMail('la', 'Chantiers')] }),
  ...plus,
});
type Mails = Parameters<typeof Messages>[0]['mails'];
const ecran = (mails: Partial<Mails> = {}) => (
  <Messages
    slug="siege"
    onglet="mails"
    aDecider={0}
    espaceMails="siege"
    mailsIci
    nom="Siège"
    couleur="#41A594"
    mandats={[{ slug: 'acme', nom: 'Acme' }]}
    mails={{ vue: 'boite', q: '', ...mails }}
    inbox={{ vue: 'decider', onChange: () => undefined }}
  />
);
const ligne = (nom: string) => screen.findByRole('link', { name: new RegExp(`Objet ${nom}`) });
const colonne = () => within(screen.getByRole('navigation', { name: 'Dossiers et libellés' }));
const cocher = (nom: string) =>
  fireEvent.click(screen.getByRole('checkbox', { name: `Sélectionner : Objet ${nom}` }));
const barre = () => within(document.querySelector<HTMLElement>('.mails-liste > .mails-outils')!);

describe('Plusieurs boîtes dans Mon activité', () => {
  beforeEach(() => {
    localStorage.clear();
    location.hash = '#/siege/messages/onglet/mails';
    vi.mocked(fetchEtatBoite).mockReset().mockResolvedValue(boiteCopiee());
    vi.mocked(fetchColonneMails)
      .mockReset()
      .mockResolvedValue(
        colonneMails({ nonLus: 2, suivis: 1, libelles: [libelleMail('ls', 'Projets')] }),
      );
    vi.mocked(fetchAutresBoites).mockReset().mockResolvedValue([acme()]);
    vi.mocked(fetchPageMails)
      .mockReset()
      .mockResolvedValue({
        revenues: [],
        aRepondre: [],
        lignes: [ligneMail('s', { boite: 'siege' }), ligneMail('a', { boite: 'acme' })],
        suite: null,
      });
    vi.mocked(fetchRedactions).mockReset().mockResolvedValue([]);
    vi.mocked(classerMails)
      .mockReset()
      .mockImplementation((slug, ids) =>
        Promise.resolve({ lot: `lot-${slug}`, faits: ids.length }),
      );
    vi.mocked(annulerGeste).mockReset().mockResolvedValue({});
    vi.mocked(creerRedaction)
      .mockReset()
      .mockImplementation((slug) =>
        Promise.resolve(
          redactionMail({ mode: 'nouveau', conversation: null, source: null, a: [], boite: slug }),
        ),
      );
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('montre toutes les boîtes, et écrit sur chaque ligne la sienne', async () => {
    render(ecran());
    const a = await ligne('a');
    expect(a.getAttribute('href')).toBe('#/siege/messages/mail/a?boite=acme');
    expect(within(a).getByText('Acme')).toBeTruthy();
    const s = await ligne('s');
    expect(s.getAttribute('href')).toBe('#/siege/messages/mail/s');
    expect(within(s).getByText('Siège')).toBeTruthy();
    const marque = (l: HTMLElement) => l.closest('li')!.style.getPropertyValue('--boite');
    expect(marque(a)).toMatch(/^#[\da-f]{6}$/);
    expect(marque(a)).not.toBe(marque(s));

    const boites = within(colonne().getByRole('group', { name: 'Boîtes' }));
    expect(boites.getAllByRole('link').map((l) => l.textContent)).toEqual([
      'Toutes les boîtes5 non lus',
      'Siège2 non lus',
      'Acme3 non lus',
    ]);
    expect(boites.getByRole('link', { name: /Toutes/ }).getAttribute('aria-current')).toBe('true');
    // Les compteurs des dossiers et de l'onglet réunissent les boîtes ; les libellés restent à lui.
    expect(colonne().getByRole('link', { name: /Boîte de réception/ }).textContent).toContain('5');
    expect(screen.getByRole('tab', { name: /Mails/ }).textContent).toContain('5');
    expect(colonne().getByRole('link', { name: /Projets/ })).toBeTruthy();
    expect(colonne().queryByRole('link', { name: /Chantiers/ })).toBeNull();
  });

  it('une boîte choisie montre ses mails, ses libellés et ses compteurs', async () => {
    render(ecran({ boite: 'acme', vue: 'suivis' }));
    const a = await ligne('a');
    expect(fetchPageMails).toHaveBeenLastCalledWith(
      'siege',
      expect.objectContaining({ boite: 'acme', vue: 'suivis' }),
    );
    // Son nom est déjà au-dessus de la colonne : la couleur suffit sur la ligne.
    expect(within(a).queryByText('Acme')).toBeNull();
    expect(a.closest('li')!.style.getPropertyValue('--boite')).not.toBe('');
    expect(
      colonne()
        .getByRole('link', { name: /Chantiers/ })
        .getAttribute('href'),
    ).toBe('#/siege/messages/onglet/mails?vue=l%3Ala&boite=acme');
    expect(colonne().queryByRole('link', { name: /Projets/ })).toBeNull();
    expect(colonne().getByRole('link', { name: /Boîte de réception/ }).textContent).toContain('3');
    // Changer de boîte garde le dossier ouvert.
    expect(colonne().getByRole('link', { name: /Siège/ }).getAttribute('href')).toBe(
      '#/siege/messages/onglet/mails?vue=suivis&boite=siege',
    );
    expect(
      colonne()
        .getByRole('link', { name: /Toutes/ })
        .getAttribute('href'),
    ).toBe('#/siege/messages/onglet/mails?vue=suivis');
  });

  it('avec une seule boîte, l’écran ne parle pas de boîtes', async () => {
    vi.mocked(fetchAutresBoites).mockResolvedValue([]);
    vi.mocked(fetchPageMails).mockResolvedValue({
      revenues: [],
      aRepondre: [],
      lignes: [ligneMail('s', { boite: 'siege' })],
      suite: null,
    });
    render(ecran({ boite: 'acme' }));
    const s = await ligne('s');
    expect(within(s).queryByText('Siège')).toBeNull();
    expect(s.closest('li')!.style.getPropertyValue('--boite')).toBe('');
    expect(colonne().queryByRole('group', { name: 'Boîtes' })).toBeNull();
  });

  it('ouvre une conversation par un lien direct dans le bon espace', async () => {
    render(ecran({ conversation: 'a', boite: 'acme' }));
    expect(
      await screen.findByText(
        'Lecture de a dans acme, moi@acme.example, retour #/siege/messages/onglet/mails',
      ),
    ).toBeTruthy();
    cleanup();
    render(ecran({ conversation: 's' }));
    expect(await screen.findByText(/Lecture de s dans siege, moi@exemple.example/)).toBeTruthy();
  });

  it('un mail ouvert ramène à la boîte d’où l’on vient', async () => {
    const { rerender } = render(ecran({ boite: 'acme' }));
    await ligne('a');
    rerender(ecran({ conversation: 'a', boite: 'acme' }));
    expect(
      await screen.findByText(/retour #\/siege\/messages\/onglet\/mails\?boite=acme$/),
    ).toBeTruthy();
    cleanup();
    const autre = render(ecran());
    await ligne('a');
    autre.rerender(ecran({ conversation: 'a', boite: 'acme' }));
    expect(await screen.findByText(/retour #\/siege\/messages\/onglet\/mails$/)).toBeTruthy();
    expect(
      colonne()
        .getByRole('link', { name: /Toutes/ })
        .getAttribute('aria-current'),
    ).toBe('true');
  });

  it('les réglages disent à quelle boîte ils s’appliquent', async () => {
    render(ecran());
    await ligne('a');
    fireEvent.click(colonne().getByRole('button', { name: 'Libellés et filtres' }));
    expect(await screen.findByRole('dialog', { name: 'Libellés et filtres : Siège' })).toBeTruthy();
    cleanup();
    render(ecran({ boite: 'acme' }));
    await ligne('a');
    fireEvent.click(colonne().getByRole('button', { name: 'Signatures' }));
    expect(await screen.findByRole('dialog', { name: 'Signatures : Acme' })).toBeTruthy();
  });

  it('dit qu’une boîte ne se lit plus d’ici, plutôt que d’ouvrir la mauvaise', async () => {
    render(ecran({ conversation: 'x', boite: 'partie' }));
    expect(
      await screen.findByRole('heading', { name: 'Cette boîte ne se lit pas d’ici' }),
    ).toBeTruthy();
    expect(screen.queryByText(/Lecture de/)).toBeNull();
  });

  describe('classer', () => {
    it('un choix mêlé part dans chaque boîte, s’annonce et s’annule une fois', async () => {
      render(ecran());
      await ligne('a');
      cocher('s');
      cocher('a');
      fireEvent.click(barre().getByRole('button', { name: 'Archiver' }));
      expect(await screen.findByText('2 conversations archivées.')).toBeTruthy();
      expect(classerMails).toHaveBeenCalledWith('siege', ['s'], { geste: 'archiver' });
      expect(classerMails).toHaveBeenCalledWith('acme', ['a'], { geste: 'archiver' });
      fireEvent.click(screen.getByRole('button', { name: 'Annuler' }));
      expect(await screen.findByText('C’est annulé.')).toBeTruthy();
      expect([...vi.mocked(annulerGeste).mock.calls].sort()).toEqual([
        ['acme', 'lot-acme'],
        ['siege', 'lot-siege'],
      ]);
    });

    it('une boîte qui refuse se nomme, et l’autre garde son geste', async () => {
      vi.mocked(classerMails).mockImplementation((slug, ids) =>
        slug === 'acme'
          ? Promise.reject(new ApiError('La boîte ne répond pas.', 502, {}))
          : Promise.resolve({ lot: 'lot-siege', faits: ids.length }),
      );
      render(ecran());
      await ligne('a');
      cocher('s');
      cocher('a');
      fireEvent.click(barre().getByRole('button', { name: 'Archiver' }));
      expect(await screen.findByText(/Acme : La boîte ne répond pas\./)).toBeTruthy();
      expect(screen.getByText('Conversation archivée.')).toBeTruthy();
    });

    it('une annulation refusée dans une boîte le dit, l’autre revient quand même', async () => {
      vi.mocked(annulerGeste).mockImplementation((slug) =>
        slug === 'siege'
          ? Promise.reject(new ApiError('C’est trop tard.', 409, {}))
          : Promise.resolve({}),
      );
      render(ecran());
      await ligne('a');
      cocher('s');
      cocher('a');
      fireEvent.click(barre().getByRole('button', { name: 'Archiver' }));
      fireEvent.click(await screen.findByRole('button', { name: 'Annuler' }));
      expect(await screen.findByText(/Siège : C’est trop tard\./)).toBeTruthy();
      expect(screen.getByText('C’est annulé.')).toBeTruthy();
      expect(annulerGeste).toHaveBeenCalledTimes(2);
    });

    it('ne propose sur un choix mêlé que ce que toutes ses boîtes permettent', async () => {
      const gmail = { possible: false, raison: null, enAttente: 0 };
      render(ecran());
      await ligne('a');
      cocher('s');
      expect(barre().getByRole('button', { name: /Libellés/ })).toBeTruthy();
      cocher('a');
      // Un libellé appartient à une boîte.
      expect(barre().queryByRole('button', { name: /Libellés/ })).toBeNull();
      cleanup();
      vi.mocked(fetchAutresBoites).mockResolvedValue([
        acme({ etat: boiteCopiee({ classement: gmail }) }),
      ]);
      render(ecran());
      await ligne('a');
      cocher('s');
      expect(barre().getByRole('button', { name: 'Archiver' })).toBeTruthy();
      cocher('a');
      expect(barre().queryByRole('button', { name: 'Archiver' })).toBeNull();
      expect(barre().getByRole('button', { name: /en attente/ })).toBeTruthy();
    });

    it('range dans les libellés de la boîte du mail', async () => {
      render(ecran());
      const a = (await ligne('a')).closest('li')!;
      fireEvent.click(within(a).getByRole('button', { name: /Libellés/ }));
      expect(within(a).getByText('Chantiers')).toBeTruthy();
      expect(within(a).queryByText('Projets')).toBeNull();
    });
  });

  describe('écrire', () => {
    const ecrire = async () => {
      await ligne('a');
      fireEvent.click(colonne().getByRole('button', { name: 'Nouveau mail' }));
      return within(await screen.findByRole('region', { name: 'Nouveau mail' }));
    };

    const pourQui = (fenetre: Awaited<ReturnType<typeof ecrire>>) =>
      fenetre.getByLabelText<HTMLSelectElement>('Vous écrivez pour').selectedOptions[0]?.text;

    it('un nouveau mail part de Mon activité, et le dit', async () => {
      render(ecran());
      const fenetre = await ecrire();
      expect(creerRedaction).toHaveBeenCalledWith('siege', 'nouveau');
      expect(pourQui(fenetre)).toBe('Siège');
      expect(fenetre.getByRole('button', { name: 'Envoyer pour Siège' })).toBeTruthy();
    });

    it('depuis la boîte d’un client, il part de la sienne', async () => {
      render(ecran({ boite: 'acme' }));
      const fenetre = await ecrire();
      expect(creerRedaction).toHaveBeenCalledWith('acme', 'nouveau');
      expect(pourQui(fenetre)).toBe('Acme');
      expect(fenetre.getByText(/moi@acme\.example/)).toBeTruthy();
      expect(fenetre.getByRole('button', { name: 'Envoyer pour Acme' })).toBeTruthy();
    });

    it('un envoi s’annule dans la boîte d’où il partait', async () => {
      const mail = redactionMail({ mode: 'nouveau', conversation: null, boite: 'acme' });
      vi.mocked(creerRedaction).mockResolvedValue(mail);
      vi.mocked(envoyerRedaction)
        .mockReset()
        .mockResolvedValue({
          ...mail,
          etat: 'a_envoyer',
          envoyerLe: new Date(Date.now() + 10_000).toISOString(),
        });
      vi.mocked(annulerEnvoi).mockReset().mockResolvedValue(mail);
      render(ecran({ boite: 'acme' }));
      const fenetre = await ecrire();
      fireEvent.click(fenetre.getByRole('button', { name: 'Envoyer pour Acme' }));
      fireEvent.click(await screen.findByRole('button', { name: 'Annuler' }));
      await waitFor(() => expect(annulerEnvoi).toHaveBeenCalledWith('acme', mail.id));
      expect(vi.mocked(envoyerRedaction).mock.lastCall?.[0]).toBe('acme');
    });

    it('un nouveau mail change de boîte d’envoi sans se fermer', async () => {
      const mail = redactionMail({ mode: 'nouveau', conversation: null, boite: 'siege' });
      vi.mocked(creerRedaction).mockResolvedValue(mail);
      vi.mocked(deplacerRedaction)
        .mockReset()
        .mockResolvedValue({ ...mail, id: 'neuf', boite: 'acme', objet: 'Point du mois' });
      render(ecran());
      const fenetre = await ecrire();
      fireEvent.change(fenetre.getByLabelText('Vous écrivez pour'), { target: { value: 'acme' } });
      expect(await screen.findByRole('button', { name: 'Envoyer pour Acme' })).toBeTruthy();
      expect(screen.getByLabelText<HTMLInputElement>('Objet').value).toBe('Point du mois');
      const choix = screen.getByLabelText<HTMLSelectElement>('Vous écrivez pour');
      expect(choix.value).toBe('acme');
      expect(document.activeElement).toBe(choix);
    });

    it('réunit les brouillons de toutes les boîtes', async () => {
      vi.mocked(fetchRedactions).mockImplementation((slug) =>
        slug === 'acme'
          ? Promise.reject(new Error('panne'))
          : Promise.resolve([
              redactionMail({ id: slug, objet: `De ${slug}`, boite: slug, conversation: null }),
            ]),
      );
      render(ecran({ vue: 'brouillons' }));
      // Une boîte muette ne cache pas les brouillons des autres.
      expect(await screen.findByText('De siege')).toBeTruthy();
      vi.mocked(fetchRedactions).mockImplementation((slug) =>
        Promise.resolve([
          redactionMail({ id: slug, objet: `De ${slug}`, boite: slug, conversation: null }),
        ]),
      );
      cleanup();
      render(ecran({ vue: 'brouillons' }));
      const r = (await screen.findByText('De acme')).closest('li')!;
      expect(within(r).getByText('Acme')).toBeTruthy();
      fireEvent.click(within(r).getByRole('button'));
      expect(await screen.findByRole('button', { name: 'Envoyer pour Acme' })).toBeTruthy();
      cleanup();
      render(ecran({ vue: 'brouillons', boite: 'siege' }));
      expect(await screen.findByText('De siege')).toBeTruthy();
      expect(screen.queryByText('De acme')).toBeNull();
    });
  });

  it('une boîte en panne se dit à son nom, les autres restent lisibles', async () => {
    vi.mocked(fetchAutresBoites).mockResolvedValue([
      acme({
        etat: boiteCopiee({
          erreur: 'Le mot de passe est refusé.',
          aReconnecter: true,
          releveLe: '2026-12-20T09:00:00.000Z',
        }),
      }),
    ]);
    render(ecran());
    expect(await screen.findByText('Acme : Le mot de passe est refusé')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Ouvrir les paramètres' }).getAttribute('href')).toBe(
      '#/acme/parametres',
    );
    expect(await ligne('s')).toBeTruthy();
    // La date affichée est celle de la boîte la plus en retard.
    expect(document.querySelector('.mails-date')!.textContent).toMatch(/20\/12|20 déc/);
  });

  it('relève toutes les boîtes, ou la seule choisie, même si l’une ne répond pas', async () => {
    vi.mocked(actualiserBoite)
      .mockReset()
      .mockImplementation((slug) =>
        slug === 'acme' ? Promise.reject(new Error('panne')) : Promise.resolve(boiteCopiee()),
      );
    render(ecran());
    await ligne('a');
    const relues = vi.mocked(fetchEtatBoite).mock.calls.length;
    fireEvent.click(screen.getByRole('button', { name: 'Actualiser les mails' }));
    expect(await screen.findByText('Actualisation impossible')).toBeTruthy();
    expect(vi.mocked(actualiserBoite).mock.calls.map(([slug]) => slug)).toEqual(['siege', 'acme']);
    expect(vi.mocked(fetchEtatBoite).mock.calls.length).toBe(relues + 1);
    // La copie d'un client s'efface depuis son espace.
    expect(screen.queryByText('Arrêter et effacer la copie')).toBeNull();
    cleanup();
    vi.mocked(actualiserBoite).mockClear();
    render(ecran({ boite: 'siege' }));
    await ligne('a');
    fireEvent.click(screen.getByRole('button', { name: 'Actualiser les mails' }));
    await waitFor(() => expect(actualiserBoite).toHaveBeenCalledExactlyOnceWith('siege'));
    expect(screen.getByText('Arrêter et effacer la copie')).toBeTruthy();
  });

  it('garde les boîtes connues quand le serveur ne répond pas sur les autres', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    render(ecran());
    await ligne('a');
    vi.mocked(fetchAutresBoites).mockRejectedValue(new Error('panne'));
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    await waitFor(() => expect(fetchAutresBoites).toHaveBeenCalledTimes(2));
    expect(within(await ligne('a')).getByText('Acme')).toBeTruthy();
  });

  it('sans les boîtes des clients, montre la sienne et le dit, puis les réunit toutes', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.mocked(fetchAutresBoites).mockRejectedValueOnce(new Error('panne'));
    render(ecran());
    expect(await screen.findByText('Les boîtes de vos clients ne se chargent pas')).toBeTruthy();
    // Sans leur nom, leurs mails passeraient pour les siens.
    expect(vi.mocked(fetchPageMails).mock.calls.map(([, d]) => d.boite)).not.toContain(undefined);
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    await waitFor(() => expect(vi.mocked(fetchPageMails).mock.lastCall?.[1].boite).toBeUndefined());
    expect(screen.queryByText('Les boîtes de vos clients ne se chargent pas')).toBeNull();
  });
});
