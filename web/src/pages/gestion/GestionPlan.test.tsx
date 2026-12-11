// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  CascadeMois,
  LigneCascadeGestion,
  PlacementGestion,
  PlanCompletGestion,
  ProjectionAnneeGestion,
} from '../../api.js';
import { GestionPlan } from './GestionPlan.js';

// Données fictives : aucun lieu, montant ni client réels.
const lieuId = '11111111-1111-4111-8111-111111111111';
const autreLieuId = '22222222-2222-4222-8222-222222222222';
const plan = (surcharge: Partial<PlanCompletGestion> = {}): PlanCompletGestion => ({
  plan: {
    annee: 2031,
    trajets: [],
    abonnements: [],
    depensesAPlacer: [],
    tresorerieDepartCents: null,
    rembourserAssocie: true,
  },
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

// Douze mois à 1 030 € de reste : 12 360 € de résultat, 1 854 € d'impôt (données fictives).
const projection = (surcharge: Partial<ProjectionAnneeGestion> = {}): ProjectionAnneeGestion => ({
  annee: 2031,
  seuilCents: null,
  mois: Array.from({ length: 12 }, (_, i) => ({
    mois: `2031-${String(i + 1).padStart(2, '0')}`,
    encaisseHtCents: 500_000,
    fraisSocieteHtCents: 60_000,
    fraisRemboursesCents: 119_000,
    netCents: 150_000,
    urssafCents: 68_000,
    resteCents: 103_000,
    tresorerieFinCents: null,
    souSeuil: false,
  })),
  resultatCents: 1_236_000,
  impotCents: 185_400,
  tresorerieFinCents: null,
  tresorerieFinApresIsCents: null,
  soldeDuAssocieCents: 0,
  premierMoisSousSeuil: null,
  avertissements: ['Trésorerie estimée : avertissement fictif de projection.'],
  ...surcharge,
});

// Un mois de début sur douze : les trois premiers passent sous le seuil, le quatrième est le premier qui passe.
const placement = (id: string, surcharge: Partial<PlacementGestion> = {}): PlacementGestion => ({
  depenseId: id,
  tresorerieConnue: true,
  seuilCents: 50_000,
  seuilParDefaut: false,
  baseSousSeuilEn: null,
  premierMoisQuiPasse: '2031-04',
  candidats: Array.from({ length: 12 }, (_, i) => ({
    moisPremier: `2031-${String(i + 1).padStart(2, '0')}`,
    tresorerieMinCents: i < 3 ? 20_000 : 80_000,
    moisDuMinimum: '2031-03',
    margeCents: i < 3 ? -30_000 : 30_000,
    passe: i >= 3,
  })),
  ...surcharge,
});

type Appel = { url: string; method: string; corps: Record<string, unknown> | undefined };
let appels: Appel[] = [];
let donnees = plan();
let reponseCascade = cascade();
let reponseProjection = projection();
// Ce que le serveur répond pour chaque dépense à placer reçue : par défaut, un verdict complet.
let fabriquerPlacement = (id: string): PlacementGestion => placement(id);

beforeEach(() => {
  appels = [];
  donnees = plan();
  reponseCascade = cascade();
  reponseProjection = projection();
  fabriquerPlacement = (id) => placement(id);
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
      const envoye = appels.at(-1)!.corps as
        { plan?: { depensesAPlacer?: { id: string }[] } } | undefined;
      const corps = url.includes('/plan/cascade')
        ? reponseCascade
        : url.includes('/plan/projection')
          ? reponseProjection
          : url.includes('/plan/placement')
            ? {
                annee: 2031,
                placements: (envoye?.plan?.depensesAPlacer ?? []).map((d) =>
                  fabriquerPlacement(d.id),
                ),
              }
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
const projections = () => appels.filter((a) => a.url.includes('/plan/projection'));
const placements = () => appels.filter((a) => a.url.includes('/plan/placement'));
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
        depensesAPlacer: [],
        tresorerieDepartCents: null,
        rembourserAssocie: true,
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

describe('GestionPlan : l’année en douze mois', () => {
  it('présente le résultat, l’impôt à mettre de côté et un tableau de douze mois', async () => {
    render(<GestionPlan slug="simatis" />);
    expect(await screen.findByRole('heading', { name: /5\. Votre année 2031/ })).toBeTruthy();
    await waitFor(() => expect(screen.getByTestId('resultat-annuel')).toBeTruthy());
    expect(screen.getByTestId('resultat-annuel').textContent).toMatch(/12\s?360 €/);
    expect(screen.getByTestId('impot-annuel').textContent).toMatch(/1\s?854 €/);
    expect(screen.getByText(/mai 2032/)).toBeTruthy();
    const tableau = screen.getByRole('table', { name: 'Les douze mois de 2031' });
    // En-tête, douze mois, total.
    expect(within(tableau).getAllByRole('row')).toHaveLength(14);
    expect(within(tableau).getByText('janvier 2031')).toBeTruthy();
    expect(within(tableau).getByText('décembre 2031')).toBeTruthy();
    expect(screen.getByText(/avertissement fictif de projection/)).toBeTruthy();
  });

  it('envoie la rémunération essayée et le plan, sans encaissé forcé ni lignes simulées', async () => {
    render(<GestionPlan slug="simatis" />);
    await waitFor(() => expect(projections().length).toBeGreaterThan(0));
    fireEvent.change(screen.getByLabelText('Rémunération nette mensuelle (€)'), {
      target: { value: '1800' },
    });
    await waitFor(() => expect(projections().at(-1)!.corps).toMatchObject({ net: 180_000 }));
    const corps = projections().at(-1)!.corps!;
    expect(corps.encaisse).toBeUndefined();
    expect(corps.ajustements).toBeUndefined();
    expect(corps.mois).toBeUndefined();
  });

  it('sans trésorerie au 1er janvier, n’affirme aucun solde et ne trace pas de courbe', async () => {
    render(<GestionPlan slug="simatis" />);
    await screen.findByTestId('resultat-annuel');
    expect(screen.getByText(/Renseignez la trésorerie au 1er janvier/)).toBeTruthy();
    expect(screen.queryByRole('img', { name: /Trésorerie de fin de mois/ })).toBeNull();
  });

  it('la trésorerie au 1er janvier part dans le plan essayé et s’enregistre', async () => {
    render(<GestionPlan slug="simatis" />);
    fireEvent.change(await screen.findByLabelText('Trésorerie au 1er janvier (€)'), {
      target: { value: '10 000' },
    });
    await waitFor(() =>
      expect(projections().at(-1)!.corps!.plan).toMatchObject({ tresorerieDepartCents: 1_000_000 }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => expect(envois()).toHaveLength(1));
    expect(envois()[0]!.corps!.plan).toMatchObject({ tresorerieDepartCents: 1_000_000 });
  });

  it('une trésorerie négative est permise ; un texte invalide bloque l’enregistrement', async () => {
    render(<GestionPlan slug="simatis" />);
    const champ = await screen.findByLabelText('Trésorerie au 1er janvier (€)');
    fireEvent.change(champ, { target: { value: '-2500' } });
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => expect(envois()).toHaveLength(1));
    expect(envois()[0]!.corps!.plan).toMatchObject({ tresorerieDepartCents: -250_000 });
    fireEvent.change(champ, { target: { value: 'abc' } });
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(envois()).toHaveLength(1);
  });

  it('décocher « Je me fais rembourser chaque mois » l’envoie dans le plan et l’enregistre', async () => {
    render(<GestionPlan slug="simatis" />);
    const case_ = await screen.findByLabelText(/Je me fais rembourser mes frais chaque mois/);
    expect((case_ as HTMLInputElement).checked).toBe(true);
    fireEvent.click(case_);
    await waitFor(() =>
      expect(projections().at(-1)!.corps!.plan).toMatchObject({ rembourserAssocie: false }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => expect(envois()).toHaveLength(1));
    expect(envois()[0]!.corps!.plan).toMatchObject({ rembourserAssocie: false });
  });

  it('reprend le solde de départ et le remboursement enregistrés', async () => {
    donnees = plan({
      plan: {
        annee: 2031,
        trajets: [],
        abonnements: [],
        depensesAPlacer: [],
        tresorerieDepartCents: 777_000,
        rembourserAssocie: false,
      },
    });
    render(<GestionPlan slug="simatis" />);
    const champ = await screen.findByLabelText<HTMLInputElement>('Trésorerie au 1er janvier (€)');
    expect(champ.value).toBe('7770');
    expect(
      screen.getByLabelText<HTMLInputElement>(/Je me fais rembourser mes frais chaque mois/)
        .checked,
    ).toBe(false);
  });

  it('avec un solde de départ : trésorerie par mois, courbe, impôt déduit, dette envers vous', async () => {
    reponseProjection = projection({
      mois: projection().mois.map((m, i) => ({
        ...m,
        tresorerieFinCents: 1_000_000 + (i + 1) * 103_000,
      })),
      tresorerieFinCents: 2_236_000,
      tresorerieFinApresIsCents: 2_050_600,
      soldeDuAssocieCents: 1_428_000,
    });
    render(<GestionPlan slug="simatis" />);
    await screen.findByTestId('resultat-annuel');
    expect(screen.getByTestId('tresorerie-fin-annee').textContent).toMatch(/22\s?360 €/);
    expect(screen.getByTestId('tresorerie-apres-impot').textContent).toMatch(/20\s?506 €/);
    expect(screen.getByTestId('solde-du-associe').textContent).toMatch(/14\s?280 €/);
    expect(screen.getByRole('img', { name: /Trésorerie de fin de mois/ })).toBeTruthy();
    expect(screen.queryByText(/Renseignez la trésorerie au 1er janvier/)).toBeNull();
  });

  it('nomme les mois sous le seuil d’alerte et le premier d’entre eux', async () => {
    const base = projection().mois;
    reponseProjection = projection({
      seuilCents: 300_000,
      mois: base.map((m, i) => ({
        ...m,
        tresorerieFinCents: 250_000,
        souSeuil: i === 2 || i === 3,
      })),
      tresorerieFinCents: 250_000,
      tresorerieFinApresIsCents: 100_000,
      premierMoisSousSeuil: '2031-03',
    });
    render(<GestionPlan slug="simatis" />);
    await screen.findByTestId('resultat-annuel');
    expect(screen.getByText(/passe sous le seuil d’alerte dès mars 2031/)).toBeTruthy();
    expect(screen.getAllByText('Sous le seuil')).toHaveLength(2);
  });

  it('une erreur de projection s’affiche sans casser la cascade du mois', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string) =>
        url.includes('/plan/projection')
          ? Promise.resolve({ ok: false, status: 500, json: () => Promise.resolve({}) })
          : Promise.resolve({
              ok: true,
              status: 200,
              json: () => Promise.resolve(url.includes('/plan/cascade') ? cascade() : plan()),
            }),
      ),
    );
    render(<GestionPlan slug="simatis" />);
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByTestId('compte-perso')).toBeTruthy();
  });
});

