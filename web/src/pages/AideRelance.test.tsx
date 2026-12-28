// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({
  fetchPipeline: vi.fn(),
  fetchTaches: vi.fn(),
  updateTache: vi.fn(),
  marquerTacheFaite: vi.fn(),
  createTache: vi.fn(),
  fetchMasqueesRelance: vi.fn(),
  masquerRelance: vi.fn(),
  masquerRelanceLot: vi.fn(),
  fetchBrouillonsPrepares: vi.fn(),
  decider: vi.fn(),
  fetchProspection: vi.fn(),
  fetchFiche: vi.fn(),
  fetchMailsFiche: vi.fn(),
  envoyerMailRelanceProspection: vi.fn(),
}));
vi.mock('../api.js', () => api);

import { DELAI, oublierTout, programmer } from '../departs.js';
import type { Relance } from '../envoiRelance.js';
import { AideRelance } from './AideRelance.js';

const opp = (id: number, extra: Record<string, unknown> = {}) => ({
  id: `o${id}`,
  titre: `Affaire ${id}`,
  etape: 'proposition',
  clos: null,
  montant: null,
  entreprise: `Société fictive ${id}`,
  contact: 'Camille Exemple',
  derniereActivite: null,
  joursInactif: 30 + id,
  radar: null,
  tentatives: 0,
  radarEtapeManuelle: null,
  ...extra,
});

const tacheRetard = {
  id: 't1',
  titre: 'Relancer le devis',
  canal: 'email',
  type: 'email',
  fait: false,
  // En retard de trois jours : plus récent que le seuil des tâches périmées.
  echeance: new Date(Date.now() - 3 * 86_400_000).toISOString(),
  contact: {
    id: 'c1',
    nom: 'Dana Imaginaire',
    email: 'dana@exemple.test',
    telephone: '0600000000',
  },
  entreprise: { id: 'e1', nom: 'Retard Fictif' },
  opportunite: { id: 'o99', titre: 'Devis', clos: null },
};

const ficheVide = (extra: Record<string, unknown> = {}, champs: Record<string, unknown> = {}) => ({
  kind: 'contact',
  fiche: { id: 'c1', origine: 'os', ...champs },
  liens: {},
  aVenir: [],
  rendezVous: [],
  historique: [],
  ecrit: true,
  ...extra,
});

