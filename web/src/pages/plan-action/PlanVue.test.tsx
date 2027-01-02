// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { planFictif, planGantt } from './fixture.js';
import { PlanVue } from './PlanVue.js';

class ApiErreur extends Error {}
const api = vi.hoisted(() => ({
  fetchPlan: vi.fn(),
  modifierPlan: vi.fn(),
  decalerPlan: vi.fn(),
  ajouterElementPlan: vi.fn(),
  modifierElementPlan: vi.fn(),
  supprimerElementPlan: vi.fn(),
  fetchVersionsPlan: vi.fn(),
  figerVersionPlan: vi.fn(),
  importerAtelierPlan: vi.fn(),
  demanderBrouillonPlan: vi.fn(),
  annulerBrouillonPlan: vi.fn(),
  poserQuestionPlan: vi.fn(),
  annulerQuestionPlan: vi.fn(),
  appliquerChangementsPlan: vi.fn(),
  ecarterChangementsPlan: vi.fn(),
  fetchSuiviPlan: vi.fn(),
  fetchHistoriquePlan: vi.fn(),
  fetchRevuesPlan: vi.fn(),
  fetchTachesPlan: vi.fn(),
  fetchVersionPlan: vi.fn(),
  fetchDatesContrat: vi.fn(),
  ajouterDateContrat: vi.fn(),
  supprimerDateContrat: vi.fn(),
  fetchIndicateursPlan: vi.fn(),
  fetchPartagePlan: vi.fn(),
}));
vi.mock('../../api.js', () => api);
const exporterGanttPdf = vi.hoisted(() => vi.fn());
vi.mock('./gantt/exportGantt.js', () => ({ exporterGanttPdf }));

const rendre = (onRetour = vi.fn(), onTitre = vi.fn()) => {
  render(<PlanVue slug="demo" id="p1" onRetour={onRetour} onTitre={onTitre} />);
  return { onRetour, onTitre };
};

