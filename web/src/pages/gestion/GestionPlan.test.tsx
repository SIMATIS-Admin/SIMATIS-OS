// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CascadeMois, LigneCascadeGestion, PlanCompletGestion } from '../../api.js';
import { GestionPlan } from './GestionPlan.js';

// Données fictives : aucun lieu, montant ni client réels.
const lieuId = '11111111-1111-4111-8111-111111111111';
const autreLieuId = '22222222-2222-4222-8222-222222222222';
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
  lieux: [
    { id: lieuId, nom: 'Lieu fictif', distanceKm: 100 },
    { id: autreLieuId, nom: 'Autre lieu fictif', distanceKm: 50 },
  ],
  vehicule: { id: 'v1', libelle: 'Voiture' },
  baremeValide: true,
  ...surcharge,
});

const ligne = (p: Partial<LigneCascadeGestion>): LigneCascadeGestion => ({
  cle: 'revenu:r1',
  libelle: 'Abonnement client fictif',
  detail: 'abonnement, récurrente',
  nature: null,
  montantCents: 50_000,
  montantInitialCents: 50_000,
  ajuste: null,
  origine: { kind: 'revenu', id: 'r1', type: 'abonnement', recurrente: true, tvaCents: null },
  ...p,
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
  detail: {
    recettes: [
      ligne({}),
      ligne({
        cle: 'plan:forfait:0',
        libelle: 'Forfait de déplacement : Lieu fictif',
        detail: '4 aller-retours × 80 €',
        montantCents: 32_000,
        montantInitialCents: 32_000,
        origine: null,
      }),
    ],
    fraisSociete: [
      ligne({
        cle: 'depense:d1',
        libelle: 'Outil fictif',
        detail: 'logiciel',
        montantCents: 60_000,
        montantInitialCents: 60_000,
        origine: {
          kind: 'depense',
          id: 'd1',
          type: 'logiciel',
          recurrente: true,
          tvaCents: 12_000,
        },
      }),
    ],
    fraisRembourses: [
      ligne({
        cle: 'plan:ik:0',
        libelle: 'IK : Lieu fictif',
        detail: '4 aller-retours × 100 km = 400 km',
        nature: 'ik',
        montantCents: 24_000,
        montantInitialCents: 24_000,
        origine: null,
      }),
      ligne({
        cle: 'depense:d2',
        libelle: 'Loyer fictif',
        detail: 'avancé par vous',
        nature: 'avance',
        montantCents: 40_000,
        montantInitialCents: 40_000,
        origine: { kind: 'depense', id: 'd2', type: null, recurrente: true, tvaCents: null },
      }),
    ],
  },
  ...surcharge,
});

type Appel = { url: string; method: string; corps: Record<string, unknown> | undefined };
let appels: Appel[] = [];
let donnees = plan();
let reponseCascade = cascade();

