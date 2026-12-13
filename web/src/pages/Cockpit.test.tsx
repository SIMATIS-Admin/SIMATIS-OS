// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Onglet } from './cockpit/Onglets.js';

const api = vi.hoisted(() => ({
  fetchCompteurInbox: vi.fn(),
  fetchCompteurRdv: vi.fn(),
  fetchPipeline: vi.fn(),
  fetchIndicateursSalesnav: vi.fn(),
}));
vi.mock('../api.js', () => api);
vi.mock('./Inbox.js', () => ({ Inbox: ({ slug }: { slug: string }) => <p>Inbox de {slug}</p> }));
vi.mock('../visio/Enregistrements.js', () => ({
  Enregistrements: ({ slug }: { slug: string }) => <p>Enregistrements de {slug}</p>,
}));
// La journée factice rend ce que le cockpit lui confie : pastilles, colonne et onglets.
vi.mock('./cockpit/Journee.js', async () => {
  const { Onglets } = await import('./cockpit/Onglets.js');
  return {
    Journee: ({
      slug,
      signaux,
      colonne,
      onglets,
    }: {
      slug: string;
      signaux?: ReactNode;
      colonne?: ReactNode;
      onglets?: Onglet[];
    }) => (
      <>
        <div aria-label="Signaux" role="group">
          {signaux}
        </div>
        <p>Journée de {slug}</p>
        {colonne}
        {onglets && <Onglets onglets={onglets} label="Suivi" />}
      </>
    ),
  };
});
vi.mock('./cockpit/Semaine.js', () => ({
  PlanifierSemaine: () => <button type="button">Planifier la semaine</button>,
}));
vi.mock('./AideRelance.js', () => ({
  AideRelance: ({ slug }: { slug: string }) => <p>Aide à la relance de {slug}</p>,
}));
vi.mock('./Brief.js', () => ({
  Brief: ({ slug }: { slug: string }) => <p>Brief de {slug}</p>,
  ActiviteRecente: ({ slug }: { slug: string }) => <p>Activité de {slug}</p>,
}));
vi.mock('./Prospection.js', () => ({
  PanneauProspection: ({ slug }: { slug: string }) => <p>Prospection de {slug}</p>,
}));

import { EssentielContext } from '../shell/essentiel.js';
import { Cockpit } from './Cockpit.js';

const essentiel = () =>
  render(
    <EssentielContext.Provider value>
      <Cockpit slug="demo" />
    </EssentielContext.Provider>,
  );
const compteurs = (demandes = 0) => ({
  demande_envoyee: demandes,
  demande_recue: 0,
  message_envoye: 0,
  reponse_recue: 0,
});
const indicateurs = (jour = 0, semaine = 0) => ({
  jour: compteurs(jour),
  semaine: compteurs(semaine),
  quotaJour: 8,
  restantAujourdhui: 8,
  pause: false,
});
const ligne = () => screen.findByRole('link', { name: 'Activité Prospection du jour' });
const pastilleInbox = (nom: RegExp | string = /Inbox/) =>
  screen.findByRole('button', { name: nom });

