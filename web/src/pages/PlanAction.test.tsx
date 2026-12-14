// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Entreprise, PlanListe } from '../api.js';
import { PlanAction } from './PlanAction.js';

const api = vi.hoisted(() => ({
  fetchEntreprises: vi.fn(),
  fetchPlans: vi.fn(),
  creerPlan: vi.fn(),
  creerPlanExemple: vi.fn(),
  supprimerPlan: vi.fn(),
  fetchPlansCommerciaux: vi.fn(),
  fetchPlansDesMandats: vi.fn(),
  creerPlanFormel: vi.fn(),
}));
vi.mock('../api.js', () => api);
// Le plan ouvert a ses propres tests : ici seuls comptent ce que l'accueil lui passe et le retour.
vi.mock('./plan-action/PlanVue.js', () => ({
  PlanVue: ({ slug, id, onRetour }: { slug: string; id: string; onRetour: () => void }) => (
    <div>
      <span>Vue plan {id}</span>
      <span>Espace {slug}</span>
      <button onClick={onRetour}>← Plans d’action</button>
    </div>
  ),
}));

const plan = (n: number, extra: Partial<PlanListe> = {}): PlanListe => ({
  id: `p${n}`,
  nature: 'formel',
  entrepriseId: null,
  entrepriseNom: null,
  titre: `Plan fictif ${n}`,
  statut: 'brouillon',
  demarrage: '2027-01-04',
  nbChantiers: 3,
  nbActions: 11,
  nbRetards: 0,
  prochainJalon: null,
  createdAt: '2026-12-01T10:00:00Z',
  updatedAt: '2026-12-10T10:00:00Z',
  originePlanId: null,
  brouillon: null,
  conversation: null,
  ...extra,
});
const charger = (plans: PlanListe[] = [plan(1)], entreprises: Entreprise[] = []) => {
  api.fetchPlans.mockResolvedValue(plans);
  api.fetchEntreprises.mockResolvedValue(entreprises);
};