describe('GestionPlan : quand payer une grosse dépense', () => {
  const depenseEnregistree = {
    id: '33333333-3333-4333-8333-333333333333',
    libelle: 'Dépense fictive',
    montantHtCents: 90_000,
    versements: 3,
    moisPremier: null as string | null,
  };
  const ajouter = async () => {
    render(<GestionPlan slug="simatis" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Ajouter une dépense à placer' }));
  };
  const remplir = (libelle = 'Dépense fictive', montant = '900', versements = '3') => {
    fireEvent.change(screen.getByLabelText('Libellé de la dépense à placer'), {
      target: { value: libelle },
    });
    fireEvent.change(screen.getByLabelText('Montant HT de la dépense à placer (€)'), {
      target: { value: montant },
    });
    fireEvent.change(screen.getByLabelText('Nombre de versements de la dépense à placer'), {
      target: { value: versements },
    });
  };

  it('propose d’ajouter une dépense, et ne calcule rien tant qu’il n’y en a pas', async () => {
    render(<GestionPlan slug="simatis" />);
    expect(
      await screen.findByRole('heading', { name: '6. Quand payer une grosse dépense ?' }),
    ).toBeTruthy();
    await screen.findByTestId('resultat-annuel');
    expect(screen.getByRole('button', { name: 'Ajouter une dépense à placer' })).toBeTruthy();
    expect(placements()).toHaveLength(0);
  });

  it('une dépense incomplète n’est pas envoyée ; complète, elle part dans le plan essayé sans être enregistrée', async () => {
    await ajouter();
    await waitFor(() =>
      expect(projections().at(-1)!.corps!.plan).toMatchObject({ depensesAPlacer: [] }),
    );
    expect(placements()).toHaveLength(0);
    remplir();
    await waitFor(() => expect(placements().length).toBeGreaterThan(0));
    expect(placements().at(-1)!.corps!.plan).toMatchObject({
      depensesAPlacer: [
        {
          libelle: 'Dépense fictive',
          montantHtCents: 90_000,
          versements: 3,
          moisPremier: null,
        },
      ],
    });
    expect(envois()).toHaveLength(0);
  });

  it('montre le premier mois qui passe et un verdict pour chaque mois de début', async () => {
    await ajouter();
    remplir();
    const verdict = await screen.findByTestId('verdict-placement');
    expect(verdict.textContent).toMatch(/avril 2031/);
    const tableau = screen.getByRole('table', {
      name: 'Mois de début possibles pour Dépense fictive',
    });
    expect(within(tableau).getAllByText('Passe sous le seuil')).toHaveLength(3);
    expect(within(tableau).getAllByText('Passe')).toHaveLength(9);
    expect(within(tableau).getByText('avril 2031').closest('tr')!.className).toMatch(/g-premier/);
  });

  it('rappelle le seuil d’alerte réglé, ou le zéro quand il n’y en a pas', async () => {
    await ajouter();
    remplir();
    expect((await screen.findByTestId('seuil-placement')).textContent).toMatch(
      /seuil d’alerte de 500 €/,
    );
    fabriquerPlacement = (id) => placement(id, { seuilCents: 0, seuilParDefaut: true });
    remplir('Dépense fictive', '901');
    await waitFor(() =>
      expect(screen.getByTestId('seuil-placement').textContent).toMatch(/le zéro sert de seuil/),
    );
  });

  it('« Placer en avril » met la dépense dans l’année, et l’enregistrement la garde', async () => {
    await ajouter();
    remplir();
    fireEvent.click(
      await screen.findByRole('button', { name: 'Placer Dépense fictive en avril 2031' }),
    );
    await waitFor(() =>
      expect(projections().at(-1)!.corps!.plan).toMatchObject({
        depensesAPlacer: [{ moisPremier: '2031-04' }],
      }),
    );
    expect(await screen.findByText(/Placée en avril 2031/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => expect(envois()).toHaveLength(1));
    expect(envois()[0]!.corps!.plan).toMatchObject({
      depensesAPlacer: [
        {
          libelle: 'Dépense fictive',
          montantHtCents: 90_000,
          versements: 3,
          moisPremier: '2031-04',
        },
      ],
    });
  });

  it('« Ne plus compter dans l’année » remet la dépense à placer', async () => {
    donnees = plan({
      plan: {
        ...plan().plan,
        depensesAPlacer: [{ ...depenseEnregistree, moisPremier: '2031-06' }],
      },
    });
    render(<GestionPlan slug="simatis" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Ne plus compter dans l’année' }));
    await waitFor(() =>
      expect(projections().at(-1)!.corps!.plan).toMatchObject({
        depensesAPlacer: [{ moisPremier: null }],
      }),
    );
    expect(screen.queryByText(/Placée en/)).toBeNull();
  });

  it('reprend une dépense enregistrée avec ses valeurs et son mois', async () => {
    donnees = plan({
      plan: {
        ...plan().plan,
        depensesAPlacer: [{ ...depenseEnregistree, moisPremier: '2031-06' }],
      },
    });
    render(<GestionPlan slug="simatis" />);
    expect(
      (await screen.findByLabelText<HTMLInputElement>('Libellé de la dépense à placer')).value,
    ).toBe('Dépense fictive');
    expect(
      screen.getByLabelText<HTMLInputElement>('Montant HT de la dépense à placer (€)').value,
    ).toBe('900');
    expect(
      screen.getByLabelText<HTMLSelectElement>('Nombre de versements de la dépense à placer').value,
    ).toBe('3');
    expect(await screen.findByText(/Placée en juin 2031/)).toBeTruthy();
  });

  it('sans trésorerie au 1er janvier, dit de la saisir et ne propose aucun mois', async () => {
    fabriquerPlacement = (id) =>
      placement(id, { tresorerieConnue: false, candidats: [], premierMoisQuiPasse: null });
    await ajouter();
    remplir();
    expect(await screen.findByText(/Sans trésorerie de départ \(étape 5\)/)).toBeTruthy();
    expect(screen.queryByRole('table', { name: /Mois de début possibles/ })).toBeNull();
  });

  it('un seuil déjà franchi sans la dépense : dit qu’aucun mois ne convient et pourquoi', async () => {
    fabriquerPlacement = (id) =>
      placement(id, {
        baseSousSeuilEn: '2031-05',
        premierMoisQuiPasse: null,
        candidats: placement(id).candidats.map((c) => ({ ...c, passe: false })),
      });
    await ajouter();
    remplir();
    const verdict = await screen.findByTestId('verdict-placement');
    expect(verdict.textContent).toMatch(/Aucun mois ne convient/);
    expect(verdict.textContent).toMatch(/même sans cette dépense.*mai 2031/i);
  });

  it('une dépense qui ne passe nulle part : aucun mois ne convient, sans cause cachée', async () => {
    fabriquerPlacement = (id) =>
      placement(id, {
        premierMoisQuiPasse: null,
        candidats: placement(id).candidats.map((c) => ({ ...c, passe: false })),
      });
    await ajouter();
    remplir();
    const verdict = await screen.findByTestId('verdict-placement');
    expect(verdict.textContent).toMatch(/Aucun mois ne convient/);
    expect(verdict.textContent).not.toMatch(/même sans cette dépense/i);
  });

  it('« Retirer » enlève la dépense du plan essayé', async () => {
    await ajouter();
    remplir();
    await screen.findByTestId('verdict-placement');
    fireEvent.click(screen.getByRole('button', { name: 'Retirer la dépense à placer' }));
    await waitFor(() =>
      expect(projections().at(-1)!.corps!.plan).toMatchObject({ depensesAPlacer: [] }),
    );
    expect(screen.queryByLabelText('Libellé de la dépense à placer')).toBeNull();
  });

  it('Enregistrer refuse une dépense sans libellé ou sans montant, sans rien envoyer', async () => {
    await ajouter();
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
    expect(
      (await screen.findAllByRole('alert')).some((a) =>
        /Dépense à placer : indiquez un libellé et un montant HT/.test(a.textContent ?? ''),
      ),
    ).toBe(true);
    expect(envois()).toHaveLength(0);
    remplir('Dépense fictive', '0');
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
    expect(envois()).toHaveLength(0);
  });

  it('une erreur de calcul s’affiche sans casser le reste du plan', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string) =>
        url.includes('/plan/placement')
          ? Promise.resolve({ ok: false, status: 500, json: () => Promise.resolve({}) })
          : Promise.resolve({
              ok: true,
              status: 200,
              json: () =>
                Promise.resolve(
                  url.includes('/plan/cascade')
                    ? cascade()
                    : url.includes('/plan/projection')
                      ? projection()
                      : plan(),
                ),
            }),
      ),
    );
    await ajouter();
    remplir();
    expect(await screen.findByTestId('erreur-placement')).toBeTruthy();
    expect(screen.getByTestId('compte-perso')).toBeTruthy();
    expect(screen.getByTestId('resultat-annuel')).toBeTruthy();
  });
});
