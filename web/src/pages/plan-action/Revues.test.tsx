// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RevuePlan } from '../../api.js';
import { planFictif } from './fixture.js';
import { Revues } from './Revues.js';

const api = vi.hoisted(() => ({
  fetchRevuesPlan: vi.fn(),
  preparerRevuePlan: vi.fn(),
  modifierRevuePlan: vi.fn(),
  supprimerRevuePlan: vi.fn(),
  demanderDecisionsRevue: vi.fn(),
}));
vi.mock('../../api.js', () => api);

const revue = (o: Partial<RevuePlan> = {}): RevuePlan => ({
  id: 'r1',
  jalonId: null,
  date: '2027-04-01',
  statut: 'preparee',
  preparation: {
    suivi: {
      avancement: { faites: 1, total: 3, pourcentage: 33 },
      retards: [{ ref: '1.1', titre: 'Grille', fin: '2027-03-10', jours: 5 }],
      jalonsManques: [{ libelle: 'Bilan', date: '2027-03-01', jours: 14 }],
      prochainsJalons: [],
    },
    changements: ['Action 1.1 « Grille » : fin 01/02/2027 → 01/03/2027'],
  },
  compteRendu: null,
  tenueLe: null,
  createdAt: '2027-04-01T09:00:00Z',
  ...o,
});
const rendre = (
  statut: 'brouillon' | 'valide' | 'clos' = 'valide',
  nature: 'formel' | 'commercial' = 'formel',
) => {
  const onChange = vi.fn();
  const onErreur = vi.fn();
  const complet = planFictif();
  complet.jalons = [
    {
      id: 'j1',
      date: '2027-04-01',
      libelle: 'Revue du trimestre',
      type: 'revue',
      actionId: null,
      atteintLe: null,
    },
    {
      id: 'j2',
      date: '2027-05-01',
      libelle: 'Livraison',
      type: 'jalon',
      actionId: null,
      atteintLe: null,
    },
    {
      id: 'j3',
      date: '2027-01-01',
      libelle: 'Bilan fait',
      type: 'bilan',
      actionId: null,
      atteintLe: '2027-01-02',
    },
  ];
  render(
    <Revues
      slug="demo"
      id="p1"
      nature={nature}
      statut={statut}
      jalons={complet.jalons}
      onChange={onChange}
      onErreur={onErreur}
    />,
  );
  return { onChange, onErreur };
};

