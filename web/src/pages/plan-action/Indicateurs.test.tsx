// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { IndicateursPlan } from '../../api.js';

const api = vi.hoisted(() => ({
  fetchIndicateursPlan: vi.fn(),
  releverIndicateursPlan: vi.fn(),
  creerIndicateurPlan: vi.fn(),
  modifierIndicateurPlan: vi.fn(),
  supprimerIndicateurPlan: vi.fn(),
  saisirReleveIndicateur: vi.fn(),
  supprimerReleveIndicateur: vi.fn(),
}));
vi.mock('../../api.js', () => api);
import { Indicateurs } from './Indicateurs.js';

const catalogue: IndicateursPlan['catalogue'] = [
  {
    mesure: 'rdv',
    libelle: 'Rendez-vous',
    unite: 'nombre',
    nature: 'periode',
    description: 'Rendez-vous de la période.',
  },
  {
    mesure: 'pipeline',
    libelle: 'Pipeline ouvert',
    unite: 'euros',
    nature: 'instant',
    description: 'Montant ouvert.',
  },
];
const rdv: IndicateursPlan['indicateurs'][number] = {
  id: 'i1',
  libelle: 'Rendez-vous clients',
  mesure: 'rdv',
  unite: 'nombre',
  frequence: 'mois',
  sens: 'hausse',
  cible: 8,
  valeurDepart: 2,
  debut: '2027-01-01',
  releves: [
    { periode: '2027-01-01', valeur: 2, origine: 'auto' },
    { periode: '2027-02-01', valeur: 4, origine: 'manuel' },
    { periode: '2027-03-01', valeur: 5, origine: 'auto' },
  ],
  derniere: { periode: '2027-03-01', valeur: 5 },
  tendance: 'hausse',
  favorable: true,
  progression: 50,
};
const donnees = (indicateurs = [rdv]): IndicateursPlan => ({ catalogue, indicateurs });

const rendre = (statut: 'brouillon' | 'valide' | 'actif' | 'clos' = 'valide') => {
  const onErreur = vi.fn();
  render(<Indicateurs slug="demo" id="p1" statut={statut} onErreur={onErreur} />);
  return { onErreur };
};
const carte = async () => within(await screen.findByRole('group', { name: 'Rendez-vous clients' }));