beforeEach(() => {
  appels = [];
  donnees = plan();
  reponseCascade = cascade();
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      appels.push({
        url,
        method,
        corps:
          typeof init?.body === 'string'
            ? (JSON.parse(init.body) as Record<string, unknown>)
            : undefined,
      });
      const corps = url.includes('/plan/cascade')
        ? reponseCascade
        : /gestion\/(revenus|depenses)\//.test(url)
          ? { ok: true }
          : donnees;
      return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(corps) });
    }),
  );
  vi.stubGlobal(
    'confirm',
    vi.fn(() => true),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const cascades = () => appels.filter((a) => a.url.includes('/plan/cascade'));
const derniere = () => cascades().at(-1)!.corps!;
const envois = () => appels.filter((a) => a.url.endsWith('/gestion/plan') && a.method === 'PUT');
const ligneDe = (libelle: string) => screen.getByText(libelle).closest('tr')!;

describe('GestionPlan : lecture', () => {
  it('présente quatre étapes avec leurs lignes et leurs sous-totaux', async () => {
    render(<GestionPlan slug="simatis" />);
    expect(await screen.findByRole('heading', { name: /1\. Ce qui rentre/ })).toBeTruthy();
    expect(screen.getByRole('heading', { name: /2\. Frais de la société/ })).toBeTruthy();
    expect(
      screen.getByRole('heading', { name: /3\. Ce qui vous est reversé en frais/ }),
    ).toBeTruthy();
    expect(screen.getByRole('heading', { name: /4\. Votre rémunération/ })).toBeTruthy();
    for (const l of [
      'Abonnement client fictif',
      'Forfait de déplacement : Lieu fictif',
      'Outil fictif',
      'IK : Lieu fictif',
      'Loyer fictif',
    ])
      expect(screen.getByText(l)).toBeTruthy();
    expect(screen.getByText('4 aller-retours × 100 km = 400 km')).toBeTruthy();
    expect(screen.getByTestId('sous-total-frais').textContent).toMatch(/640 €/);
    expect(screen.getByTestId('compte-perso').textContent).toMatch(/2\s?196 €/);
    expect(screen.getByTestId('marche-reste').textContent).toMatch(/1\s?249 €/);
    expect(screen.getByText(/Pipe non compté/)).toBeTruthy();
    // Le premier mois de l'année du plan, tant que l'année du plan n'est pas l'année en cours.
    expect(cascades()[0]!.corps!.mois).toBe('2031-01');
  });

  it('signale l’absence de barème validé', async () => {
    donnees = plan({ baremeValide: false });
    render(<GestionPlan slug="simatis" />);
    expect(await screen.findByText(/pas de barème validé/i)).toBeTruthy();
  });
});

describe('GestionPlan : simulation des lignes de Gestion', () => {
  it('décocher une ligne l’exclut du calcul, sans rien modifier dans Gestion', async () => {
    render(<GestionPlan slug="simatis" />);
    await screen.findByText('Abonnement client fictif');
    fireEvent.click(screen.getByLabelText('Compter Abonnement client fictif'));
    await waitFor(() =>
      expect(derniere().ajustements).toEqual([{ cle: 'revenu:r1', exclu: true }]),
    );
    expect(
      appels.filter((a) => a.method !== 'GET' && !a.url.includes('/plan/cascade')),
    ).toHaveLength(0);
  });

  it('changer un montant l’envoie en simulation, et « Revenir au montant » le retire', async () => {
    render(<GestionPlan slug="simatis" />);
    await screen.findByText('Outil fictif');
    fireEvent.change(screen.getByLabelText('Montant de Outil fictif (€)'), {
      target: { value: '300' },
    });
    await waitFor(() =>
      expect(derniere().ajustements).toEqual([{ cle: 'depense:d1', montantCents: 30_000 }]),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Revenir au montant de Outil fictif' }));
    await waitFor(() => expect(derniere().ajustements).toEqual([]));
  });

  it('« Appliquer dans Gestion » reporte un montant de recette dans la série, puis recalcule', async () => {
    reponseCascade = cascade({
      detail: {
        ...cascade().detail,
        recettes: [
          ligne({ montantCents: 30_000, ajuste: 'modifie' }),
          cascade().detail.recettes[1]!,
        ],
      },
    });
    render(<GestionPlan slug="simatis" />);
    fireEvent.click(
      await screen.findByRole('button', {
        name: 'Appliquer dans Gestion : Abonnement client fictif',
      }),
    );
    await waitFor(() =>
      expect(appels.find((a) => a.method === 'PATCH')).toMatchObject({
        url: '/api/i/simatis/gestion/revenus/r1',
        corps: { montantHtCents: 30_000 },
      }),
    );
    // Le montant est désormais celui de Gestion : plus de simulation à garder.
    await waitFor(() => expect(derniere().ajustements).toEqual([]));
  });

  it('pour une dépense, le montant hors taxes est reporté toutes taxes comprises', async () => {
    reponseCascade = cascade({
      detail: {
        ...cascade().detail,
        fraisSociete: [
          { ...cascade().detail.fraisSociete[0]!, montantCents: 30_000, ajuste: 'modifie' },
        ],
      },
    });
    render(<GestionPlan slug="simatis" />);
    fireEvent.click(
      await screen.findByRole('button', { name: 'Appliquer dans Gestion : Outil fictif' }),
    );
    await waitFor(() =>
      expect(appels.find((a) => a.method === 'PATCH')).toMatchObject({
        url: '/api/i/simatis/gestion/depenses/d1',
        corps: { montantTtcCents: 42_000, tvaCents: 12_000 },
      }),
    );
  });

  it('« Supprimer de Gestion » archive la série après confirmation', async () => {
    render(<GestionPlan slug="simatis" />);
    await screen.findByText('Loyer fictif');
    fireEvent.click(screen.getByRole('button', { name: 'Supprimer de Gestion : Loyer fictif' }));
    await waitFor(() =>
      expect(appels.find((a) => a.method === 'DELETE')).toMatchObject({
        url: '/api/i/simatis/gestion/depenses/d2',
      }),
    );
  });

  it('ne supprime rien si la confirmation est annulée', async () => {
    vi.stubGlobal(
      'confirm',
      vi.fn(() => false),
    );
    render(<GestionPlan slug="simatis" />);
    await screen.findByText('Loyer fictif');
    fireEvent.click(screen.getByRole('button', { name: 'Supprimer de Gestion : Loyer fictif' }));
    expect(appels.find((a) => a.method === 'DELETE')).toBeUndefined();
  });

  it('une ligne du plan n’a ni « Appliquer » ni « Supprimer de Gestion »', async () => {
    render(<GestionPlan slug="simatis" />);
    await screen.findByText('IK : Lieu fictif');
    expect(within(ligneDe('IK : Lieu fictif')).queryByRole('button')).toBeNull();
  });
});

describe('GestionPlan : déplacements types', () => {
  it('propose chaque lieu des IK, prêt à remplir, sans bouton d’ajout', async () => {
    render(<GestionPlan slug="simatis" />);
    expect(await screen.findByLabelText('Aller-retours par mois : Lieu fictif')).toBeTruthy();
    expect(screen.getByLabelText('Aller-retours par mois : Autre lieu fictif')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Ajouter un trajet type' })).toBeNull();
  });

  it('remplir un lieu envoie le trajet dans le plan essayé, sans enregistrer', async () => {
    render(<GestionPlan slug="simatis" />);
    fireEvent.change(await screen.findByLabelText('Aller-retours par mois : Lieu fictif'), {
      target: { value: '4' },
    });
    fireEvent.change(
      screen.getByLabelText('Forfait refacturé par aller-retour (€) : Lieu fictif'),
      { target: { value: '80' } },
    );
    fireEvent.change(screen.getByLabelText('Péage par aller-retour (€) : Lieu fictif'), {
      target: { value: '14' },
    });
    await waitFor(() =>
      expect((derniere().plan as { trajets: unknown[] }).trajets).toEqual([
        {
          lieuId,
          allersRetoursParMois: 4,
          depuis: '2031-01',
          peageCents: 1_400,
          refactureHtCents: 8_000,
        },
      ]),
    );
    expect(envois()).toHaveLength(0);
  });

  it('un lieu déjà dans le plan est repris avec ses valeurs', async () => {
    donnees = plan({
      plan: {
        annee: 2031,
        abonnements: [],
        trajets: [
          {
            lieuId: autreLieuId,
            allersRetoursParMois: 3,
            depuis: '2031-02',
            peageCents: 0,
            refactureHtCents: 3_000,
          },
        ],
      },
    });
    render(<GestionPlan slug="simatis" />);
    const nb = await screen.findByLabelText<HTMLInputElement>(
      'Aller-retours par mois : Autre lieu fictif',
    );
    expect(nb.value).toBe('3');
    expect(
      screen.getByLabelText<HTMLInputElement>(
        'Forfait refacturé par aller-retour (€) : Autre lieu fictif',
      ).value,
    ).toBe('30');
  });

  it('sans lieu IK, dit où en ajouter', async () => {
    donnees = plan({ lieux: [] });
    render(<GestionPlan slug="simatis" />);
    expect(await screen.findByText(/Ajoutez d’abord vos lieux/)).toBeTruthy();
  });
});

describe('GestionPlan : rémunération et enregistrement', () => {
  it('le curseur recalcule la cascade sans rien enregistrer', async () => {
    render(<GestionPlan slug="simatis" />);
    const curseur = await screen.findByLabelText('Rémunération nette mensuelle (€)');
    fireEvent.change(curseur, { target: { value: '2000' } });
    await waitFor(() =>
      expect(derniere()).toMatchObject({ net: 200_000, taux: 45, minimum: 120_000 }),
    );
    expect(derniere().actif).toBe(true);
    expect(envois()).toHaveLength(0);
  });

  it('sans rémunération enregistrée, le curseur fait quand même varier la cascade', async () => {
    donnees = plan({ remuneration: null });
    render(<GestionPlan slug="simatis" />);
    fireEvent.change(await screen.findByLabelText('Rémunération nette mensuelle (€)'), {
      target: { value: '2000' },
    });
    await waitFor(() => expect(derniere()).toMatchObject({ net: 200_000, actif: true }));
  });

  it('un encaissé forcé est envoyé, et « Revenir au calculé » le retire', async () => {
    render(<GestionPlan slug="simatis" />);
    const champ = await screen.findByLabelText('Encaissé du mois, HT (€)');
    fireEvent.change(champ, { target: { value: '5000' } });
    await waitFor(() => expect(derniere().encaisse).toBe(500_000));
    fireEvent.click(screen.getByRole('button', { name: 'Revenir au calculé' }));
    await waitFor(() => expect((champ as HTMLInputElement).value).toBe(''));
    await waitFor(() => expect(derniere().encaisse).toBeUndefined());
  });

  it('Enregistrer envoie la rémunération et les trajets remplis, pas les lieux laissés vides', async () => {
    render(<GestionPlan slug="simatis" />);
    fireEvent.change(await screen.findByLabelText('Rémunération nette mensuelle (€)'), {
      target: { value: '1800' },
    });
    fireEvent.change(screen.getByLabelText('Aller-retours par mois : Lieu fictif'), {
      target: { value: '4' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => expect(envois()).toHaveLength(1));
    expect(envois()[0]!.corps).toMatchObject({
      plan: {
        annee: 2031,
        trajets: [{ lieuId, allersRetoursParMois: 4, depuis: '2031-01' }],
        abonnements: [],
      },
      remuneration: { actif: true, netMensuelCents: 180_000, tauxCotisations: 45 },
    });
    expect((envois()[0]!.corps!.plan as { trajets: unknown[] }).trajets).toHaveLength(1);
  });

  it('une recette hypothétique du plan s’ajoute et s’enregistre', async () => {
    render(<GestionPlan slug="simatis" />);
    fireEvent.click(
      await screen.findByRole('button', { name: 'Ajouter une recette hypothétique' }),
    );
    fireEvent.change(screen.getByLabelText('Libellé de la recette hypothétique'), {
      target: { value: 'Hypothèse fictive' },
    });
    fireEvent.change(screen.getByLabelText('Montant mensuel HT de la recette hypothétique (€)'), {
      target: { value: '500' },
    });
    await waitFor(() =>
      expect(
        (derniere().plan as { abonnements: { montantMensuelHtCents: number }[] }).abonnements,
      ).toMatchObject([{ montantMensuelHtCents: 50_000 }]),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => expect(envois()).toHaveLength(1));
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
});
