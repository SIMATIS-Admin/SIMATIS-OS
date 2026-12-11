// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { planGantt } from './fixture.js';

const api = vi.hoisted(() => ({
  ajouterDateContrat: vi.fn(),
  supprimerDateContrat: vi.fn(),
}));
vi.mock('../../api.js', () => api);
import { Contrat } from './Contrat.js';

const dates = [
  { id: 'd1', date: '2027-02-12', libelle: 'Livraison au contrat', actionId: 'a1' },
  { id: 'd2', date: '2027-06-30', libelle: 'Fin de phase', actionId: null },
];
const rendre = (liste = dates) => {
  const onChange = vi.fn();
  const onErreur = vi.fn();
  render(
    <Contrat
      slug="demo"
      id="p1"
      complet={planGantt()}
      dates={liste}
      onChange={onChange}
      onErreur={onErreur}
    />,
  );
  return { onChange, onErreur };
};

describe("Plan d'action : dates du contrat", () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => cleanup());

  it('liste les dates avec l’action liée et signale le dépassement', () => {
    rendre();
    expect(screen.getByText('Livraison au contrat')).toBeTruthy();
    expect(screen.getByText(/12\/02\/2027/)).toBeTruthy();
    expect(screen.getByText(/1\.1 dépasse de 14 j/)).toBeTruthy();
    expect(screen.getByText('Fin de phase')).toBeTruthy();
  });

  it('dit qu’il n’y a pas encore de date', () => {
    rendre([]);
    expect(screen.getByText(/Aucune date de contrat/)).toBeTruthy();
  });

  it('ajoute une date avec son action puis demande la relecture', async () => {
    api.ajouterDateContrat.mockResolvedValue({ id: 'd3' });
    const { onChange } = rendre();
    fireEvent.change(screen.getByLabelText('Libellé de la date du contrat'), {
      target: { value: 'Bilan contractuel' },
    });
    fireEvent.change(screen.getByLabelText('Date du contrat'), { target: { value: '2027-09-01' } });
    fireEvent.change(screen.getByLabelText('Action concernée'), { target: { value: 'a4' } });
    fireEvent.click(screen.getByRole('button', { name: 'Ajouter la date' }));
    await waitFor(() =>
      expect(api.ajouterDateContrat).toHaveBeenCalledWith('demo', 'p1', {
        libelle: 'Bilan contractuel',
        date: '2027-09-01',
        actionId: 'a4',
      }),
    );
    await waitFor(() => expect(onChange).toHaveBeenCalled());
  });

  it('n’envoie rien sans libellé ni date', () => {
    rendre();
    fireEvent.click(screen.getByRole('button', { name: 'Ajouter la date' }));
    expect(api.ajouterDateContrat).not.toHaveBeenCalled();
  });

  it('supprime une date', async () => {
    api.supprimerDateContrat.mockResolvedValue({ ok: true });
    const { onChange } = rendre();
    fireEvent.click(screen.getByRole('button', { name: 'Supprimer la date « Fin de phase »' }));
    await waitFor(() => expect(api.supprimerDateContrat).toHaveBeenCalledWith('demo', 'p1', 'd2'));
    await waitFor(() => expect(onChange).toHaveBeenCalled());
  });

  it('montre le refus du serveur', async () => {
    api.ajouterDateContrat.mockRejectedValue(new Error('Date invalide'));
    const { onErreur } = rendre();
    fireEvent.change(screen.getByLabelText('Libellé de la date du contrat'), {
      target: { value: 'X' },
    });
    fireEvent.change(screen.getByLabelText('Date du contrat'), { target: { value: '2027-09-01' } });
    fireEvent.click(screen.getByRole('button', { name: 'Ajouter la date' }));
    await waitFor(() => expect(onErreur).toHaveBeenCalledWith('Date invalide'));
  });
});