describe("Plan d'action : accueil", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.fetchPlansCommerciaux.mockResolvedValue([]);
    api.fetchPlansDesMandats.mockResolvedValue([]);
  });
  afterEach(() => cleanup());

  it("affiche « Aucun plan d'action pour l'instant. » sans plan", async () => {
    charger([]);
    render(<PlanAction slug="demo" instanceType="mandat" />);
    expect(await screen.findByText('Aucun plan d’action pour l’instant.')).toBeTruthy();
  });

  it('la liste signale les retards et le prochain jalon, rien quand tout est à l’heure', async () => {
    charger([
      plan(1, { nbRetards: 2, prochainJalon: { libelle: 'Revue fictive', date: '2027-04-01' } }),
      plan(2),
    ]);
    render(<PlanAction slug="demo" instanceType="mandat" />);
    const ligne1 = (await screen.findByText('Plan fictif 1')).closest('li') as HTMLElement;
    expect(within(ligne1).getByText(/2 en retard/)).toBeTruthy();
    expect(within(ligne1).getByText(/Revue fictive/)).toBeTruthy();
    expect(within(ligne1).getByText(/01\/04\/2027/)).toBeTruthy();
    const ligne2 = screen.getByText('Plan fictif 2').closest('li') as HTMLElement;
    expect(within(ligne2).queryByText(/en retard/)).toBeNull();
  });

  it('liste un plan avec sa nature, son statut, ses compteurs et la pastille Bêta', async () => {
    charger([
      plan(1, { statut: 'valide' }),
      plan(2, { nature: 'commercial', entrepriseNom: 'Entreprise Fictive A', nbActions: 1 }),
    ]);
    render(<PlanAction slug="demo" instanceType="mandat" />);
    const ligne1 = (await screen.findByText('Plan fictif 1')).closest('li') as HTMLElement;
    expect(within(ligne1).getByText(/Plan formel/)).toBeTruthy();
    expect(within(ligne1).getByText(/Validé/)).toBeTruthy();
    expect(within(ligne1).getByText(/3 chantiers/)).toBeTruthy();
    expect(within(ligne1).getByText(/11 actions/)).toBeTruthy();
    const ligne2 = screen.getByText('Plan fictif 2').closest('li') as HTMLElement;
    expect(within(ligne2).getByText(/Plan commercial/)).toBeTruthy();
    expect(within(ligne2).getByText(/Entreprise Fictive A/)).toBeTruthy();
    expect(within(ligne2).getByText(/1 action\b/)).toBeTruthy();
    expect(screen.getAllByText('Bêta').length).toBeGreaterThan(0);
  });

  it('« Créer un exemple » appelle creerPlanExemple puis ouvre le plan', async () => {
    charger([]);
    api.creerPlanExemple.mockResolvedValue({ id: 'ex1' });
    render(<PlanAction slug="demo" instanceType="mandat" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Créer un exemple' }));
    expect(await screen.findByText('Vue plan ex1')).toBeTruthy();
    expect(api.creerPlanExemple).toHaveBeenCalledWith('demo');
  });

  it("« Nouveau plan » dans un mandat crée un plan formel avec le titre saisi, sans demander d'entreprise", async () => {
    charger([]);
    api.creerPlan.mockResolvedValue({ id: 'n1' });
    render(<PlanAction slug="demo" instanceType="mandat" />);
    fireEvent.click(await screen.findByRole('button', { name: '+ Nouveau plan' }));
    expect(screen.queryByLabelText('Entreprise')).toBeNull();
    fireEvent.change(screen.getByLabelText('Titre du plan'), {
      target: { value: 'Mon plan fictif' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Créer et ouvrir' }));
    await waitFor(() =>
      expect(api.creerPlan).toHaveBeenCalledWith('demo', {
        titre: 'Mon plan fictif',
        nature: 'formel',
      }),
    );
    expect(await screen.findByText('Vue plan n1')).toBeTruthy();
  });

  it('dans l’instance propre, « Nouveau plan » crée un plan commercial et demande l’entreprise', async () => {
    charger([], [{ id: 'e1', nom: 'Entreprise Fictive A' } as Entreprise]);
    api.creerPlan.mockResolvedValue({ id: 'n2' });
    render(<PlanAction slug="demo" instanceType="propre" />);
    fireEvent.click(await screen.findByRole('button', { name: '+ Nouveau plan' }));
    fireEvent.change(screen.getByLabelText('Titre du plan'), {
      target: { value: 'Offre fictive' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Créer et ouvrir' }));
    await waitFor(() =>
      expect(api.creerPlan).toHaveBeenCalledWith('demo', {
        titre: 'Offre fictive',
        nature: 'commercial',
        entrepriseId: 'e1',
      }),
    );
  });

  it('la suppression demande confirmation et ne supprime rien si on refuse', async () => {
    charger();
    const confirmer = vi.spyOn(window, 'confirm');
    render(<PlanAction slug="demo" instanceType="mandat" />);
    const bouton = await screen.findByRole('button', { name: 'Supprimer le plan' });
    confirmer.mockReturnValueOnce(false);
    fireEvent.click(bouton);
    expect(confirmer).toHaveBeenCalledWith('Supprimer ce plan et tout son contenu ?');
    expect(api.supprimerPlan).not.toHaveBeenCalled();
    confirmer.mockReturnValueOnce(true);
    api.supprimerPlan.mockResolvedValue({ ok: true });
    fireEvent.click(bouton);
    await waitFor(() => expect(api.supprimerPlan).toHaveBeenCalledWith('demo', 'p1'));
    confirmer.mockRestore();
  });

  it('« Ouvrir » affiche le plan, « ← Plans d’action » revient à la liste', async () => {
    charger();
    render(<PlanAction slug="demo" instanceType="mandat" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Ouvrir' }));
    expect(await screen.findByText('Vue plan p1')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '← Plans d’action' }));
    expect(await screen.findByText('Plan fictif 1')).toBeTruthy();
  });

  it('ouvre directement le plan demandé par le lien', async () => {
    charger();
    render(<PlanAction slug="demo" instanceType="mandat" ouvrir="p1" />);
    expect(await screen.findByText('Vue plan p1')).toBeTruthy();
  });

  describe('depuis le plan commercial', () => {
    const commercial = (extra = {}) => ({
      id: 'c1',
      titre: 'Plan commercial fictif',
      demarrage: '2027-01-04',
      statut: 'envoye',
      nbChantiers: 2,
      nbActions: 6,
      dejaCopie: false,
      ...extra,
    });

    it('dans un mandat, propose de créer le plan formel et l’ouvre', async () => {
      charger([]);
      api.fetchPlansCommerciaux.mockResolvedValue([commercial()]);
      api.creerPlanFormel.mockResolvedValue({ id: 'f1' });
      render(<PlanAction slug="demo" instanceType="mandat" />);
      fireEvent.click(await screen.findByRole('button', { name: 'Depuis le plan commercial' }));
      expect(screen.getByText(/Plan commercial fictif/)).toBeTruthy();
      fireEvent.change(screen.getByLabelText('Démarrage à la signature'), {
        target: { value: '2027-02-01' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Créer le plan formel' }));
      await waitFor(() =>
        expect(api.creerPlanFormel).toHaveBeenCalledWith('demo', {
          planCommercialId: 'c1',
          demarrage: '2027-02-01',
        }),
      );
      expect(await screen.findByText('Vue plan f1')).toBeTruthy();
    });

    it('sans démarrage choisi, le démarrage du plan commercial est gardé', async () => {
      charger([]);
      api.fetchPlansCommerciaux.mockResolvedValue([commercial()]);
      api.creerPlanFormel.mockResolvedValue({ id: 'f1' });
      render(<PlanAction slug="demo" instanceType="mandat" />);
      fireEvent.click(await screen.findByRole('button', { name: 'Depuis le plan commercial' }));
      fireEvent.click(screen.getByRole('button', { name: 'Créer le plan formel' }));
      await waitFor(() =>
        expect(api.creerPlanFormel).toHaveBeenCalledWith('demo', { planCommercialId: 'c1' }),
      );
    });

    it('un refus du serveur reste affiché dans la fenêtre', async () => {
      charger([]);
      api.fetchPlansCommerciaux.mockResolvedValue([commercial()]);
      api.creerPlanFormel.mockRejectedValue(
        new Error('Ce plan commercial a déjà donné un plan formel.'),
      );
      render(<PlanAction slug="demo" instanceType="mandat" />);
      fireEvent.click(await screen.findByRole('button', { name: 'Depuis le plan commercial' }));
      fireEvent.click(screen.getByRole('button', { name: 'Créer le plan formel' }));
      expect(
        await screen.findByText('Ce plan commercial a déjà donné un plan formel.'),
      ).toBeTruthy();
    });

    it('pas de bouton quand aucun plan commercial n’attend, ou qu’il est déjà copié', async () => {
      charger([]);
      render(<PlanAction slug="demo" instanceType="mandat" />);
      await screen.findByText('Aucun plan d’action pour l’instant.');
      expect(screen.queryByRole('button', { name: 'Depuis le plan commercial' })).toBeNull();
      cleanup();
      api.fetchPlansCommerciaux.mockResolvedValue([commercial({ dejaCopie: true })]);
      render(<PlanAction slug="demo" instanceType="mandat" />);
      await screen.findByText('Aucun plan d’action pour l’instant.');
      expect(screen.queryByRole('button', { name: 'Depuis le plan commercial' })).toBeNull();
    });

    it('dans l’espace de Marc, ne cherche pas de plan commercial à copier', async () => {
      charger([]);
      render(<PlanAction slug="demo" instanceType="propre" />);
      await screen.findByText('Aucun plan d’action pour l’instant.');
      expect(api.fetchPlansCommerciaux).not.toHaveBeenCalled();
    });
  });

  describe('plans des mandats dans l’espace de Marc', () => {
    it('liste les plans des mandats avec leur espace et ouvre le plan dans cet espace', async () => {
      charger([plan(1, { nature: 'commercial' })]);
      api.fetchPlansDesMandats.mockResolvedValue([
        {
          ...plan(7, { titre: 'Plan de commercialisation fictif', statut: 'valide' }),
          instanceSlug: 'mandat-fictif',
          instanceNom: 'Mandat Fictif',
        },
      ]);
      render(<PlanAction slug="demo" instanceType="propre" />);
      const section = (await screen.findByRole('heading', { name: 'Plans des mandats' })).closest(
        '.panel',
      ) as HTMLElement;
      expect(within(section).getByText('Plan de commercialisation fictif')).toBeTruthy();
      expect(within(section).getByText(/Mandat Fictif · Plan formel · Validé/)).toBeTruthy();
      // Pas de suppression depuis l'espace de Marc : elle se fait dans l'espace du mandat.
      expect(within(section).queryByRole('button', { name: 'Supprimer le plan' })).toBeNull();
      fireEvent.click(within(section).getByRole('button', { name: 'Ouvrir' }));
      expect(await screen.findByText('Vue plan p7')).toBeTruthy();
      expect(screen.getByText('Espace mandat-fictif')).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: '← Plans d’action' }));
      expect(await screen.findByRole('heading', { name: 'Plans des mandats' })).toBeTruthy();
    });

    it('dans un mandat, ne cherche pas les plans des autres mandats', async () => {
      charger([]);
      render(<PlanAction slug="demo" instanceType="mandat" />);
      await screen.findByText('Aucun plan d’action pour l’instant.');
      expect(api.fetchPlansDesMandats).not.toHaveBeenCalled();
      expect(screen.queryByRole('heading', { name: 'Plans des mandats' })).toBeNull();
    });
  });
});
