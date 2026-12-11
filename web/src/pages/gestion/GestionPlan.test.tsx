// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CascadeMois, PlanCompletGestion } from '../../api.js';
import { GestionPlan } from './GestionPlan.js';

// Données fictives : aucun lieu, montant ni client réels.
const lieuId = '11111111-1111-4111-8111-111111111111';
const plan = (surcharge: Partial<PlanCompletGestion> = {}): PlanCompletGestion => ({
  plan: { annee: 2031, trajets: [], abonnements: [] },
  remuneration: {
    actif: true,
    netMensuelCents: 150_000,
    tauxCotisations: 45,
    minimumAnnuelCents: 120_000,
    paliers: [],
  },
  remunerationParDefaut: {
    actif: true,
    netMensuelCents: 0,
    tauxCotisations: 45,
    minimumAnnuelCents: 120_000,
    paliers: [],
  },
  lieux: [{ id: lieuId, nom: 'Lieu fictif', distanceKm: 100 }],
  vehicule: { id: 'v1', libelle: 'Voiture' },
  baremeValide: true,
  ...surcharge,
});
const cascade = (surcharge: Partial<CascadeMois> = {}): CascadeMois => ({
  mois: '2031-01',
  encaisseCalculeHtCents: 482_000,
  encaisseHtCents: 482_000,
  fraisSocieteHtCents: 70_000,
  fraisRembourses: {
    ikCents: 24_000,
    peagesPrevusCents: 5_600,
    fraisAvancesCents: 40_000,
    totalCents: 69_600,
  },
  netCents: 150_000,
  urssafCents: 67_500,
  resteSocieteCents: 124_900,
  comptePersoCents: 219_600,
  avertissements: ['Pipe non compté : avertissement fictif.'],
  ...surcharge,
});

type Appel = { url: string; method: string; corps: unknown };
let appels: Appel[] = [];
let donnees = plan();

beforeEach(() => {
  appels = [];
  donnees = plan();
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      appels.push({
        url,
        method,
        corps: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
      });
      const corps = url.includes('/plan/cascade')
        ? cascade()
        : method === 'PUT'
          ? donnees
          : donnees;
      return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(corps) });
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const cascades = () => appels.filter((a) => a.url.includes('/plan/cascade'));
const envois = () => appels.filter((a) => a.method === 'PUT');

