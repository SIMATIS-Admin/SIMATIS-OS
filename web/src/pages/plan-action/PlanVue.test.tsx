// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { planFictif } from './fixture.js';
import { PlanVue } from './PlanVue.js';

class ApiErreur extends Error {}
const api = vi.hoisted(() => ({
  fetchPlan: vi.fn(),
  modifierPlan: vi.fn(),
  ajouterElementPlan: vi.fn(),
  modifierElementPlan: vi.fn(),
  supprimerElementPlan: vi.fn(),
}));
vi.mock('../../api.js', () => api);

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
});