describe('Revues du plan (écran)', () => {
  beforeEach(() => {
    api.fetchRevuesPlan.mockResolvedValue([revue()]);
  });
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('montre la préparation : avancement, retards, jalons manqués, changements depuis la dernière revue', async () => {
    rendre();
    expect(await screen.findByText('Revue du 01/04/2027')).toBeTruthy();
    expect(screen.getByText('1 action faite sur 3 (33 %)')).toBeTruthy();
    expect(screen.getByText(/1\.1 Grille — 5 jours de retard/)).toBeTruthy();
    expect(screen.getByText(/Bilan — 14 jours de retard/)).toBeTruthy();
    expect(screen.getByText(/fin 01\/02\/2027 → 01\/03\/2027/)).toBeTruthy();
  });

  it('avant la validation ou sur un plan commercial, explique pourquoi il n’y a pas de revue', async () => {
    api.fetchRevuesPlan.mockResolvedValue([]);
    rendre('brouillon');
    expect(await screen.findByText(/Les revues se tiennent pendant le suivi/)).toBeTruthy();
    cleanup();
    rendre('valide', 'commercial');
    expect(await screen.findByText('Un plan commercial n’a pas de revue.')).toBeTruthy();
  });

  it('prépare une revue, rattachée à un jalon de revue ou de bilan non atteint', async () => {
    api.fetchRevuesPlan.mockResolvedValue([]);
    api.preparerRevuePlan.mockResolvedValue(revue());
    rendre();
    const choix = await screen.findByLabelText('Jalon de la revue');
    const options = within(choix)
      .getAllByRole('option')
      .map((o) => o.textContent);
    expect(options).toEqual(['Sans jalon', '01/04/2027 — Revue du trimestre']);
    fireEvent.change(choix, { target: { value: 'j1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Préparer la revue' }));
    await waitFor(() =>
      expect(api.preparerRevuePlan).toHaveBeenCalledWith('demo', 'p1', { jalonId: 'j1' }),
    );
  });

  it('le compte rendu s’enregistre en quittant le champ', async () => {
    api.modifierRevuePlan.mockResolvedValue(revue({ compteRendu: 'Décaler la grille.' }));
    rendre();
    const champ = await screen.findByLabelText('Compte rendu de la revue');
    fireEvent.change(champ, { target: { value: 'Décaler la grille.' } });
    fireEvent.blur(champ);
    await waitFor(() =>
      expect(api.modifierRevuePlan).toHaveBeenCalledWith('demo', 'p1', 'r1', {
        compteRendu: 'Décaler la grille.',
      }),
    );
  });

  it('« Demander les changements à Claude » envoie le compte rendu puis relit le plan', async () => {
    api.fetchRevuesPlan.mockResolvedValue([revue({ compteRendu: 'Décaler la grille.' })]);
    api.demanderDecisionsRevue.mockResolvedValue({ messages: [], enCours: { demandeLe: 'x' } });
    const { onChange } = rendre();
    fireEvent.click(
      await screen.findByRole('button', { name: 'Demander les changements à Claude' }),
    );
    await waitFor(() =>
      expect(api.demanderDecisionsRevue).toHaveBeenCalledWith('demo', 'p1', 'r1'),
    );
    await waitFor(() => expect(onChange).toHaveBeenCalled());
  });

  it('tenir la revue demande confirmation, puis relit le plan (le jalon est coché)', async () => {
    api.modifierRevuePlan.mockResolvedValue(revue({ statut: 'tenue', tenueLe: '2027-04-01' }));
    const confirmer = vi.spyOn(window, 'confirm').mockReturnValue(true);
    const { onChange } = rendre();
    fireEvent.click(await screen.findByRole('button', { name: 'Marquer la revue comme tenue' }));
    expect(confirmer).toHaveBeenCalled();
    await waitFor(() =>
      expect(api.modifierRevuePlan).toHaveBeenCalledWith('demo', 'p1', 'r1', { statut: 'tenue' }),
    );
    await waitFor(() => expect(onChange).toHaveBeenCalled());
    confirmer.mockRestore();
  });

  it('une revue tenue n’offre plus ni écriture ni suppression', async () => {
    api.fetchRevuesPlan.mockResolvedValue([
      revue({ statut: 'tenue', tenueLe: '2027-04-02', compteRendu: 'Fait.' }),
    ]);
    rendre();
    expect(await screen.findByText(/Tenue le 02\/04\/2027/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Marquer la revue comme tenue' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Supprimer la revue' })).toBeNull();
    expect(screen.getByText('Fait.')).toBeTruthy();
  });

  it('supprimer une revue préparée demande confirmation', async () => {
    api.supprimerRevuePlan.mockResolvedValue({ ok: true });
    const confirmer = vi.spyOn(window, 'confirm').mockReturnValue(true);
    rendre();
    fireEvent.click(await screen.findByRole('button', { name: 'Supprimer la revue' }));
    await waitFor(() => expect(api.supprimerRevuePlan).toHaveBeenCalledWith('demo', 'p1', 'r1'));
    confirmer.mockRestore();
  });

  it('un refus du serveur s’affiche', async () => {
    api.preparerRevuePlan.mockRejectedValue(
      new Error('Validez le plan avant de préparer une revue.'),
    );
    api.fetchRevuesPlan.mockResolvedValue([]);
    const { onErreur } = rendre();
    fireEvent.click(await screen.findByRole('button', { name: 'Préparer la revue' }));
    await waitFor(() =>
      expect(onErreur).toHaveBeenCalledWith('Validez le plan avant de préparer une revue.'),
    );
  });
});
