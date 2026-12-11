// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { planFictif } from './fixture.js';
import { PlanVue } from './PlanVue.js';

class ApiErreur extends Error {}
const api = vi.hoisted(() => ({
  fetchPlan: vi.fn(),
  modifierPlan: vi.fn(),
  decalerPlan: vi.fn(),
  ajouterElementPlan: vi.fn(),
  modifierElementPlan: vi.fn(),
  supprimerElementPlan: vi.fn(),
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
  });
  afterEach(() => cleanup());

  it('affiche l’en-tête du plan : titre, nature, statut, démarrage, et le titre de l’écran', async () => {
    const { onTitre } = rendre();
    expect(await screen.findByDisplayValue('Plan fictif')).toBeTruthy();
    expect(screen.getByText('Plan formel')).toBeTruthy();
    expect(screen.getByLabelText('Statut du plan')).toHaveProperty('value', 'brouillon');
    expect(screen.getByLabelText('Démarrage')).toHaveProperty('value', '2027-01-04');
    expect(onTitre).toHaveBeenCalledWith('Plan fictif');
  });

  it('« ← Plans d’action » appelle onRetour', async () => {
    const { onRetour } = rendre();
    fireEvent.click(await screen.findByRole('button', { name: '← Plans d’action' }));
    expect(onRetour).toHaveBeenCalled();
  });

  it('renommer le plan l’enregistre et relit le plan', async () => {
    rendre();
    const champ = await screen.findByDisplayValue('Plan fictif');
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
    rendre();
    const ligne = (await screen.findByText('1.1')).closest('tr') as HTMLElement;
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

    it('glisser une barre enregistre les nouvelles dates puis relit le plan', async () => {
      api.modifierElementPlan.mockResolvedValue({ id: 'a1' });
      await ouvrirGantt();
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
});