describe('Cockpit', () => {
  beforeEach(() => {
    api.fetchCompteurRdv.mockResolvedValue(0);
    api.fetchIndicateursSalesnav.mockRejectedValue(new Error('indisponible'));
    api.fetchPipeline.mockResolvedValue({
      etapes: [
        { id: 'detection', label: 'Détection' },
        { id: 'prospection', label: 'Prospection' },
        { id: 'qualification', label: 'Qualification' },
      ],
      inactiviteJours: 14,
      opportunites: [],
    });
  });
  afterEach(() => {
    cleanup();
    vi.resetAllMocks();
  });

  it("résume l'Inbox en une pastille, sans l'afficher", async () => {
    api.fetchCompteurInbox.mockResolvedValue(3);
    render(<Cockpit slug="simatis" />);
    expect((await pastilleInbox('Inbox 3 à traiter')).classList.contains('attention')).toBe(true);
    expect(screen.queryByText('Inbox de simatis')).toBeNull();
  });

  it("annonce le compteur de l'Inbox aux lecteurs d'écran avec son nom, d'un seul bloc", async () => {
    api.fetchCompteurInbox.mockResolvedValue(3);
    render(<Cockpit slug="simatis" />);
    await screen.findByText('3 à traiter');
    const annonce = screen.getByRole('status');
    expect(annonce.getAttribute('aria-atomic')).toBe('true');
    expect(annonce.textContent).toContain('Inbox');
    expect(annonce.textContent).toContain('3 à traiter');
  });

  it("confie à la journée de Mon activité les pastilles, l'état commercial et les onglets", async () => {
    api.fetchCompteurInbox.mockResolvedValue(0);
    render(<Cockpit slug="simatis" propre />);
    const signaux = screen.getByRole('group', { name: 'Signaux' });
    expect(within(signaux).getByRole('button', { name: /Inbox/ })).toBeTruthy();
    expect(within(signaux).getByRole('button', { name: 'Planifier la semaine' })).toBeTruthy();
    expect(screen.getByRole('region', { name: 'État du Radar et du Pipeline' })).toBeTruthy();
    const onglets = screen.getAllByRole('tab').map((t) => t.textContent);
    expect(onglets).toEqual([
      'Relances',
      'Activité récente',
      'Prospection du jour',
      'Enregistrements',
    ]);
    // Un seul exemplaire de l'état commercial et de l'Inbox.
    expect(screen.getAllByRole('region', { name: 'État du Radar et du Pipeline' })).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: /Inbox/ })).toHaveLength(1);
    await pastilleInbox('Inbox rien à traiter');
  });

  it('signale les rendez-vous à confirmer dans Mon activité seulement', async () => {
    api.fetchCompteurInbox.mockResolvedValue(0);
    api.fetchCompteurRdv.mockResolvedValue(2);
    render(<Cockpit slug="simatis" propre />);
    const lien = await screen.findByRole('link', { name: '2 rendez-vous à confirmer' });
    expect(lien.getAttribute('href')).toBe('#/simatis/rendez-vous');
    cleanup();
    render(<Cockpit slug="mandat-a" />);
    await pastilleInbox();
    expect(api.fetchCompteurRdv).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('link', { name: /à confirmer/ })).toBeNull();
  });

  it('propose de planifier la semaine depuis Mon activité seulement', async () => {
    api.fetchCompteurInbox.mockResolvedValue(0);
    render(<Cockpit slug="mandat-a" />);
    await pastilleInbox();
    expect(screen.queryByRole('button', { name: 'Planifier la semaine' })).toBeNull();
  });

  it("garde le cockpit d'un mandat sans programme du jour, avec son brief et ses onglets", async () => {
    api.fetchCompteurInbox.mockResolvedValue(0);
    render(<Cockpit slug="mandat-a" />);
    expect(screen.queryByText(/Journée de/)).toBeNull();
    expect(screen.getByText('Brief de mandat-a')).toBeTruthy();
    expect(screen.getAllByRole('tab')).toHaveLength(4);
    await pastilleInbox();
  });

  it("n'ouvre qu'un onglet à la fois, et change d'onglet aux flèches", async () => {
    api.fetchCompteurInbox.mockResolvedValue(0);
    render(<Cockpit slug="simatis" />);
    expect(screen.getByText('Aide à la relance de simatis')).toBeTruthy();
    expect(screen.queryByText('Enregistrements de simatis')).toBeNull();
    fireEvent.click(screen.getByRole('tab', { name: 'Enregistrements' }));
    expect(screen.getByText('Enregistrements de simatis')).toBeTruthy();
    expect(screen.queryByText('Aide à la relance de simatis')).toBeNull();
    fireEvent.keyDown(screen.getByRole('tab', { name: 'Enregistrements' }), { key: 'ArrowRight' });
    expect(screen.getByRole('tab', { name: 'Relances' }).getAttribute('aria-selected')).toBe(
      'true',
    );
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'Relances' }));
    await pastilleInbox();
  });

  it("ouvre l'Inbox dans une fenêtre, et la referme en prévenant l'écran", async () => {
    api.fetchCompteurInbox.mockResolvedValue(3);
    const onFerme = vi.fn();
    render(<Cockpit slug="simatis" onFerme={onFerme} />);
    fireEvent.click(await pastilleInbox('Inbox 3 à traiter'));
    const fenetre = screen.getByRole('dialog', { name: 'Inbox' });
    expect(fenetre.textContent).toContain('Inbox de simatis');
    fireEvent.click(screen.getByRole('button', { name: 'Fermer' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(onFerme).toHaveBeenCalledOnce();
  });

  it("reste discrète quand l'Inbox est vide", async () => {
    api.fetchCompteurInbox.mockResolvedValue(0);
    render(<Cockpit slug="simatis" />);
    const pastille = await pastilleInbox('Inbox rien à traiter');
    expect(pastille.classList.contains('attention')).toBe(false);
  });

  it("ouvre l'Inbox quand l'en-tête demande un ajout", async () => {
    api.fetchCompteurInbox.mockResolvedValue(0);
    const { rerender } = render(<Cockpit slug="simatis" />);
    expect(screen.queryByRole('dialog')).toBeNull();
    rerender(<Cockpit slug="simatis" ajoutOuvert />);
    expect(await screen.findByRole('dialog', { name: 'Inbox' })).toBeTruthy();
  });

  it('reste utilisable quand le compteur est indisponible', async () => {
    api.fetchCompteurInbox.mockRejectedValue(new Error('hors ligne'));
    render(<Cockpit slug="simatis" />);
    fireEvent.click(await pastilleInbox());
    expect(screen.getByRole('dialog', { name: 'Inbox' })).toBeTruthy();
  });

  it("affiche l'état du Radar et du Pipeline avec les alertes utiles", async () => {
    api.fetchCompteurInbox.mockResolvedValue(0);
    api.fetchPipeline.mockResolvedValue({
      etapes: [
        { id: 'detection', label: 'Détection' },
        { id: 'prospection', label: 'Prospection' },
        { id: 'qualification', label: 'Qualification' },
      ],
      inactiviteJours: 14,
      opportunites: [
        {
          id: 'r1',
          etape: 'detection',
          clos: null,
          tentatives: 3,
          radar: 'sans_reponse',
          radarEtapeManuelle: null,
        },
        {
          id: 'r2',
          etape: 'prospection',
          clos: null,
          tentatives: 1,
          radar: 'repondu',
          radarEtapeManuelle: null,
        },
        {
          id: 'p1',
          etape: 'qualification',
          clos: null,
          joursInactif: 18,
          prochaine: { echeance: '2026-11-19', enRetard: true },
        },
      ],
    });
    render(<Cockpit slug="simatis" />);
    const etat = await screen.findByRole('region', { name: 'État du Radar et du Pipeline' });
    const radar = etat.querySelector<HTMLAnchorElement>('a[href="#/simatis/radar"]')!;
    const pipeline = etat.querySelector<HTMLAnchorElement>('a[href="#/simatis/pipeline"]')!;
    expect(radar.textContent).toMatch(/Radaraffaires actives2à relancer1a répondu1/);
    expect(pipeline.textContent).toMatch(/Pipelineaffaire ouverte1inactive1action en retard1/);
  });

  it("met la date du jour tout en haut, avant l'Inbox", async () => {
    api.fetchCompteurInbox.mockResolvedValue(0);
    render(<Cockpit slug="simatis" />);
    const date = new Date().toLocaleDateString('fr-FR', {
      timeZone: 'Europe/Paris',
      weekday: 'long',
      day: 'numeric',
      month: 'long',
    });
    const titre = screen.getByRole('heading', { name: date });
    const inbox = await pastilleInbox();
    expect(titre.compareDocumentPosition(inbox) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByText('Aide à la relance de simatis')).toBeTruthy();
  });

  it("affiche sous l'état commercial la barre SalesNav avec les quatre chiffres du jour", async () => {
    api.fetchCompteurInbox.mockResolvedValue(0);
    api.fetchIndicateursSalesnav.mockResolvedValue({
      jour: { demande_envoyee: 5, demande_recue: 2, message_envoye: 3, reponse_recue: 1 },
      semaine: { demande_envoyee: 20, demande_recue: 7, message_envoye: 11, reponse_recue: 4 },
      quotaJour: 8,
      restantAujourdhui: 3,
      pause: false,
    });
    render(<Cockpit slug="simatis" />);
    const barre = await screen.findByRole('link', { name: 'Activité SalesNav du jour' });
    expect(barre.getAttribute('href')).toBe('#/simatis/radar/ouvrir/salesnav');
    expect(barre.textContent).toContain('demandes envoyées');
    expect(barre.textContent).toContain('demandes reçues');
    expect(barre.textContent).toContain('messages envoyés');
    expect(barre.textContent).toContain('réponses reçues');
    expect(barre.textContent).toContain('20 sur 7 jours');
    expect(barre.textContent).toContain('5 / 8 par jour');
  });

  it("n'affiche pas la barre SalesNav quand les chiffres ne sont pas disponibles", async () => {
    api.fetchCompteurInbox.mockResolvedValue(0);
    render(<Cockpit slug="simatis" />);
    await screen.findByRole('region', { name: 'État du Radar et du Pipeline' });
    await waitFor(() => expect(api.fetchIndicateursSalesnav).toHaveBeenCalled());
    expect(screen.queryByRole('link', { name: 'Activité SalesNav du jour' })).toBeNull();
  });

  it('essentiel : nomme la pastille et la fenêtre « À traiter »', async () => {
    api.fetchCompteurInbox.mockResolvedValue(3);
    essentiel();
    fireEvent.click(await pastilleInbox('À traiter 3 en attente'));
    expect(screen.getByRole('dialog', { name: 'À traiter' })).toBeTruthy();
  });

  it('essentiel : dit qu’il n’y a rien en attente', async () => {
    api.fetchCompteurInbox.mockResolvedValue(0);
    essentiel();
    expect(await screen.findByText('rien en attente')).toBeTruthy();
  });

  it('essentiel : prospection pas encore connectée quand les chiffres manquent', async () => {
    api.fetchCompteurInbox.mockResolvedValue(0);
    essentiel();
    expect((await ligne()).textContent).toContain('pas encore connectée');
  });

  it('essentiel : prospection pas encore connectée sans aucune activité sur 7 jours', async () => {
    api.fetchCompteurInbox.mockResolvedValue(0);
    api.fetchIndicateursSalesnav.mockResolvedValue(indicateurs(0, 0));
    essentiel();
    const barre = await ligne();
    expect(barre.textContent).toContain('pas encore connectée');
    expect(barre.textContent).not.toContain('par jour');
  });

  it('essentiel : montre les chiffres dès qu’il y a eu une activité dans la semaine', async () => {
    api.fetchCompteurInbox.mockResolvedValue(0);
    api.fetchIndicateursSalesnav.mockResolvedValue(indicateurs(0, 4));
    essentiel();
    const barre = await ligne();
    expect(barre.textContent).toContain('4 sur 7 jours');
    expect(barre.textContent).not.toContain('pas encore connectée');
    expect(barre.textContent).not.toContain('SalesNav');
  });

  it('essentiel : n’annonce rien tant que les chiffres se chargent', async () => {
    api.fetchCompteurInbox.mockResolvedValue(0);
    api.fetchIndicateursSalesnav.mockReturnValue(new Promise(() => undefined));
    essentiel();
    await waitFor(() => expect(api.fetchIndicateursSalesnav).toHaveBeenCalled());
    expect(screen.queryByRole('link', { name: 'Activité Prospection du jour' })).toBeNull();
  });
});