describe("Plan d'action : indicateurs", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.fetchIndicateursPlan.mockResolvedValue(donnees());
  });
  afterEach(() => cleanup());

  it('montre la dernière valeur, la cible, la tendance et la progression', async () => {
    rendre();
    const c = await carte();
    expect(c.getByText('5')).toBeTruthy();
    expect(c.getByText(/Dernier relevé : mars 2027/)).toBeTruthy();
    expect(c.getByText(/Rendez-vous · par mois/)).toBeTruthy();
    expect(c.getByText('En hausse').className).toContain('bon');
    expect(c.getByText(/50 % du chemin vers la cible/)).toBeTruthy();
    expect(c.getByRole('img', { name: /Courbe de Rendez-vous clients : 3 relevés/ })).toBeTruthy();
    expect(api.fetchIndicateursPlan).toHaveBeenCalledWith('demo', 'p1');
  });

  it('sans indicateur, le dit et propose d’en ajouter', async () => {
    api.fetchIndicateursPlan.mockResolvedValue(donnees([]));
    rendre();
    expect(await screen.findByText('Aucun indicateur pour l’instant.')).toBeTruthy();
    expect(screen.getByRole('form', { name: 'Ajouter un indicateur' })).toBeTruthy();
  });

  it('ajoute un indicateur du catalogue avec son libellé proposé', async () => {
    api.fetchIndicateursPlan.mockResolvedValue(donnees([]));
    api.creerIndicateurPlan.mockResolvedValue({});
    rendre();
    const f = within(await screen.findByRole('form', { name: 'Ajouter un indicateur' }));
    fireEvent.change(f.getByLabelText('Mesure'), { target: { value: 'rdv' } });
    expect(f.getByLabelText<HTMLInputElement>('Libellé').value).toBe('Rendez-vous');
    expect(f.getByText('Rendez-vous de la période.')).toBeTruthy();
    fireEvent.change(f.getByLabelText('Cible'), { target: { value: '8' } });
    fireEvent.click(f.getByRole('button', { name: 'Ajouter l’indicateur' }));
    await waitFor(() =>
      expect(api.creerIndicateurPlan).toHaveBeenCalledWith('demo', 'p1', {
        libelle: 'Rendez-vous',
        mesure: 'rdv',
        frequence: 'mois',
        sens: 'hausse',
        cible: 8,
        valeurDepart: null,
      }),
    );
    await waitFor(() => expect(api.fetchIndicateursPlan).toHaveBeenCalledTimes(2));
  });

  it('une saisie manuelle demande son unité ; sans libellé, rien n’est envoyé', async () => {
    api.fetchIndicateursPlan.mockResolvedValue(donnees([]));
    api.creerIndicateurPlan.mockResolvedValue({});
    rendre();
    const f = within(await screen.findByRole('form', { name: 'Ajouter un indicateur' }));
    expect(f.queryByLabelText('Unité')).toBeNull();
    fireEvent.change(f.getByLabelText('Mesure'), { target: { value: 'manuelle' } });
    fireEvent.click(f.getByRole('button', { name: 'Ajouter l’indicateur' }));
    expect(api.creerIndicateurPlan).not.toHaveBeenCalled();
    fireEvent.change(f.getByLabelText('Libellé'), { target: { value: 'Satisfaction' } });
    fireEvent.change(f.getByLabelText('Unité'), { target: { value: 'pourcent' } });
    fireEvent.change(f.getByLabelText('Fréquence'), { target: { value: 'trimestre' } });
    fireEvent.click(f.getByRole('button', { name: 'Ajouter l’indicateur' }));
    await waitFor(() =>
      expect(api.creerIndicateurPlan).toHaveBeenCalledWith('demo', 'p1', {
        libelle: 'Satisfaction',
        mesure: 'manuelle',
        unite: 'pourcent',
        frequence: 'trimestre',
        sens: 'hausse',
        cible: null,
        valeurDepart: null,
      }),
    );
  });

  it('saisit un relevé à la main', async () => {
    api.saisirReleveIndicateur.mockResolvedValue({});
    rendre();
    const c = await carte();
    fireEvent.change(c.getByLabelText('Date du relevé'), { target: { value: '2027-04-12' } });
    fireEvent.change(c.getByLabelText('Valeur du relevé'), { target: { value: '7,5' } });
    fireEvent.click(c.getByRole('button', { name: 'Saisir le relevé' }));
    await waitFor(() =>
      expect(api.saisirReleveIndicateur).toHaveBeenCalledWith('demo', 'p1', 'i1', {
        periode: '2027-04-12',
        valeur: 7.5,
      }),
    );
  });

  it('un relevé saisi se retire ; un relevé automatique n’a pas de bouton', async () => {
    api.supprimerReleveIndicateur.mockResolvedValue({ ok: true });
    rendre();
    const c = await carte();
    expect(c.getAllByRole('button', { name: /Retirer le relevé/ })).toHaveLength(1);
    fireEvent.click(c.getByRole('button', { name: 'Retirer le relevé de février 2027' }));
    await waitFor(() =>
      expect(api.supprimerReleveIndicateur).toHaveBeenCalledWith('demo', 'p1', 'i1', '2027-02-01'),
    );
  });

  it('règle la cible en quittant le champ et vide la cible si le champ est vidé', async () => {
    api.modifierIndicateurPlan.mockResolvedValue({});
    rendre();
    const c = await carte();
    const cible = c.getByLabelText('Cible');
    fireEvent.change(cible, { target: { value: '12' } });
    fireEvent.blur(cible);
    await waitFor(() =>
      expect(api.modifierIndicateurPlan).toHaveBeenCalledWith('demo', 'p1', 'i1', { cible: 12 }),
    );
    fireEvent.change(cible, { target: { value: '' } });
    fireEvent.blur(cible);
    await waitFor(() =>
      expect(api.modifierIndicateurPlan).toHaveBeenCalledWith('demo', 'p1', 'i1', { cible: null }),
    );
  });

  it('« Mettre à jour maintenant » relève les mesures d’un plan validé', async () => {
    api.releverIndicateursPlan.mockResolvedValue(donnees());
    rendre('valide');
    fireEvent.click(await screen.findByRole('button', { name: 'Mettre à jour maintenant' }));
    await waitFor(() => expect(api.releverIndicateursPlan).toHaveBeenCalledWith('demo', 'p1'));
  });

  it('sur un brouillon, explique que les relevés démarrent à la validation', async () => {
    rendre('brouillon');
    expect(
      await screen.findByText(/Les relevés automatiques démarrent à la validation/),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Mettre à jour maintenant' })).toBeNull();
  });

  it('supprime un indicateur après confirmation seulement', async () => {
    api.supprimerIndicateurPlan.mockResolvedValue({ ok: true });
    const confirmation = vi
      .spyOn(window, 'confirm')
      .mockReturnValueOnce(false)
      .mockReturnValueOnce(true);
    rendre();
    const c = await carte();
    fireEvent.click(c.getByRole('button', { name: 'Supprimer l’indicateur' }));
    expect(api.supprimerIndicateurPlan).not.toHaveBeenCalled();
    fireEvent.click(c.getByRole('button', { name: 'Supprimer l’indicateur' }));
    await waitFor(() =>
      expect(api.supprimerIndicateurPlan).toHaveBeenCalledWith('demo', 'p1', 'i1'),
    );
    confirmation.mockRestore();
  });

  it('montre le refus du serveur', async () => {
    api.saisirReleveIndicateur.mockRejectedValue(new Error('Valeur invalide'));
    const { onErreur } = rendre();
    const c = await carte();
    fireEvent.change(c.getByLabelText('Date du relevé'), { target: { value: '2027-04-12' } });
    fireEvent.change(c.getByLabelText('Valeur du relevé'), { target: { value: '3' } });
    fireEvent.click(c.getByRole('button', { name: 'Saisir le relevé' }));
    await waitFor(() => expect(onErreur).toHaveBeenCalledWith('Valeur invalide'));
  });

  it('un échec de lecture s’affiche sans casser l’écran', async () => {
    api.fetchIndicateursPlan.mockRejectedValue(new Error('indisponible'));
    const { onErreur } = rendre();
    await waitFor(() => expect(onErreur).toHaveBeenCalledWith('indisponible'));
  });
});