describe('AideRelance', () => {
  beforeEach(() => {
    localStorage.clear();
    // Le bloc est replié par défaut : les essais de la liste le déplient d'avance.
    localStorage.setItem('aideRelance:deploye', 'true');
    api.fetchPipeline.mockResolvedValue({
      etapes: [
        { id: 'detection', label: 'Détection' },
        { id: 'prospection', label: 'Prospection' },
        { id: 'proposition', label: 'Proposition' },
      ],
      inactiviteJours: 14,
      opportunites: Array.from({ length: 12 }, (_, i) => opp(i + 1)),
    });
    api.fetchTaches.mockResolvedValue({ enRetard: [tacheRetard] });
    api.updateTache.mockResolvedValue({});
    api.marquerTacheFaite.mockResolvedValue({});
    api.createTache.mockResolvedValue({});
    api.fetchMasqueesRelance.mockResolvedValue({});
    api.masquerRelance.mockResolvedValue({});
    api.masquerRelanceLot.mockResolvedValue({});
    api.fetchBrouillonsPrepares.mockResolvedValue([]);
    api.fetchProspection.mockResolvedValue({
      signatures: [
        { id: 's0', nom: 'Courte', defaut: false, typeMime: 'image/png' },
        { id: 's1', nom: 'Marc', defaut: true, typeMime: 'image/png' },
      ],
    });
    api.fetchMailsFiche.mockResolvedValue({ mails: [], adresses: 1 });
    api.fetchFiche.mockResolvedValue(ficheVide());
    api.envoyerMailRelanceProspection.mockResolvedValue({ simulation: false });
  });
  afterEach(() => {
    cleanup();
    oublierTout();
    vi.useRealTimers();
    vi.resetAllMocks();
  });

  it("montre autant d'actions que choisi, retient le choix et signale le reste en attente", async () => {
    render(<AideRelance slug="simatis" />);
    expect(await screen.findByText('Retard Fictif')).toBeTruthy();
    // 13 actions possibles, 10 affichées par défaut.
    expect(screen.getAllByRole('button', { name: /Ouvrir/ })).toHaveLength(10);
    expect(screen.getByText(/\+ 3 autre\(s\) en attente/)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '5' }));
    expect(screen.getAllByRole('button', { name: /Ouvrir/ })).toHaveLength(5);
    expect(localStorage.getItem('aideRelance:nb')).toBe('5');

    cleanup();
    render(<AideRelance slug="simatis" />);
    await screen.findByText('Retard Fictif');
    expect(screen.getAllByRole('button', { name: /Ouvrir/ })).toHaveLength(5);

    fireEvent.click(screen.getByRole('button', { name: 'Tout' }));
    expect(screen.getAllByRole('button', { name: /Ouvrir/ })).toHaveLength(13);
  });

  it('est replié par défaut sur une ligne, se déplie et retient son état', async () => {
    localStorage.clear();
    render(<AideRelance slug="simatis" />);
    await screen.findByText(/13 action\(s\) possible\(s\)/);
    expect(screen.queryByRole('button', { name: /Retard Fictif/ })).toBeNull();
    const bascule = screen.getByRole('button', { name: /À faire maintenant/ });
    expect(bascule.getAttribute('aria-expanded')).toBe('false');

    fireEvent.click(bascule);
    expect(await screen.findByRole('button', { name: /Retard Fictif/ })).toBeTruthy();
    expect(localStorage.getItem('aideRelance:deploye')).toBe('true');

    cleanup();
    render(<AideRelance slug="simatis" />);
    expect(await screen.findByRole('button', { name: /Retard Fictif/ })).toBeTruthy();
  });

  it('filtre par source', async () => {
    render(<AideRelance slug="simatis" />);
    await screen.findByText('Retard Fictif');
    fireEvent.click(screen.getByRole('button', { name: /^En retard \(1\)/ }));
    expect(screen.getAllByRole('button', { name: /Ouvrir/ })).toHaveLength(1);
  });

  it('ouvre le mail préparé au prénom seul, puis « Mail envoyé » crée la suite et clôt la tâche', async () => {
    render(<AideRelance slug="simatis" />);
    fireEvent.click(await screen.findByRole('button', { name: /Retard Fictif/ }));
    const corps = await screen.findByLabelText<HTMLTextAreaElement>(/Mail préparé/);
    expect(corps.value.startsWith('Bonjour Dana,')).toBe(true);
    expect(screen.getByRole('link', { name: /Ouvrir dans ma messagerie/ })).toBeTruthy();

    // Déjà envoyé de son côté : l'action est close et la première suite planifiée, sans écran de choix.
    // La tâche étant faite, l'Agenda ne la renvoie plus à la relecture.
    api.fetchTaches.mockResolvedValue({ enRetard: [] });
    fireEvent.click(screen.getByRole('button', { name: 'Mail envoyé' }));

    await waitFor(() => expect(api.marquerTacheFaite).toHaveBeenCalledWith('simatis', 't1'));
    expect(api.createTache).toHaveBeenCalledWith(
      'simatis',
      expect.objectContaining({
        type: 'appel',
        entrepriseId: 'e1',
        contactId: 'c1',
        opportuniteId: 'o99',
        hubspot: false,
      }),
    );
    await waitFor(() => expect(screen.queryByRole('button', { name: /Retard Fictif/ })).toBeNull());
    expect(screen.getByText(/1 faite\(s\) aujourd'hui/)).toBeTruthy();
  });

  it('« Mail envoyé » planifie la suite choisie dans la liste « Ensuite », pas toujours la première', async () => {
    render(<AideRelance slug="simatis" />);
    fireEvent.click(await screen.findByRole('button', { name: /Retard Fictif/ }));
    const choix = await screen.findByLabelText<HTMLSelectElement>('Ensuite :');
    expect(choix.value).toBe('Relancer par téléphone dans 5 jours');
    fireEvent.change(choix, { target: { value: 'Relancer par mail dans 14 jours' } });
    fireEvent.click(screen.getByRole('button', { name: 'Mail envoyé' }));
    await waitFor(() =>
      expect(api.createTache).toHaveBeenCalledWith(
        'simatis',
        expect.objectContaining({ type: 'email', hubspot: false }),
      ),
    );
  });

  it('signale les actions reportées et les remet dans la liste d\u2019un clic', async () => {
    const demain = Date.now() + 86_400_000;
    api.fetchMasqueesRelance.mockResolvedValue({
      'ent:societe fictive 12': demain,
      'ent:ecartee pour toujours': 8.64e15,
    });
    render(<AideRelance slug="simatis" />);
    expect(await screen.findByText(/1 action\(s\) reportée\(s\)/)).toBeTruthy();
    expect(screen.queryByText('Société fictive 12')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Les remettre dans la liste' }));
    await waitFor(() =>
      expect(api.masquerRelanceLot).toHaveBeenCalledWith('simatis', ['ent:societe fictive 12'], 0),
    );
    await waitFor(() => expect(screen.queryByText(/action\(s\) reportée\(s\)/)).toBeNull());
    expect(await screen.findByText('Société fictive 12')).toBeTruthy();
  });

  it('ferme le bandeau des actions reportées pour la journée sans rien remettre dans la liste', async () => {
    localStorage.removeItem('aideRelance:bandeau-reportees-ferme');
    api.fetchMasqueesRelance.mockResolvedValue({
      'ent:societe fictive 12': Date.now() + 86_400_000,
    });
    render(<AideRelance slug="simatis" />);
    await screen.findByText(/1 action\(s\) reportée\(s\)/);
    fireEvent.click(screen.getByRole('button', { name: 'Masquer ce message' }));
    expect(screen.queryByText(/action\(s\) reportée\(s\)/)).toBeNull();
    expect(api.masquerRelanceLot).not.toHaveBeenCalled();
    cleanup();
    render(<AideRelance slug="simatis" />);
    await screen.findByRole('button', { name: /Lancer la séquence/ });
    expect(screen.queryByText(/action\(s\) reportée\(s\)/)).toBeNull();
    localStorage.removeItem('aideRelance:bandeau-reportees-ferme');
  });

  it('n\u2019affiche rien quand aucune action n\u2019est reportée', async () => {
    render(<AideRelance slug="simatis" />);
    await screen.findByText('Retard Fictif');
    expect(screen.queryByText(/reportée\(s\)/)).toBeNull();
  });

  it('écarte une action pour de bon, côté serveur, et ne la repropose plus', async () => {
    render(<AideRelance slug="simatis" />);
    fireEvent.click(await screen.findByRole('button', { name: /Retard Fictif/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Pas pertinent' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: /Retard Fictif/ })).toBeNull());
    expect(api.updateTache).not.toHaveBeenCalled();
    expect(api.masquerRelance).toHaveBeenCalledWith('simatis', 'ent:retard fictif', 8.64e15);

    // Au chargement suivant, le serveur redonne l'écart : la ligne ne revient pas.
    api.fetchMasqueesRelance.mockResolvedValue({ 'ent:retard fictif': 8.64e15 });
    cleanup();
    render(<AideRelance slug="simatis" />);
    await screen.findByText(/Société fictive 12/);
    expect(screen.queryByText('Retard Fictif')).toBeNull();
  });

  it('lance une séquence dans la limite choisie et passe les actions une par une', async () => {
    render(<AideRelance slug="simatis" />);
    await screen.findByText('Retard Fictif');
    fireEvent.click(screen.getByRole('button', { name: '5' }));
    fireEvent.click(screen.getByRole('button', { name: 'Lancer la séquence' }));

    let volet = await screen.findByRole('dialog');
    expect(within(volet).getByText(/Action 1 sur 5/)).toBeTruthy();

    // Passer ne cache rien et ne clôt aucune tâche : on voit l'action suivante.
    fireEvent.click(within(volet).getByRole('button', { name: 'Passer' }));
    volet = await screen.findByRole('dialog');
    expect(within(volet).getByText(/Action 2 sur 5/)).toBeTruthy();
    expect(api.masquerRelance).not.toHaveBeenCalled();
    expect(api.updateTache).not.toHaveBeenCalled();

    // Reporter cache l'action côté serveur puis passe à la suivante.
    fireEvent.click(within(volet).getByRole('button', { name: 'Demain' }));
    volet = await screen.findByRole('dialog');
    expect(within(volet).getByText(/Action 3 sur 5/)).toBeTruthy();
    expect(api.masquerRelance).toHaveBeenCalledTimes(1);

    // Le reste est passé : bilan de fin.
    for (let i = 0; i < 3; i++)
      fireEvent.click(
        within(await screen.findByRole('dialog')).getByRole('button', { name: 'Passer' }),
      );
    expect(await screen.findByText('Séquence terminée')).toBeTruthy();
    expect(screen.getByText(/5 action\(s\) passées en revue/)).toBeTruthy();
  });

  it('un mail en partance ailleurs quitte la liste ; refusé, il y revient', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    api.envoyerMailRelanceProspection.mockRejectedValue(
      Object.assign(new Error('refusé'), { status: 400 }),
    );
    render(<AideRelance slug="simatis" />);
    await screen.findByText('Retard Fictif');
    act(() =>
      programmer({
        id: 'simatis:t1',
        nom: 'Dana',
        relance: { espace: 'simatis', tacheIds: ['t1'] } as Relance,
        adresse: '',
      }),
    );
    expect(screen.queryByText('Retard Fictif')).toBeNull();
    await act(() => vi.advanceTimersByTimeAsync(DELAI));
    expect(screen.getByText('Retard Fictif')).toBeTruthy();
  });

  it('un envoi incertain ne se propose pas une seconde fois', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    api.envoyerMailRelanceProspection.mockRejectedValue(new TypeError('Failed to fetch'));
    render(<AideRelance slug="simatis" />);
    await screen.findByText('Retard Fictif');
    act(() =>
      programmer({
        id: 'simatis:t1',
        nom: 'Dana',
        relance: { espace: 'simatis', tacheIds: ['t1'] } as Relance,
        adresse: '',
      }),
    );
    await act(() => vi.advanceTimersByTimeAsync(DELAI));
    expect(screen.queryByText('Retard Fictif')).toBeNull();
  });

  it("n'offre pas de séquence quand il n'y a rien à faire", async () => {
    api.fetchPipeline.mockResolvedValue({ etapes: [], inactiviteJours: 14, opportunites: [] });
    api.fetchTaches.mockResolvedValue({ enRetard: [] });
    render(<AideRelance slug="simatis" />);
    await screen.findByText(/La liste est vide/);
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: 'Lancer la séquence' }).disabled,
    ).toBe(true);
  });

  it("filtre par mandat comme dans l'Agenda et retient les mandats décochés", async () => {
    api.fetchTaches.mockResolvedValue({
      enRetard: [
        { ...tacheRetard, instance: { slug: 'simatis', nom: 'SIMATIS', couleur: null } },
        {
          ...tacheRetard,
          id: 't9',
          entreprise: { id: 'e9', nom: 'Autre Mandat Fictif' },
          instance: { slug: 'mandat-b', nom: 'Mandat B', couleur: null },
        },
      ],
      instances: [
        { slug: 'simatis', nom: 'SIMATIS', couleur: null },
        { slug: 'mandat-b', nom: 'Mandat B', couleur: null },
      ],
    });
    render(<AideRelance slug="simatis" />);
    expect(await screen.findByText('Autre Mandat Fictif')).toBeTruthy();
    expect(screen.getByText('Retard Fictif')).toBeTruthy();

    fireEvent.click(screen.getByLabelText('Mandat B'));
    await waitFor(() => expect(screen.queryByText('Autre Mandat Fictif')).toBeNull());
    expect(screen.getByText('Retard Fictif')).toBeTruthy();
    expect(JSON.parse(localStorage.getItem('aideRelance.instances-masquees') ?? '[]')).toEqual([
      'mandat-b',
    ]);

    cleanup();
    render(<AideRelance slug="simatis" />);
    await screen.findByText('Retard Fictif');
    expect(screen.queryByText('Autre Mandat Fictif')).toBeNull();
  });

  it("écrit dans le mandat de l'action quand elle vient d'un autre mandat", async () => {
    api.fetchTaches.mockResolvedValue({
      enRetard: [
        { ...tacheRetard, instance: { slug: 'mandat-b', nom: 'Mandat B', couleur: null } },
      ],
      instances: [
        { slug: 'simatis', nom: 'SIMATIS', couleur: null },
        { slug: 'mandat-b', nom: 'Mandat B', couleur: null },
      ],
    });
    render(<AideRelance slug="simatis" />);
    fireEvent.click(await screen.findByRole('button', { name: /Retard Fictif/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Mail envoyé' }));
    await waitFor(() => expect(api.marquerTacheFaite).toHaveBeenCalledWith('mandat-b', 't1'));
    expect(api.createTache).toHaveBeenCalledWith('mandat-b', expect.anything());
  });

  it('affiche la file même si les reports ou les brouillons préparés sont indisponibles', async () => {
    api.fetchMasqueesRelance.mockRejectedValue(new Error('indisponible'));
    api.fetchBrouillonsPrepares.mockRejectedValue(new Error('indisponible'));
    render(<AideRelance slug="simatis" />);
    expect(await screen.findByText('Retard Fictif')).toBeTruthy();
  });

  it('montre le brouillon préparé par la routine et le dépose dans la messagerie sans rien envoyer', async () => {
    api.fetchBrouillonsPrepares.mockResolvedValue([
      {
        id: 'p1',
        type: 'email.brouillon',
        statut: 'proposee',
        contenu: {
          tacheId: 't1',
          contactId: 'c1',
          objet: 'Objet préparé',
          corps: '<p>Bonjour Dana,</p><p>Voici trois créneaux&nbsp;: mardi, jeudi.</p>',
        },
      },
    ]);
    api.decider.mockResolvedValue({ statut: 'appliquee', resultat: { simulation: true } });
    render(<AideRelance slug="simatis" />);
    fireEvent.click(await screen.findByRole('button', { name: /Retard Fictif/ }));
    const texte = await screen.findByLabelText<HTMLTextAreaElement>(/Mail préparé par Claude/);
    expect(texte.value).toContain('Bonjour Dana,');
    expect(texte.value).toContain('créneaux : mardi, jeudi.');
    expect(api.decider).not.toHaveBeenCalled();

    api.envoyerMailRelanceProspection.mockResolvedValue({ simulation: true });
    fireEvent.click(screen.getByRole('button', { name: 'Créer le brouillon Gmail' }));
    await waitFor(() =>
      expect(api.envoyerMailRelanceProspection).toHaveBeenCalledWith(
        'simatis',
        expect.objectContaining({ mode: 'brouillon', objet: 'Objet préparé', signatureId: 's1' }),
      ),
    );
    expect(await screen.findByText(/Brouillon simulé/)).toBeTruthy();
    // Rien n'a été écrit : la proposition de la routine reste à sa place.
    expect(api.decider).not.toHaveBeenCalled();
  });

  describe('envoi direct depuis la séquence', () => {
    const lancer = async () => {
      render(<AideRelance slug="simatis" />);
      await screen.findByText('Retard Fictif');
      fireEvent.click(screen.getByRole('button', { name: 'Lancer la séquence' }));
      return screen.findByRole('dialog');
    };

    it("montre la jauge d'avancement et la fait progresser", async () => {
      let volet = await lancer();
      const jauge = () => within(volet).getByRole('progressbar');
      expect(jauge().getAttribute('aria-valuenow')).toBe('0');
      expect(jauge().getAttribute('aria-valuemax')).toBe('10');
      fireEvent.click(within(volet).getByRole('button', { name: 'Passer' }));
      volet = await screen.findByRole('dialog');
      expect(within(volet).getByRole('progressbar').getAttribute('aria-valuenow')).toBe('1');
    });

    it("sépare l'action et la situation, avec le dernier mail envoyé et la réponse reçue", async () => {
      api.fetchMailsFiche.mockResolvedValue({
        adresses: 1,
        mails: [
          {
            id: 'm1',
            type: 'email',
            titre: null,
            texte: null,
            at: '2026-11-10T09:00:00Z',
            origine: 'os',
            mail: {
              fil: 'fil-1',
              objet: 'Notre échange',
              de: 'moi',
              a: 'dana',
              sens: 'envoye',
              reponse: false,
              corps: 'Texte du mail envoyé',
            },
          },
          {
            id: 'm2',
            type: 'email',
            titre: null,
            texte: null,
            at: '2026-11-12T09:00:00Z',
            origine: 'os',
            mail: {
              fil: 'fil-1',
              objet: 'Re: Notre échange',
              de: 'dana',
              a: 'moi',
              sens: 'recu',
              reponse: true,
              corps: 'Texte de la réponse',
            },
          },
        ],
      });
      const volet = await lancer();
      expect(within(volet).getByLabelText("L'action")).toBeTruthy();
      const situation = within(volet).getByLabelText('Situation et historique');
      expect(await within(situation).findByText('Texte de la réponse')).toBeTruthy();
      expect(within(situation).getByText(/Votre dernier mail/)).toBeTruthy();
      expect(api.fetchMailsFiche).toHaveBeenCalledWith('simatis', 'contact', 'c1');
    });

    it("dit pourquoi l'envoi n'est pas proposé quand il n'y a pas d'adresse", async () => {
      api.fetchTaches.mockResolvedValue({
        enRetard: [{ ...tacheRetard, contact: { id: 'c1', nom: 'Dana Imaginaire', email: null } }],
      });
      const volet = await lancer();
      expect(within(volet).queryByRole('button', { name: /Envoyer le mail/ })).toBeNull();
      expect(within(volet).getByText(/Aucune adresse mail pour ce contact/)).toBeTruthy();
    });

    it('explique ce que fait « Pas pertinent »', async () => {
      const volet = await lancer();
      expect(
        within(volet).getByRole('button', { name: 'Pas pertinent' }).getAttribute('title'),
      ).toMatch(/pour toujours.*CRM ne sont pas modifiés/);
    });

    it("envoie le mail avec la signature par défaut, clôt l'action et passe à la suivante", async () => {
      api.fetchMailsFiche.mockResolvedValue({
        adresses: 1,
        mails: [
          {
            id: 'm1',
            type: 'email',
            titre: null,
            texte: null,
            at: '2026-11-10T09:00:00Z',
            origine: 'os',
            mail: { fil: 'fil-1', objet: 'x', de: null, a: null, sens: 'envoye', reponse: false },
          },
        ],
      });
      const volet = await lancer();
      await within(volet).findByText(/Notre échange|1 mail/);
      expect(
        within(volet).getByRole<HTMLSelectElement>('combobox', { name: 'Signature' }).value,
      ).toBe('s1');
      fireEvent.click(within(volet).getByRole('button', { name: /Envoyer le mail/ }));
      await waitFor(() =>
        expect(api.envoyerMailRelanceProspection).toHaveBeenCalledWith(
          'simatis',
          expect.objectContaining({
            mode: 'envoi',
            to: 'dana@exemple.test',
            signatureId: 's1',
            threadId: 'fil-1',
          }),
        ),
      );
      await waitFor(() => expect(api.marquerTacheFaite).toHaveBeenCalledWith('simatis', 't1'));
      expect(api.createTache).toHaveBeenCalledWith(
        'simatis',
        expect.objectContaining({ type: 'appel', hubspot: false }),
      );
      expect(await screen.findByText(/Action 2 sur/)).toBeTruthy();
    });

    it('ne clôture rien quand l’envoi est simulé ou échoue', async () => {
      api.envoyerMailRelanceProspection.mockResolvedValueOnce({ simulation: true });
      const volet = await lancer();
      fireEvent.click(within(volet).getByRole('button', { name: /Envoyer le mail/ }));
      expect(await within(volet).findByText(/Envoi simulé/)).toBeTruthy();
      expect(api.marquerTacheFaite).not.toHaveBeenCalled();

      api.envoyerMailRelanceProspection.mockRejectedValueOnce(
        Object.assign(new Error('refusé'), { status: 400 }),
      );
      fireEvent.click(within(volet).getByRole('button', { name: /Envoyer le mail/ }));
      // Le motif du serveur est dit : Marc sait quoi corriger avant de réessayer.
      expect(await within(volet).findByText(/L’envoi a échoué.*refusé/)).toBeTruthy();
      expect(api.marquerTacheFaite).not.toHaveBeenCalled();
      expect(within(volet).getByText(/Action 1 sur/)).toBeTruthy();
    });

    it('fermer pendant l’envoi attend sa réponse', async () => {
      let finir: (r: unknown) => void = () => undefined;
      api.envoyerMailRelanceProspection.mockReturnValueOnce(new Promise((r) => (finir = r)));
      const volet = await lancer();
      fireEvent.click(within(volet).getByRole('button', { name: /Envoyer le mail/ }));
      fireEvent.click(within(volet).getByRole('button', { name: /^Fermer/ }));
      expect(within(volet).getByText(/Envoi en cours, encore un instant/)).toBeTruthy();
      finir({ simulation: false });
      expect(await screen.findByText(/Action 2 sur/)).toBeTruthy();
    });

    it('mail parti, tâche impossible à cocher : « Continuer » la décale de 7 jours', async () => {
      api.marquerTacheFaite.mockRejectedValue(new Error('CRM en lecture seule'));
      const volet = await lancer();
      fireEvent.click(within(volet).getByRole('button', { name: /Envoyer le mail/ }));
      fireEvent.click(await within(volet).findByRole('button', { name: 'Continuer' }));
      expect(await screen.findByText(/Action 2 sur/)).toBeTruthy();
      expect(api.updateTache).toHaveBeenCalledWith(
        'simatis',
        't1',
        expect.objectContaining({ localSeul: true }),
      );
    });

    it('un conseil de ne pas relancer garde la jauge de la séquence', async () => {
      api.fetchBrouillonsPrepares.mockResolvedValue([
        {
          id: 'p1',
          type: 'relance.ecartee',
          statut: 'proposee',
          contenu: { contactId: 'c1', tacheIds: ['t1'], raison: 'x', suite: { action: 'clore' } },
        },
      ]);
      const volet = await lancer();
      expect(within(volet).getByText('Ne pas relancer Dana Imaginaire')).toBeTruthy();
      expect(within(volet).getByRole('progressbar')).toBeTruthy();
      expect(within(volet).getByText(/Action 1 sur/)).toBeTruthy();
    });

    it('mail parti mais tâche non cochée : le dit, et ne permet pas de l’envoyer deux fois', async () => {
      api.marquerTacheFaite.mockRejectedValueOnce(new Error('CRM en lecture seule'));
      const volet = await lancer();
      fireEvent.click(within(volet).getByRole('button', { name: /Envoyer le mail/ }));
      expect(await within(volet).findByText(/Le mail est bien parti/)).toBeTruthy();
      const envoyer = within(volet).getByRole<HTMLButtonElement>('button', {
        name: /Envoyer le mail/,
      });
      expect(envoyer.disabled).toBe(true);
      fireEvent.click(within(volet).getByRole('button', { name: 'Mail envoyé' }));
      expect(await screen.findByText(/Action 2 sur/)).toBeTruthy();
      expect(api.envoyerMailRelanceProspection).toHaveBeenCalledTimes(1);
    });
  });

  describe('nettoyage des tâches périmées', () => {
    const vieille = (id: string, nom: string) => ({
      ...tacheRetard,
      id,
      echeance: '2026-01-01T08:00:00Z',
      entreprise: { id: `e${id}`, nom },
    });
    beforeEach(() => {
      api.fetchPipeline.mockResolvedValue({ etapes: [], inactiviteJours: 14, opportunites: [] });
      api.fetchTaches.mockResolvedValue({
        enRetard: [vieille('v1', 'Périmée Un'), vieille('v2', 'Périmée Deux'), tacheRetard],
      });
    });

    it("propose d'écarter en une fois les seules tâches de plus de 30 jours, sans toucher aux autres", async () => {
      render(<AideRelance slug="simatis" />);
      expect(
        await screen.findByText(/2 tâche\(s\) en retard depuis plus de 30 jours/),
      ).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: /Les écarter de cette liste/ }));
      const fenetre = await screen.findByRole('dialog');
      expect(within(fenetre).getByText(/restent dans l'Agenda et dans le CRM/)).toBeTruthy();
      expect(api.masquerRelanceLot).not.toHaveBeenCalled();

      fireEvent.click(within(fenetre).getByRole('button', { name: 'Écarter 2 tâche(s)' }));
      await waitFor(() =>
        expect(api.masquerRelanceLot).toHaveBeenCalledWith(
          'simatis',
          ['ent:perimee un', 'ent:perimee deux'],
          8.64e15,
        ),
      );
      await waitFor(() => expect(screen.queryByText('Périmée Un')).toBeNull());
      expect(screen.getByText('Retard Fictif')).toBeTruthy();
      // Rien n'est clos ni supprimé : seul le rangement de la liste change.
      expect(api.updateTache).not.toHaveBeenCalled();
      expect(screen.queryByText(/depuis plus de 30 jours/)).toBeNull();
    });

    it('ne fait rien si on annule, et signale un échec sans rien cacher', async () => {
      render(<AideRelance slug="simatis" />);
      fireEvent.click(await screen.findByRole('button', { name: /Les écarter de cette liste/ }));
      fireEvent.click(
        within(await screen.findByRole('dialog')).getByRole('button', { name: 'Annuler' }),
      );
      expect(api.masquerRelanceLot).not.toHaveBeenCalled();
      expect(screen.getByText('Périmée Un')).toBeTruthy();

      api.masquerRelanceLot.mockRejectedValue(new Error('hors ligne'));
      fireEvent.click(screen.getByRole('button', { name: /Les écarter de cette liste/ }));
      fireEvent.click(
        within(await screen.findByRole('dialog')).getByRole('button', {
          name: 'Écarter 2 tâche(s)',
        }),
      );
      expect(await screen.findByRole('alert')).toBeTruthy();
      expect(screen.getByText('Périmée Un')).toBeTruthy();
    });

    it("n'écarte pas une tâche ancienne qui a une autre raison d'être proposée", async () => {
      api.fetchPipeline.mockResolvedValue({
        etapes: [
          { id: 'e1', label: 'Étape' },
          { id: 'e2', label: 'Deux' },
          { id: 'e3', label: 'Trois' },
        ],
        inactiviteJours: 14,
        opportunites: [opp(1, { entreprise: 'Périmée Un', etape: 'e3', joursInactif: 40 })],
      });
      render(<AideRelance slug="simatis" />);
      expect(
        await screen.findByText(/1 tâche\(s\) en retard depuis plus de 30 jours/),
      ).toBeTruthy();
    });
  });

  describe('ventiler', () => {
    const lignes = () => document.querySelectorAll('.aide-ligne');
    const ouvrir = async () => {
      render(<AideRelance slug="simatis" />);
      await screen.findByText('Retard Fictif');
    };

    it('étale toutes les actions choisies, 5 par jour, à partir de demain, et décale leurs tâches', async () => {
      await ouvrir();
      expect(lignes()).toHaveLength(10);
      fireEvent.click(screen.getByRole('button', { name: 'Ventiler les actions' }));
      await waitFor(() => expect(api.updateTache).toHaveBeenCalled());
      const lots = api.masquerRelanceLot.mock.calls.map(([, ids]) => ids as string[]);
      expect(lots.map((ids) => ids.length)).toEqual([5, 5]);
      for (const appel of api.masquerRelanceLot.mock.calls) {
        const jusqua = appel[2] as number;
        expect(jusqua).toBeGreaterThan(Date.now());
        expect([0, 6]).not.toContain(new Date(jusqua).getDay());
      }
      // La tâche en retard de la première action change d'échéance : elle sort des retards.
      expect(api.updateTache).toHaveBeenCalledWith('simatis', 't1', {
        echeance: expect.stringMatching(/^\d{4}-/) as string,
        localSeul: true,
      });
      expect(
        Date.parse((api.updateTache.mock.calls[0]?.[2] as { echeance: string }).echeance),
      ).toBeGreaterThan(Date.now());
      expect(await screen.findByText(/10 action\(s\) étalée\(s\) sur 2 jour/)).toBeTruthy();
    });

    it("décale les dates dans l'OS seul, jamais dans le CRM", async () => {
      await ouvrir();
      fireEvent.click(screen.getByRole('button', { name: 'Ventiler les actions' }));
      await waitFor(() => expect(api.updateTache).toHaveBeenCalled());
      for (const appel of api.updateTache.mock.calls) {
        expect((appel[2] as { localSeul?: boolean }).localSeul).toBe(true);
      }
    });

    it("garde dans la liste une action dont la tâche est dans l'Agenda malgré un report", async () => {
      api.fetchMasqueesRelance.mockResolvedValue({
        'ent:retard fictif': Date.now() + 3 * 86_400_000,
      });
      render(<AideRelance slug="simatis" />);
      expect(await screen.findByText('Retard Fictif')).toBeTruthy();
      expect(screen.queryByText(/action\(s\) reportée\(s\)/)).toBeNull();
    });

    it("« Demain » décale aussi la tâche dans l'Agenda, pour qu'elle en sorte", async () => {
      render(<AideRelance slug="simatis" />);
      fireEvent.click(await screen.findByRole('button', { name: /Retard Fictif/ }));
      fireEvent.click(await screen.findByRole('button', { name: 'Demain' }));
      await waitFor(() =>
        expect(api.updateTache).toHaveBeenCalledWith(
          'simatis',
          't1',
          expect.objectContaining({ localSeul: true }),
        ),
      );
    });

    it('signale un échec sans rien cacher', async () => {
      api.masquerRelanceLot.mockRejectedValueOnce(new Error('refusé'));
      await ouvrir();
      fireEvent.click(screen.getByRole('button', { name: 'Ventiler les actions' }));
      expect(await screen.findByText(/La répartition a échoué/)).toBeTruthy();
      expect(api.updateTache).not.toHaveBeenCalled();
      expect(lignes()).toHaveLength(10);
    });
  });

  it("n'envoie ni ne crée rien tant que Marc n'a pas validé", async () => {
    render(<AideRelance slug="simatis" />);
    fireEvent.click(await screen.findByRole('button', { name: /Retard Fictif/ }));
    await screen.findByLabelText(/Mail préparé/);
    expect(api.updateTache).not.toHaveBeenCalled();
    expect(api.createTache).not.toHaveBeenCalled();
  });

  const tacheAppel = (contact: Record<string, unknown>) => ({
    ...tacheRetard,
    id: 't2',
    canal: 'appel',
    type: 'appel',
    contact: { id: 'c1', nom: 'Dana Imaginaire', email: 'dana@exemple.test', ...contact },
  });
  const ouvrirRetard = async () => {
    render(<AideRelance slug="simatis" />);
    fireEvent.click(await screen.findByRole('button', { name: /Retard Fictif/ }));
    return screen.findByRole('dialog');
  };

  it("affiche la fiche d'appel pour une tâche d'appel quand le contact a un numéro", async () => {
    api.fetchTaches.mockResolvedValue({ enRetard: [tacheAppel({ telephone: '0600000000' })] });
    const volet = await ouvrirRetard();
    expect(within(volet).getByText("Objectif de l'appel")).toBeTruthy();
    expect(within(volet).getByText(/Marc de SIMATIS/)).toBeTruthy();
  });

  it("bascule d'office sur la relance par mail quand le contact n'a aucun numéro", async () => {
    api.fetchTaches.mockResolvedValue({ enRetard: [tacheAppel({ telephone: null })] });
    const volet = await ouvrirRetard();
    expect(await within(volet).findByLabelText(/Mail préparé/)).toBeTruthy();
    expect(within(volet).queryByText("Objectif de l'appel")).toBeNull();
    expect(within(volet).getByText(/Aucun numéro pour ce contact/)).toBeTruthy();
    expect(within(volet).queryByRole('radiogroup', { name: 'Canal de la relance' })).toBeNull();
    // Pas de suite par téléphone proposée sans numéro.
    expect(within(volet).queryByRole('option', { name: /par téléphone/ })).toBeNull();
  });

  it('laisse choisir entre mail et appel quand le numéro existe, et retrouve le numéro sur la fiche', async () => {
    api.fetchTaches.mockResolvedValue({ enRetard: [tacheAppel({ telephone: null })] });
    api.fetchFiche.mockResolvedValue(ficheVide({}, { telephone: '0611223344' }));
    const volet = await ouvrirRetard();
    const choix = await within(volet).findByRole('radiogroup', { name: 'Canal de la relance' });
    expect(within(choix).getByRole('radio', { name: /Appel/ }).getAttribute('aria-checked')).toBe(
      'true',
    );
    expect(within(volet).getByText("Objectif de l'appel")).toBeTruthy();
    fireEvent.click(within(choix).getByRole('radio', { name: 'Mail' }));
    expect(await within(volet).findByLabelText(/Mail préparé/)).toBeTruthy();
    expect(within(volet).getByRole('option', { name: /par téléphone/ })).toBeTruthy();
  });

  it('complète la situation : coordonnées, déjà prévu, notes et appels de la fiche', async () => {
    api.fetchFiche.mockResolvedValue(
      ficheVide(
        {
          aVenir: [
            { id: 'tv1', titre: 'Envoyer la proposition', echeance: '2026-12-01T09:00:00Z' },
          ],
          historique: [
            {
              id: 'n1',
              type: 'note',
              titre: null,
              texte: "Souhaite un devis avant l'été",
              at: '2026-11-05T09:00:00Z',
              origine: 'os',
            },
            {
              id: 'a1',
              type: 'appel',
              titre: 'Appel de découverte',
              texte: null,
              at: '2026-11-01T09:00:00Z',
              origine: 'hubspot',
            },
          ],
        },
        { fonction: 'Directrice', telephone: '0611223344' },
      ),
    );
    api.fetchTaches.mockResolvedValue({ enRetard: [tacheAppel({ telephone: null })] });
    const volet = await ouvrirRetard();
    const situation = within(volet).getByLabelText('Situation et historique');
    expect(await within(situation).findByText(/Directrice/)).toBeTruthy();
    expect(within(situation).getByText(/0611223344/)).toBeTruthy();
    expect(within(situation).getByText(/Envoyer la proposition/)).toBeTruthy();
    expect(within(situation).getByText('Appel de découverte')).toBeTruthy();
    expect(within(situation).getByText(/Souhaite un devis/)).toBeTruthy();
    expect(api.fetchFiche).toHaveBeenCalledWith('simatis', 'contact', 'c1');
  });

  it('indique une erreur de chargement sans planter', async () => {
    api.fetchPipeline.mockRejectedValue(new Error('hors ligne'));
    render(<AideRelance slug="simatis" />);
    expect(await screen.findByText(/Impossible de charger/)).toBeTruthy();
  });
});
