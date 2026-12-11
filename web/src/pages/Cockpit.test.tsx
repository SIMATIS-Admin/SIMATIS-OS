// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({
  fetchCompteurInbox: vi.fn(),
  fetchPipeline: vi.fn(),
  fetchIndicateursSalesnav: vi.fn(),
}));
vi.mock('../api.js', () => api);
vi.mock('./Inbox.js', () => ({ Inbox: ({ slug }: { slug: string }) => <p>Inbox de {slug}</p> }));
vi.mock('../visio/Enregistrements.js', () => ({
  Enregistrements: ({ slug }: { slug: string }) => <p>Enregistrements de {slug}</p>,
}));
vi.mock('./cockpit/Journee.js', () => ({
  Journee: ({ slug, rail }: { slug: string; rail?: ReactNode }) => (
    <>
      <p>Journée de {slug}</p>
      {rail}
    </>
  ),
}));
vi.mock('./AideRelance.js', () => ({
  AideRelance: ({ slug }: { slug: string }) => <p>Aide à la relance de {slug}</p>,
}));
vi.mock('./Brief.js', () => ({
  Brief: ({ slug, children }: { slug: string; children?: ReactNode }) => (
    <>
      <p>Brief de {slug}</p>
      {children}
    </>
  ),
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

describe('Cockpit', () => {
  beforeEach(() => {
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

  it("montre le brief du jour et replie l'Inbox en un bandeau, sans l'afficher", async () => {
    api.fetchCompteurInbox.mockResolvedValue(3);
    render(<Cockpit slug="simatis" />);
    expect(screen.getByRole('region', { name: 'Brief du jour' }).textContent).toContain(
      'Brief de simatis',
    );
    expect(await screen.findByText('3 à traiter')).toBeTruthy();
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

  it("range l'Inbox et les enregistrements dans la colonne de la journée pour Mon activité", async () => {
    api.fetchCompteurInbox.mockResolvedValue(0);
    render(<Cockpit slug="simatis" propre />);
    const journee = screen.getByText('Journée de simatis');
    const inbox = await screen.findByRole('region', { name: 'Inbox' });
    expect(journee.compareDocumentPosition(inbox) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // Un seul exemplaire des raccourcis, rangés en colonne étroite.
    expect(screen.getAllByText('Enregistrements de simatis')).toHaveLength(1);
    expect(inbox.closest('.cockpit-raccourcis')?.classList.contains('en-rail')).toBe(true);
  });

  it('garde les raccourcis en deux colonnes sous la date pour un mandat', async () => {
    api.fetchCompteurInbox.mockResolvedValue(0);
    render(<Cockpit slug="mandat-a" />);
    const inbox = await screen.findByRole('region', { name: 'Inbox' });
    expect(inbox.closest('.cockpit-raccourcis')?.classList.contains('en-rail')).toBe(false);
    expect(document.querySelector('.cockpit-date')?.textContent).toMatch(/\d/);
  });

  it('propose de planifier la semaine depuis Mon activité seulement', async () => {
    api.fetchCompteurInbox.mockResolvedValue(0);
    render(<Cockpit slug="simatis" propre />);
    expect(await screen.findByRole('region', { name: 'Semaine à planifier' })).toBeTruthy();
    cleanup();
    render(<Cockpit slug="mandat-a" />);
    await screen.findByRole('region', { name: 'Inbox' });
    expect(screen.queryByRole('region', { name: 'Semaine à planifier' })).toBeNull();
  });

  it("garde le cockpit d'un mandat sans programme du jour", () => {
    api.fetchCompteurInbox.mockResolvedValue(0);
    render(<Cockpit slug="mandat-a" />);
    expect(screen.queryByText(/Journée de/)).toBeNull();
  });

  it('montre les enregistrements de visio dans le cockpit', () => {
    api.fetchCompteurInbox.mockResolvedValue(0);
    render(<Cockpit slug="simatis" />);
    expect(screen.getByText('Enregistrements de simatis')).toBeTruthy();
  });

  it("ouvre l'Inbox dans une fenêtre, et la referme en prévenant l'écran", async () => {
    api.fetchCompteurInbox.mockResolvedValue(3);
    const onFerme = vi.fn();
    render(<Cockpit slug="simatis" onFerme={onFerme} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Ouvrir' }));
    const fenetre = screen.getByRole('dialog', { name: 'Inbox' });
    expect(fenetre.textContent).toContain('Inbox de simatis');
    fireEvent.click(screen.getByRole('button', { name: 'Fermer' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(onFerme).toHaveBeenCalledOnce();
  });

  it("n'occupe presque rien quand l'Inbox est vide", async () => {
    api.fetchCompteurInbox.mockResolvedValue(0);
    render(<Cockpit slug="simatis" />);
    const bandeau = await screen.findByRole('region', { name: 'Inbox' });
    await waitFor(() => expect(bandeau.textContent).toContain('Rien à traiter'));
    expect(bandeau.classList.contains('vide')).toBe(true);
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
    expect(await screen.findByRole('button', { name: 'Ouvrir' })).toBeTruthy();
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
    const inbox = await screen.findByText('Rien à traiter');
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

  it('essentiel : nomme le bandeau et la fenêtre « À traiter »', async () => {
    api.fetchCompteurInbox.mockResolvedValue(3);
    essentiel();
    expect(screen.getByRole('region', { name: 'À traiter' })).toBeTruthy();
    expect(await screen.findByText('3 en attente')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Ouvrir' }));
    expect(screen.getByRole('dialog', { name: 'À traiter' })).toBeTruthy();
  });

  it('essentiel : dit qu’il n’y a rien en attente', async () => {
    api.fetchCompteurInbox.mockResolvedValue(0);
    essentiel();
    expect(await screen.findByText('Rien en attente')).toBeTruthy();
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
