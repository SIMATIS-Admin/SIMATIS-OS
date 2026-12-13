// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PartagePlan } from '../../api.js';

const api = vi.hoisted(() => ({ ouvrirPartie: vi.fn(), fermerPartie: vi.fn() }));
vi.mock('../../api.js', () => api);
import { PartiesOuvertes } from './PartiesOuvertes.js';

const membres = [
  { id: 'a2', libelle: 'Responsable des ventes' },
  { id: 'a3', libelle: 'Responsable des achats' },
];
const chantiers = [
  { id: 'c1', numero: 1, titre: 'Offre' },
  { id: 'c2', numero: 2, titre: 'Gestion' },
];
const actions = [
  { id: 'x1', ref: '1.1', titre: 'Écrire l’offre' },
  { id: 'x2', ref: '2.1', titre: 'Piloter le budget' },
];
const plan = { mode: 'a_blanc', ouvertures: [] } as unknown as PartagePlan;

const rendre = (
  ouvertures: PartagePlan['ouvertures'] = [],
  onChange = vi.fn(),
  onErreur = vi.fn(),
) =>
  render(
    <PartiesOuvertes
      slug="demo"
      id="p1"
      ouvertures={ouvertures}
      membres={membres}
      chantiers={chantiers}
      actions={actions}
      onChange={onChange}
      onErreur={onErreur}
    />,
  );

describe('Plan d’action : parties ouvertes à un membre (écran)', () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('dit que, par défaut, un membre ne voit que sa partie', () => {
    rendre();
    expect(screen.getByText(/par défaut.*sa partie/i)).toBeTruthy();
    expect(screen.getByText(/rien d.ouvert/i)).toBeTruthy();
  });

  it('ouvre un chantier en aperçu à un membre', async () => {
    api.ouvrirPartie.mockResolvedValue(plan);
    const onChange = vi.fn();
    rendre([], onChange);
    const bouton = screen.getByRole<HTMLButtonElement>('button', { name: 'Ouvrir' });
    expect(bouton.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Membre'), { target: { value: 'a2' } });
    fireEvent.change(screen.getByLabelText('Partie à ouvrir'), {
      target: { value: 'chantier:c2' },
    });
    fireEvent.change(screen.getByLabelText('Niveau'), { target: { value: 'apercu' } });
    fireEvent.click(bouton);
    await waitFor(() =>
      expect(api.ouvrirPartie).toHaveBeenCalledWith('demo', 'p1', {
        acteurId: 'a2',
        cible: 'chantier',
        cibleId: 'c2',
        niveau: 'apercu',
      }),
    );
    await waitFor(() => expect(onChange).toHaveBeenCalledWith(plan));
  });

  it('ouvre une action, puis les indicateurs sans niveau', async () => {
    api.ouvrirPartie.mockResolvedValue(plan);
    rendre();
    fireEvent.change(screen.getByLabelText('Membre'), { target: { value: 'a3' } });
    fireEvent.change(screen.getByLabelText('Partie à ouvrir'), { target: { value: 'action:x2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Ouvrir' }));
    await waitFor(() =>
      expect(api.ouvrirPartie).toHaveBeenLastCalledWith('demo', 'p1', {
        acteurId: 'a3',
        cible: 'action',
        cibleId: 'x2',
        niveau: 'detail',
      }),
    );
    fireEvent.change(screen.getByLabelText('Partie à ouvrir'), {
      target: { value: 'indicateurs' },
    });
    expect(screen.getByLabelText<HTMLSelectElement>('Niveau').disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Ouvrir' }));
    await waitFor(() =>
      expect(api.ouvrirPartie).toHaveBeenLastCalledWith('demo', 'p1', {
        acteurId: 'a3',
        cible: 'indicateurs',
      }),
    );
  });

  it('liste ce qui est ouvert, par personne, et le ferme', async () => {
    api.fermerPartie.mockResolvedValue(plan);
    const onChange = vi.fn();
    rendre(
      [
        {
          id: 'o1',
          acteurId: 'a2',
          personne: 'Responsable des ventes',
          cible: 'chantier',
          cibleId: 'c2',
          libelle: 'Chantier 2 : Gestion',
          niveau: 'apercu',
        },
        {
          id: 'o2',
          acteurId: 'a2',
          personne: 'Responsable des ventes',
          cible: 'avancement',
          cibleId: null,
          libelle: 'L’avancement global',
          niveau: 'detail',
        },
      ],
      onChange,
    );
    const ligne = screen.getByRole('group', { name: /Responsable des ventes/ });
    expect(within(ligne).getByText(/Chantier 2 : Gestion/)).toBeTruthy();
    expect(within(ligne).getByText(/aperçu/i)).toBeTruthy();
    expect(within(ligne).getByText(/L’avancement global/)).toBeTruthy();
    fireEvent.click(within(ligne).getAllByRole('button', { name: 'Fermer' })[0]!);
    await waitFor(() => expect(api.fermerPartie).toHaveBeenCalledWith('demo', 'p1', 'o1'));
    await waitFor(() => expect(onChange).toHaveBeenCalledWith(plan));
  });

  it('remonte l’erreur du serveur', async () => {
    api.ouvrirPartie.mockRejectedValue(new Error('Le dirigeant voit déjà tout le plan'));
    const onErreur = vi.fn();
    rendre([], vi.fn(), onErreur);
    fireEvent.change(screen.getByLabelText('Membre'), { target: { value: 'a2' } });
    fireEvent.change(screen.getByLabelText('Partie à ouvrir'), { target: { value: 'avancement' } });
    fireEvent.click(screen.getByRole('button', { name: 'Ouvrir' }));
    await waitFor(() =>
      expect(onErreur).toHaveBeenCalledWith('Le dirigeant voit déjà tout le plan'),
    );
  });
});