describe('GestionPlan', () => {
  it('affiche ce qui arrive sur le compte perso et chaque marche de la cascade', async () => {
    render(<GestionPlan slug="simatis" />);
    expect(await screen.findByText(/Arrive sur votre compte perso/)).toBeTruthy();
    expect(screen.getByTestId('compte-perso').textContent).toMatch(/2\s?196 €/);
    expect(screen.getByTestId('marche-reste').textContent).toMatch(/1\s?249 €/);
    expect(screen.getByText(/Pipe non compté/)).toBeTruthy();
    // Le premier mois de l'année du plan, tant que l'année du plan n'est pas l'année en cours.
    expect(cascades()[0]!.url).toContain('mois=2031-01');
  });

  it('le curseur recalcule la cascade sans rien enregistrer', async () => {
    render(<GestionPlan slug="simatis" />);
    const curseur = await screen.findByLabelText('Rémunération nette mensuelle (€)');
    fireEvent.change(curseur, { target: { value: '2000' } });
    await waitFor(() => expect(cascades().some((a) => a.url.includes('net=200000'))).toBe(true));
    const essai = cascades().find((a) => a.url.includes('net=200000'))!;
    expect(essai.url).toContain('taux=45');
    expect(essai.url).toContain('minimum=120000');
    expect(essai.url).toContain('actif=1');
    expect(envois()).toHaveLength(0);
  });

  it('un encaissé forcé est envoyé, et « Revenir au calculé » le retire', async () => {
    render(<GestionPlan slug="simatis" />);
    const champ = await screen.findByLabelText('Encaissé du mois, HT (€)');
    fireEvent.change(champ, { target: { value: '5000' } });
    await waitFor(() =>
      expect(cascades().some((a) => a.url.includes('encaisse=500000'))).toBe(true),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Revenir au calculé' }));
    await waitFor(() => expect((champ as HTMLInputElement).value).toBe(''));
    await waitFor(() => expect(cascades().at(-1)!.url).not.toContain('encaisse='));
  });

  it('Enregistrer envoie la rémunération et le plan ensemble', async () => {
    render(<GestionPlan slug="simatis" />);
    fireEvent.change(await screen.findByLabelText('Rémunération nette mensuelle (€)'), {
      target: { value: '1800' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => expect(envois()).toHaveLength(1));
    expect(envois()[0]).toMatchObject({
      url: '/api/i/simatis/gestion/plan',
      corps: {
        plan: { annee: 2031, trajets: [], abonnements: [] },
        remuneration: {
          actif: true,
          netMensuelCents: 180_000,
          tauxCotisations: 45,
          minimumAnnuelCents: 120_000,
          paliers: [],
        },
      },
    });
  });

  it('ajoute un trajet type et un abonnement « si je signe » au plan enregistré', async () => {
    render(<GestionPlan slug="simatis" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Ajouter un trajet type' }));
    fireEvent.change(screen.getByLabelText('Aller-retours par mois'), { target: { value: '4' } });
    fireEvent.change(screen.getByLabelText('Péage par aller-retour (€)'), {
      target: { value: '14' },
    });
    fireEvent.change(screen.getByLabelText('Billet refacturé par aller-retour (€)'), {
      target: { value: '80' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Ajouter un abonnement' }));
    fireEvent.change(screen.getByLabelText('Libellé de l’abonnement'), {
      target: { value: 'Abonnement fictif' },
    });
    fireEvent.change(screen.getByLabelText('Montant mensuel HT de l’abonnement (€)'), {
      target: { value: '500' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => expect(envois()).toHaveLength(1));
    const corps = envois()[0]!.corps as { plan: PlanCompletGestion['plan'] };
    expect(corps.plan.trajets).toEqual([
      {
        lieuId,
        allersRetoursParMois: 4,
        depuis: '2031-01',
        peageCents: 1_400,
        refactureHtCents: 8_000,
      },
    ]);
    expect(corps.plan.abonnements).toMatchObject([
      { libelle: 'Abonnement fictif', montantMensuelHtCents: 50_000, depuis: '2031-01' },
    ]);
  });

  it('sans lieu IK, dit où en ajouter au lieu de proposer un trajet vide', async () => {
    donnees = plan({ lieux: [] });
    render(<GestionPlan slug="simatis" />);
    expect(await screen.findByText(/Ajoutez d’abord un lieu/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Ajouter un trajet type' })).toBeNull();
  });

  it('sans rémunération enregistrée, le curseur fait quand même varier la cascade', async () => {
    donnees = plan({ remuneration: null });
    render(<GestionPlan slug="simatis" />);
    fireEvent.change(await screen.findByLabelText('Rémunération nette mensuelle (€)'), {
      target: { value: '2000' },
    });
    await waitFor(() => expect(cascades().some((a) => a.url.includes('net=200000'))).toBe(true));
    expect(cascades().find((a) => a.url.includes('net=200000'))!.url).toContain('actif=1');
  });

  it('refuse un taux hors de 0 à 100 % sans rien envoyer', async () => {
    render(<GestionPlan slug="simatis" />);
    fireEvent.change(await screen.findByLabelText('Cotisations (% du net)'), {
      target: { value: '120' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(envois()).toHaveLength(0);
  });

  it('signale l’absence de barème validé', async () => {
    donnees = plan({ baremeValide: false });
    render(<GestionPlan slug="simatis" />);
    expect(await screen.findByText(/pas de barème validé/i)).toBeTruthy();
  });
});