describe("Plan d'action : plan ouvert", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.fetchPlan.mockResolvedValue(planFictif());
    api.fetchVersionsPlan.mockResolvedValue([]);
    api.fetchSuiviPlan.mockResolvedValue({
      avancement: { faites: 1, total: 3, pourcentage: 33 },
      retards: [],
      jalonsManques: [],
      prochainsJalons: [],
    });
    api.fetchHistoriquePlan.mockResolvedValue([]);
    api.fetchRevuesPlan.mockResolvedValue([]);
    api.fetchTachesPlan.mockResolvedValue({});
    api.fetchDatesContrat.mockResolvedValue([]);
    api.fetchIndicateursPlan.mockResolvedValue({ catalogue: [], indicateurs: [] });
    api.fetchPartagePlan.mockResolvedValue({ mode: 'a_blanc', acces: [], retours: [] });
  });
  afterEach(() => cleanup());

  it('l’onglet Suivi montre l’avancement et l’historique', async () => {
    rendre();
    fireEvent.click(await screen.findByRole('tab', { name: 'Suivi' }));
    expect(await screen.findByText('1 action faite sur 3 (33 %)')).toBeTruthy();
    expect(api.fetchSuiviPlan).toHaveBeenCalledWith('demo', 'p1');
    expect(api.fetchHistoriquePlan).toHaveBeenCalledWith('demo', 'p1');
  });

  it('l’onglet Revues explique qu’un brouillon n’a pas de revue', async () => {
    rendre();
    fireEvent.click(await screen.findByRole('tab', { name: 'Revues' }));
    expect(await screen.findByText(/Les revues se tiennent pendant le suivi/)).toBeTruthy();
    expect(api.fetchRevuesPlan).toHaveBeenCalledWith('demo', 'p1');
  });

  it('l’onglet Indicateurs existe pour un plan formel et manque à un plan commercial', async () => {
    const c = planFictif();
    c.plan.nature = 'formel';
    api.fetchPlan.mockResolvedValue(c);
    rendre();
    fireEvent.click(await screen.findByRole('tab', { name: 'Indicateurs' }));
    expect(await screen.findByText('Aucun indicateur pour l’instant.')).toBeTruthy();
    expect(api.fetchIndicateursPlan).toHaveBeenCalledWith('demo', 'p1');
    cleanup();
    const commercial = planFictif();
    commercial.plan.nature = 'commercial';
    api.fetchPlan.mockResolvedValue(commercial);
    rendre();
    await screen.findByRole('tab', { name: 'Revues' });
    expect(screen.queryByRole('tab', { name: 'Indicateurs' })).toBeNull();
  });

  it('l’onglet Partage (mode dégradé) existe pour un plan formel seulement', async () => {
    const c = planFictif();
    c.plan.nature = 'formel';
    c.plan.statut = 'valide';
    api.fetchPlan.mockResolvedValue(c);
    rendre();
    fireEvent.click(await screen.findByRole('tab', { name: 'Partage' }));
    expect(await screen.findByText(/mode à blanc/i)).toBeTruthy();
    expect(api.fetchPartagePlan).toHaveBeenCalledWith('demo', 'p1');
    cleanup();
    const commercial = planFictif();
    commercial.plan.nature = 'commercial';
    api.fetchPlan.mockResolvedValue(commercial);
    rendre();
    await screen.findByRole('tab', { name: 'Revues' });
    expect(screen.queryByRole('tab', { name: 'Partage' })).toBeNull();
  });

  it('cocher « Jalon atteint » écrit le jour ; le décocher le vide', async () => {
    api.modifierElementPlan.mockResolvedValue({ id: 'j1' });
    rendre();
    const case_ = await screen.findByLabelText('Jalon atteint');
    fireEvent.click(case_);
    await waitFor(() =>
      expect(api.modifierElementPlan).toHaveBeenCalledWith('demo', 'p1', 'jalons', 'j1', {
        atteintLe: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) as string,
      }),
    );
    const c = planFictif();
    c.jalons[0]!.atteintLe = '2027-03-30';
    api.fetchPlan.mockResolvedValue(c);
    cleanup();
    rendre();
    fireEvent.click(await screen.findByLabelText('Jalon atteint'));
    await waitFor(() =>
      expect(api.modifierElementPlan).toHaveBeenLastCalledWith('demo', 'p1', 'jalons', 'j1', {
        atteintLe: null,
      }),
    );
  });

  it('affiche l’en-tête du plan : titre, nature, statut, démarrage, et le titre de l’écran', async () => {
    const { onTitre } = rendre();
    expect(await screen.findByDisplayValue('Plan fictif')).toBeTruthy();
    expect(screen.getByText('Plan formel')).toBeTruthy();
    expect(screen.getByLabelText('Statut du plan')).toHaveProperty('value', 'brouillon');
    expect(screen.getByLabelText('Démarrage')).toHaveProperty('value', '2027-01-04');
    // Le titre est annoncé par un effet, après l'affichage : on l'attend au lieu de le supposer.
    await waitFor(() => expect(onTitre).toHaveBeenCalledWith('Plan fictif'));
  });

  it('« ← Plans d’action » appelle onRetour', async () => {
    const { onRetour } = rendre();
    fireEvent.click(await screen.findByRole('button', { name: '← Plans d’action' }));
    expect(onRetour).toHaveBeenCalled();
  });

  it('renommer le plan l’enregistre et relit le plan', async () => {
    const { onTitre } = rendre();
    const champ = await screen.findByDisplayValue('Plan fictif');
    // Un effet pose la valeur du champ après l'affichage : saisir avant lui, c'est la perdre.
    await waitFor(() => expect(onTitre).toHaveBeenCalled());
    fireEvent.change(champ, { target: { value: 'Nouveau titre' } });
    fireEvent.blur(champ);
    await waitFor(() =>
      expect(api.modifierPlan).toHaveBeenCalledWith('demo', 'p1', { titre: 'Nouveau titre' }),
    );
    await waitFor(() => expect(api.fetchPlan).toHaveBeenCalledTimes(2));
  });

  it('confirmer le démarrage enregistre demarrageConfirme', async () => {
    rendre();
    fireEvent.click(await screen.findByLabelText('Démarrage confirmé'));
    await waitFor(() =>
      expect(api.modifierPlan).toHaveBeenCalledWith('demo', 'p1', { demarrageConfirme: true }),
    );
  });

  it('la note privée du plan est marquée comme jamais partagée', async () => {
    rendre();
    await screen.findByDisplayValue('Plan fictif');
    expect(screen.getAllByText('Privé — jamais partagé avec le client').length).toBeGreaterThan(0);
  });

  it('un refus du serveur remet l’ancienne valeur et affiche son message', async () => {
    api.modifierElementPlan.mockRejectedValue(new ApiErreur('La fin précède le début'));
    const { onTitre } = rendre();
    const ligne = (await screen.findByText('1.1')).closest('tr') as HTMLElement;
    // Comme pour le titre : saisir avant l'effet qui pose la valeur, c'est la perdre.
    await waitFor(() => expect(onTitre).toHaveBeenCalled());
    const fin = within(ligne).getByDisplayValue('2027-02-26');
    fireEvent.change(fin, { target: { value: '2026-01-01' } });
    fireEvent.blur(fin);
    expect(await screen.findByText('La fin précède le début')).toBeTruthy();
    expect(within(ligne).getByLabelText('Fin')).toHaveProperty('value', '2027-02-26');
  });

  it('ajouter une action appelle l’API puis relit le plan', async () => {
    api.ajouterElementPlan.mockResolvedValue({ id: 'nouvelle' });
    rendre();
    fireEvent.click(await screen.findByRole('button', { name: '+ Action' }));
    await waitFor(() =>
      expect(api.ajouterElementPlan).toHaveBeenCalledWith('demo', 'p1', 'actions', {
        chantierId: 'c1',
        titre: 'Nouvelle action',
      }),
    );
    await waitFor(() => expect(api.fetchPlan).toHaveBeenCalledTimes(2));
  });

  it('liste les acteurs, les phases et les jalons', async () => {
    rendre();
    expect(await screen.findByDisplayValue('Dirigeant Fictif')).toBeTruthy();
    expect(screen.getByDisplayValue('Semestre 1')).toBeTruthy();
    expect(screen.getByDisplayValue('Revue fictive')).toBeTruthy();
  });

  it('une erreur de chargement s’affiche', async () => {
    api.fetchPlan.mockRejectedValue(new ApiErreur('Plan d’action introuvable dans cet espace'));
    rendre();
    expect(await screen.findByText('Plan d’action introuvable dans cet espace')).toBeTruthy();
  });

  describe('onglets et Gantt', () => {
    const ouvrirGantt = async () => {
      rendre();
      fireEvent.click(await screen.findByRole('tab', { name: 'Gantt' }));
    };

    it('Tableau par défaut ; Gantt affiche le diagramme, RACI la matrice, Tableau revient', async () => {
      rendre();
      await screen.findByDisplayValue('Plan fictif');
      expect(screen.getByRole('tab', { name: 'Tableau' }).getAttribute('aria-selected')).toBe(
        'true',
      );
      expect(document.querySelector('svg.gt')).toBeNull();
      fireEvent.click(screen.getByRole('tab', { name: 'Gantt' }));
      expect(document.querySelector('svg.gt')).toBeTruthy();
      fireEvent.click(screen.getByRole('tab', { name: 'RACI' }));
      expect(screen.getByText('Contrôle')).toBeTruthy();
      expect(document.querySelector('svg.gt')).toBeNull();
      fireEvent.click(screen.getByRole('tab', { name: 'Tableau' }));
      expect(screen.getByLabelText('Titre du chantier')).toBeTruthy();
    });

    it('le zoom Semaine élargit le diagramme ; Mois le rétrécit', async () => {
      await ouvrirGantt();
      const large = () => Number(document.querySelector('svg.gt')!.getAttribute('width'));
      const mois = large();
      fireEvent.click(screen.getByRole('button', { name: 'Semaine' }));
      expect(large()).toBeGreaterThan(mois * 3);
      fireEvent.click(screen.getByRole('button', { name: 'Mois' }));
      expect(large()).toBe(mois);
    });

    it('« M1, M2… » remplace les dates des mois par M1, M2 depuis le démarrage', async () => {
      await ouvrirGantt();
      expect(screen.queryByText('M1')).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: 'M1, M2…' }));
      expect(screen.getByText('M1')).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: 'Dates' }));
      expect(screen.queryByText('M1')).toBeNull();
    });

    it('sans démarrage, le choix Dates / M1… n’est pas proposé', async () => {
      const c = planFictif();
      c.plan.demarrage = null;
      api.fetchPlan.mockResolvedValue(c);
      await ouvrirGantt();
      expect(screen.queryByRole('button', { name: 'M1, M2…' })).toBeNull();
    });

    it('Tout replier masque les actions, Tout déplier les rend', async () => {
      await ouvrirGantt();
      expect(document.querySelectorAll('rect[data-action]').length).toBeGreaterThan(0);
      fireEvent.click(screen.getByRole('button', { name: 'Tout replier' }));
      expect(document.querySelectorAll('rect[data-action]')).toHaveLength(0);
      fireEvent.click(screen.getByRole('button', { name: 'Tout déplier' }));
      expect(document.querySelectorAll('rect[data-action]').length).toBeGreaterThan(0);
    });

    it('le bouton « Écart avec la référence » n’existe que s’il y a une version figée', async () => {
      await ouvrirGantt();
      await screen.findByText('Dates du contrat');
      expect(screen.queryByRole('button', { name: 'Écart avec la référence' })).toBeNull();
      expect(api.fetchVersionPlan).not.toHaveBeenCalled();
    });

    it('montre les fantômes et la liste des écarts avec la dernière version figée', async () => {
      const reference = planGantt();
      reference.actions.find((a) => a.id === 'a1')!.fin = '2027-02-12';
      api.fetchPlan.mockResolvedValue(planGantt());
      api.fetchVersionsPlan.mockResolvedValue([
        { numero: 1, libelle: null, createdAt: '2027-01-01T10:00:00Z', reference: false },
        { numero: 2, libelle: null, createdAt: '2027-01-10T10:00:00Z', reference: true },
      ]);
      api.fetchVersionPlan.mockResolvedValue({ numero: 2, libelle: null, contenu: reference });
      await ouvrirGantt();
      const bouton = await screen.findByRole('button', { name: 'Écart avec la référence' });
      expect(api.fetchVersionPlan).toHaveBeenCalledWith('demo', 'p1', 2);
      expect(document.querySelector('rect[data-fantome]')).toBeNull();
      fireEvent.click(bouton);
      expect(document.querySelector('rect[data-fantome="a1"]')).toBeTruthy();
      expect(screen.getByText(/Référence v2 : 1 action décalée/)).toBeTruthy();
      expect(screen.getByText(/1\.1 .* fin \+14 j/)).toBeTruthy();
      fireEvent.click(bouton);
      expect(document.querySelector('rect[data-fantome]')).toBeNull();
    });

    it('dit quand le plan est identique à sa référence', async () => {
      api.fetchPlan.mockResolvedValue(planGantt());
      api.fetchVersionsPlan.mockResolvedValue([
        { numero: 1, libelle: null, createdAt: '2027-01-01T10:00:00Z', reference: true },
      ]);
      api.fetchVersionPlan.mockResolvedValue({ numero: 1, libelle: null, contenu: planGantt() });
      await ouvrirGantt();
      fireEvent.click(await screen.findByRole('button', { name: 'Écart avec la référence' }));
      expect(screen.getByText('Aucun écart avec la référence v1.')).toBeTruthy();
    });

    it('une version dont le contenu n’a pas la forme d’un plan n’ajoute pas de bouton', async () => {
      api.fetchVersionsPlan.mockResolvedValue([
        { numero: 1, libelle: null, createdAt: '2027-01-01T10:00:00Z', reference: true },
      ]);
      api.fetchVersionPlan.mockResolvedValue({ numero: 1, libelle: null, contenu: {} });
      await ouvrirGantt();
      await waitFor(() => expect(api.fetchVersionPlan).toHaveBeenCalled());
      expect(await screen.findByText('Dates du contrat')).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Écart avec la référence' })).toBeNull();
    });

    it('un échec de lecture de la référence ou du contrat laisse le Gantt affiché', async () => {
      api.fetchVersionsPlan.mockRejectedValue(new Error('indisponible'));
      api.fetchDatesContrat.mockRejectedValue(new Error('indisponible'));
      await ouvrirGantt();
      expect(document.querySelector('svg.gt')).toBeTruthy();
      expect(await screen.findByText('Dates du contrat')).toBeTruthy();
    });

    it('les dates du contrat apparaissent sur le Gantt et se relisent après un ajout', async () => {
      api.fetchPlan.mockResolvedValue(planGantt());
      api.fetchDatesContrat
        .mockResolvedValueOnce([])
        .mockResolvedValue([
          { id: 'd1', date: '2027-03-01', libelle: 'Livraison au contrat', actionId: null },
        ]);
      api.ajouterDateContrat.mockResolvedValue({ id: 'd1' });
      await ouvrirGantt();
      fireEvent.change(await screen.findByLabelText('Libellé de la date du contrat'), {
        target: { value: 'Livraison au contrat' },
      });
      fireEvent.change(screen.getByLabelText('Date du contrat'), {
        target: { value: '2027-03-01' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Ajouter la date' }));
      await waitFor(() => expect(document.querySelector('[data-contrat="d1"]')).toBeTruthy());
    });

    it('« Exporter en PDF » lance l’export du plan ; un échec s’affiche', async () => {
      exporterGanttPdf.mockResolvedValueOnce(undefined);
      await ouvrirGantt();
      fireEvent.click(screen.getByRole('button', { name: 'Exporter en PDF' }));
      expect(exporterGanttPdf).toHaveBeenCalledWith(
        expect.objectContaining({ phases: expect.any(Array) as unknown }),
        expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      );
      exporterGanttPdf.mockRejectedValueOnce(
        new Error('L’export PDF a échoué. Veuillez réessayer.'),
      );
      fireEvent.click(screen.getByRole('button', { name: 'Exporter en PDF' }));
      expect(await screen.findByText('L’export PDF a échoué. Veuillez réessayer.')).toBeTruthy();
    });

    it('s’ouvre en présentation : pas de poignée ; « Édition » les ajoute', async () => {
      await ouvrirGantt();
      expect(document.querySelector('[data-corps]')).toBeNull();
      expect(
        screen.getByRole('button', { name: 'Présentation' }).getAttribute('aria-pressed'),
      ).toBe('true');
      fireEvent.click(screen.getByRole('button', { name: 'Édition' }));
      expect(document.querySelector('[data-corps="a1"]')).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: 'Présentation' }));
      expect(document.querySelector('[data-corps]')).toBeNull();
    });

    it('s’ouvre en synthèse ; « Détail » donne une ligne à chaque sous-action', async () => {
      await ouvrirGantt();
      const svg = () => document.querySelector('svg.gt')!.textContent ?? '';
      expect(svg()).not.toContain('Sous-action fictive');
      fireEvent.click(screen.getByRole('button', { name: 'Détail' }));
      expect(svg()).toContain('Sous-action fictive');
      fireEvent.click(screen.getByRole('button', { name: 'Synthèse' }));
      expect(svg()).not.toContain('Sous-action fictive');
    });

    it('dit la période et les chiffres du plan au-dessus du diagramme', async () => {
      await ouvrirGantt();
      expect(screen.getByText(/^Du \d{2}\/\d{2}\/\d{4} au \d{2}\/\d{2}\/\d{4}\.$/)).toBeTruthy();
      // Deux actions ; la sous-action ne compte pas.
      expect(screen.getByText('actions').nextSibling?.textContent).toBe('2');
      expect(screen.getByText('réalisé')).toBeTruthy();
      expect(screen.getByText('en retard')).toBeTruthy();
    });

    it('un plan commercial s’ouvre en M1, M2… ; envoyé (figé), il n’a pas de mode Édition', async () => {
      const c = planFictif();
      c.plan.nature = 'commercial';
      c.plan.statut = 'envoye';
      api.fetchPlan.mockResolvedValue(c);
      await ouvrirGantt();
      expect(screen.getByText('M1')).toBeTruthy();
      expect(screen.getByText(/^De M1 \(janvier 2027, par hypothèse\)/)).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Édition' })).toBeNull();
      expect(document.querySelector('[data-corps]')).toBeNull();
    });

    it('glisser une barre enregistre les nouvelles dates puis relit le plan', async () => {
      api.modifierElementPlan.mockResolvedValue({ id: 'a1' });
      await ouvrirGantt();
      fireEvent.click(screen.getByRole('button', { name: 'Édition' }));
      const corps = document.querySelector('[data-corps="a1"]')!;
      fireEvent.pointerDown(corps, { clientX: 400 });
      fireEvent.pointerMove(window, { clientX: 400 + 3 * 4 });
      fireEvent.pointerUp(window, { clientX: 400 + 3 * 4 });
      await waitFor(() =>
        expect(api.modifierElementPlan).toHaveBeenCalledWith('demo', 'p1', 'actions', 'a1', {
          debut: '2027-01-07',
          fin: '2027-03-01',
        }),
      );
      await waitFor(() => expect(api.fetchPlan).toHaveBeenCalledTimes(2));
    });

    it('un glisser refusé par le serveur affiche son message', async () => {
      api.modifierElementPlan.mockRejectedValue(new ApiErreur('La fin précède le début'));
      await ouvrirGantt();
      fireEvent.click(screen.getByRole('button', { name: 'Édition' }));
      const poignee = document.querySelector('[data-poignee-fin="a1"]')!;
      fireEvent.pointerDown(poignee, { clientX: 400 });
      fireEvent.pointerMove(window, { clientX: 400 - 400 });
      fireEvent.pointerUp(window, { clientX: 400 - 400 });
      expect(await screen.findByText('La fin précède le début')).toBeTruthy();
    });
  });

  describe('changer le démarrage', () => {
    const changer = async (valeur: string) => {
      rendre();
      const champ = await screen.findByLabelText('Démarrage');
      fireEvent.change(champ, { target: { value: valeur } });
    };

    it('confirmé : décale toutes les dates non réalisées', async () => {
      const confirmer = vi.spyOn(window, 'confirm').mockReturnValue(true);
      api.decalerPlan.mockResolvedValue({ jours: 7 });
      await changer('2027-01-11');
      expect(confirmer).toHaveBeenCalledWith(
        expect.stringContaining('Décaler toutes les dates non réalisées de 7 jours'),
      );
      await waitFor(() => expect(api.decalerPlan).toHaveBeenCalledWith('demo', 'p1', '2027-01-11'));
      expect(api.modifierPlan).not.toHaveBeenCalled();
      await waitFor(() => expect(api.fetchPlan).toHaveBeenCalledTimes(2));
      confirmer.mockRestore();
    });

    it('refusé : change seulement la date de démarrage', async () => {
      const confirmer = vi.spyOn(window, 'confirm').mockReturnValue(false);
      await changer('2027-01-11');
      await waitFor(() =>
        expect(api.modifierPlan).toHaveBeenCalledWith('demo', 'p1', { demarrage: '2027-01-11' }),
      );
      expect(api.decalerPlan).not.toHaveBeenCalled();
      confirmer.mockRestore();
    });

    it('sans démarrage au départ : pas de question, la date est simplement posée', async () => {
      const c = planFictif();
      c.plan.demarrage = null;
      api.fetchPlan.mockResolvedValue(c);
      const confirmer = vi.spyOn(window, 'confirm');
      await changer('2027-01-11');
      await waitFor(() =>
        expect(api.modifierPlan).toHaveBeenCalledWith('demo', 'p1', { demarrage: '2027-01-11' }),
      );
      expect(confirmer).not.toHaveBeenCalled();
      confirmer.mockRestore();
    });
  });

  describe('cycle de vie', () => {
    const commercialEnvoye = () => {
      const c = planFictif();
      c.plan.nature = 'commercial';
      c.plan.statut = 'envoye';
      return c;
    };
    const options = () =>
      Array.from(screen.getByLabelText('Statut du plan').querySelectorAll('option')).map(
        (o) => o.textContent,
      );

    it('propose les statuts qui vont à la nature du plan', async () => {
      rendre();
      await screen.findByDisplayValue('Plan fictif');
      expect(options()).toEqual(['Brouillon', 'Validé', 'Actif', 'Clos']);
      cleanup();
      const c = planFictif();
      c.plan.nature = 'commercial';
      api.fetchPlan.mockResolvedValue(c);
      rendre();
      await screen.findByDisplayValue('Plan fictif');
      expect(options()).toEqual(['Brouillon', 'Validé', 'Envoyé (figé)']);
    });

    it('envoyer un plan commercial demande confirmation avant de le figer', async () => {
      const c = planFictif();
      c.plan.nature = 'commercial';
      c.plan.statut = 'valide';
      api.fetchPlan.mockResolvedValue(c);
      const confirmer = vi.spyOn(window, 'confirm').mockReturnValue(false);
      rendre();
      const choix = await screen.findByLabelText('Statut du plan');
      fireEvent.change(choix, { target: { value: 'envoye' } });
      expect(confirmer).toHaveBeenCalledWith(
        expect.stringContaining('ne pourra plus être modifié'),
      );
      expect(api.modifierPlan).not.toHaveBeenCalled();
      confirmer.mockReturnValue(true);
      fireEvent.change(choix, { target: { value: 'envoye' } });
      await waitFor(() =>
        expect(api.modifierPlan).toHaveBeenCalledWith('demo', 'p1', { statut: 'envoye' }),
      );
      confirmer.mockRestore();
    });

    it('un plan commercial envoyé est en lecture seule, sauf sa note privée', async () => {
      api.fetchPlan.mockResolvedValue(commercialEnvoye());
      rendre();
      expect(
        await screen.findByText(
          'Le plan commercial est envoyé : ce qui a été vendu ne change plus.',
        ),
      ).toBeTruthy();
      const bloque = (el: HTMLElement) => el.matches(':disabled');
      expect(bloque(screen.getByLabelText('Titre du plan'))).toBe(true);
      expect(bloque(screen.getByLabelText('Statut du plan'))).toBe(true);
      expect(bloque(screen.getByLabelText('Démarrage'))).toBe(true);
      expect(bloque(screen.getAllByLabelText('Titre du chantier')[0]!)).toBe(true);
      expect(bloque(screen.getByLabelText('Note privée du plan'))).toBe(false);
    });

    it('sur le Gantt, un plan envoyé ne se glisse pas', async () => {
      api.fetchPlan.mockResolvedValue(commercialEnvoye());
      rendre();
      fireEvent.click(await screen.findByRole('tab', { name: 'Gantt' }));
      expect(document.querySelector('rect[data-action]')).toBeTruthy();
      expect(document.querySelector('[data-corps]')).toBeNull();
    });

    it('liste les versions, la dernière étant la référence', async () => {
      api.fetchVersionsPlan.mockResolvedValue([
        { numero: 1, libelle: null, createdAt: '2026-12-11T10:00:00Z', reference: false },
        {
          numero: 2,
          libelle: 'Après la revue',
          createdAt: '2027-03-01T10:00:00Z',
          reference: true,
        },
      ]);
      rendre();
      expect(await screen.findByText('v2')).toBeTruthy();
      expect(screen.getByText(/Après la revue/)).toBeTruthy();
      expect(screen.getByText('Référence')).toBeTruthy();
      expect(screen.getByText('v1')).toBeTruthy();
    });

    it('fige une nouvelle version d’un plan formel validé, avec son libellé', async () => {
      const c = planFictif();
      c.plan.statut = 'valide';
      api.fetchPlan.mockResolvedValue(c);
      api.figerVersionPlan.mockResolvedValue({ numero: 2 });
      rendre();
      fireEvent.change(await screen.findByLabelText('Libellé de la version'), {
        target: { value: 'Après la revue' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Figer une nouvelle version' }));
      await waitFor(() =>
        expect(api.figerVersionPlan).toHaveBeenCalledWith('demo', 'p1', 'Après la revue'),
      );
      await waitFor(() => expect(api.fetchVersionsPlan).toHaveBeenCalledTimes(2));
    });

    it('pas de bouton de version sur un brouillon ni sur un plan commercial', async () => {
      rendre();
      await screen.findByDisplayValue('Plan fictif');
      expect(screen.queryByRole('button', { name: 'Figer une nouvelle version' })).toBeNull();
      cleanup();
      const c = planFictif();
      c.plan.nature = 'commercial';
      c.plan.statut = 'valide';
      api.fetchPlan.mockResolvedValue(c);
      rendre();
      await screen.findByDisplayValue('Plan fictif');
      expect(screen.queryByRole('button', { name: 'Figer une nouvelle version' })).toBeNull();
    });
  });

  describe('premier jet', () => {
    const vide = () => {
      const c = planFictif();
      return { ...c, chantiers: [], actions: [], responsabilites: [] };
    };

    it('un plan vide propose le premier jet ; un plan rempli, non', async () => {
      api.fetchPlan.mockResolvedValue(vide());
      rendre();
      expect(await screen.findByRole('heading', { name: 'Premier jet du plan' })).toBeTruthy();
      cleanup();
      api.fetchPlan.mockResolvedValue(planFictif());
      rendre();
      await screen.findByDisplayValue('Plan fictif');
      expect(screen.queryByRole('heading', { name: 'Premier jet du plan' })).toBeNull();
    });

    it('un plan commercial envoyé ne le propose pas', async () => {
      const c = vide();
      api.fetchPlan.mockResolvedValue({
        ...c,
        plan: { ...c.plan, nature: 'commercial', statut: 'envoye' },
      });
      rendre();
      await screen.findByDisplayValue('Plan fictif');
      expect(screen.queryByRole('heading', { name: 'Premier jet du plan' })).toBeNull();
    });

    it('après la demande, le plan est relu', async () => {
      api.fetchPlan.mockResolvedValue(vide());
      api.demanderBrouillonPlan.mockResolvedValue({});
      rendre();
      fireEvent.change(await screen.findByLabelText('Notes à partir desquelles rédiger'), {
        target: { value: 'Notes fictives.' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Demander à Claude' }));
      await waitFor(() => expect(api.fetchPlan).toHaveBeenCalledTimes(2));
    });
  });

  describe('conversation de modification', () => {
    const titre = 'Demander une modification à Claude';

    it('un plan rempli propose la conversation ; un plan vide ou figé, non', async () => {
      api.fetchPlan.mockResolvedValue(planFictif());
      rendre();
      expect(await screen.findByRole('heading', { name: titre })).toBeTruthy();
      cleanup();
      const vide = planFictif();
      api.fetchPlan.mockResolvedValue({ ...vide, chantiers: [], actions: [], responsabilites: [] });
      rendre();
      await screen.findByDisplayValue('Plan fictif');
      expect(screen.queryByRole('heading', { name: titre })).toBeNull();
      cleanup();
      const c = planFictif();
      api.fetchPlan.mockResolvedValue({
        ...c,
        plan: { ...c.plan, nature: 'commercial', statut: 'envoye' },
      });
      rendre();
      await screen.findByDisplayValue('Plan fictif');
      expect(screen.queryByRole('heading', { name: titre })).toBeNull();
    });

    it('après l’envoi d’une demande, le plan est relu', async () => {
      api.fetchPlan.mockResolvedValue(planFictif());
      api.poserQuestionPlan.mockResolvedValue({});
      rendre();
      fireEvent.change(await screen.findByLabelText('Modification souhaitée'), {
        target: { value: 'Ajoute un chantier' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Envoyer à Claude' }));
      await waitFor(() => expect(api.fetchPlan).toHaveBeenCalledTimes(2));
    });
  });

  it('montre les tâches liées d’une action, lues avec le plan', async () => {
    api.fetchTachesPlan.mockResolvedValue({
      a1: [{ id: 't1', titre: 'Préparer', echeance: null, dureeMinutes: null, fait: true }],
    });
    rendre();
    expect(await screen.findByRole('button', { name: /1\/1 tâche/ })).toBeTruthy();
    expect(api.fetchTachesPlan).toHaveBeenCalledWith('demo', 'p1');
  });

  it('le plan reste lisible si la lecture des tâches échoue', async () => {
    api.fetchTachesPlan.mockRejectedValue(new Error('Lecture impossible'));
    rendre();
    expect(await screen.findByDisplayValue('Chantier fictif')).toBeTruthy();
  });
});
