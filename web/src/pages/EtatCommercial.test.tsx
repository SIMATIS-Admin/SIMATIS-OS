// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ fetchPipeline: vi.fn(), fetchIndicateursSalesnav: vi.fn() }));
vi.mock('../api.js', () => api);

import { EssentielContext } from '../shell/essentiel.js';
import { EtatCommercial } from './EtatCommercial.js';

const essentiel = () =>
  render(
    <EssentielContext.Provider value>
      <EtatCommercial slug="demo" />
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

describe('État commercial', () => {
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

  it("affiche l'état du Radar et du Pipeline avec les alertes utiles", async () => {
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
    render(<EtatCommercial slug="simatis" />);
    const etat = await screen.findByRole('region', { name: 'État du Radar et du Pipeline' });
    // Le cadre s'affiche avant ses liens, qui attendent le pipeline.
    const lien = (ecran: string) =>
      waitFor(() => {
        const a = etat.querySelector(`a[href="#/simatis/${ecran}"]`);
        if (!a) throw new Error(`lien ${ecran} absent`);
        return a;
      });
    const radar = await lien('radar');
    const pipeline = await lien('pipeline');
    expect(radar.textContent).toMatch(/Radaraffaires actives2à relancer1a répondu1/);
    expect(pipeline.textContent).toMatch(/Pipelineaffaire ouverte1inactive1action en retard1/);
  });

  it('affiche la barre SalesNav avec les quatre chiffres du jour', async () => {
    api.fetchIndicateursSalesnav.mockResolvedValue({
      jour: { demande_envoyee: 5, demande_recue: 2, message_envoye: 3, reponse_recue: 1 },
      semaine: { demande_envoyee: 20, demande_recue: 7, message_envoye: 11, reponse_recue: 4 },
      quotaJour: 8,
      restantAujourdhui: 3,
      pause: false,
    });
    render(<EtatCommercial slug="simatis" />);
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
    render(<EtatCommercial slug="simatis" />);
    await screen.findByRole('region', { name: 'État du Radar et du Pipeline' });
    await waitFor(() => expect(api.fetchIndicateursSalesnav).toHaveBeenCalled());
    expect(screen.queryByRole('link', { name: 'Activité SalesNav du jour' })).toBeNull();
  });

  it('essentiel : prospection pas encore connectée quand les chiffres manquent', async () => {
    essentiel();
    expect((await ligne()).textContent).toContain('pas encore connectée');
  });

  it('essentiel : prospection pas encore connectée sans aucune activité sur 7 jours', async () => {
    api.fetchIndicateursSalesnav.mockResolvedValue(indicateurs(0, 0));
    essentiel();
    const barre = await ligne();
    expect(barre.textContent).toContain('pas encore connectée');
    expect(barre.textContent).not.toContain('par jour');
  });

  it('essentiel : montre les chiffres dès qu’il y a eu une activité dans la semaine', async () => {
    api.fetchIndicateursSalesnav.mockResolvedValue(indicateurs(0, 4));
    essentiel();
    const barre = await ligne();
    expect(barre.textContent).toContain('4 sur 7 jours');
    expect(barre.textContent).not.toContain('pas encore connectée');
    expect(barre.textContent).not.toContain('SalesNav');
  });

  it('essentiel : n’annonce rien tant que les chiffres se chargent', async () => {
    api.fetchIndicateursSalesnav.mockReturnValue(new Promise(() => undefined));
    essentiel();
    await waitFor(() => expect(api.fetchIndicateursSalesnav).toHaveBeenCalled());
    expect(screen.queryByRole('link', { name: 'Activité Prospection du jour' })).toBeNull();
  });
});
