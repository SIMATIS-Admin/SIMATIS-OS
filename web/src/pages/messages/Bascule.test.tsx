// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../messages.js', () => ({
  basculerBoite: vi.fn(),
  copierBoite: vi.fn(),
  fetchColonneMails: vi.fn(),
  fetchEtatBoite: vi.fn(),
}));

import { ApiError } from '../../api.js';
import {
  basculerBoite,
  fetchColonneMails,
  fetchEtatBoite,
  type EtatBascule,
} from '../../messages.js';
import { Bandeaux } from './Bandeaux.js';
import { estCopiee } from './copie.js';
import { boiteCopiee, colonneMails } from './essais.js';
import { useBoite } from './useBoite.js';

const filtres = vi.fn();
function Ecran() {
  const boite = useBoite('demo', true);
  return estCopiee(boite.etat) ? (
    <Bandeaux slug="demo" etat={boite.etat} basculer={boite.basculer} onFiltres={filtres} />
  ) : null;
}
const texte = () => (document.body.textContent ?? '').replace(/[\u00a0\u202f]/g, ' ');
const passer = () => screen.getByRole('button', { name: 'Passer sur Infomaniak' });
const gmail = { possible: false, raison: 'Disponible chez Infomaniak.', enAttente: 0 };
const montrer = (bascule: EtatBascule, plus: Parameters<typeof boiteCopiee>[0] = {}) => {
  vi.mocked(fetchEtatBoite).mockResolvedValue(boiteCopiee({ bascule, ...plus }));
  return render(<Ecran />);
};

describe('Passer de Gmail à Infomaniak', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.mocked(basculerBoite).mockReset();
    vi.mocked(fetchEtatBoite).mockReset();
    vi.mocked(fetchColonneMails).mockReset().mockResolvedValue(colonneMails());
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('propose un seul bouton, puis montre l’avancement', async () => {
    montrer({ etat: 'possible' }, { classement: gmail });
    expect(await screen.findByText('Votre messagerie est maintenant chez Infomaniak')).toBeTruthy();
    expect(texte()).toContain('Vos mails, libellés et liens restent ici.');
    expect(screen.getAllByRole('button')).toHaveLength(1);
    vi.mocked(basculerBoite).mockResolvedValue(
      boiteCopiee({ copies: 12000, bascule: { etat: 'en_cours', vus: 3000 } }),
    );
    fireEvent.click(passer());
    expect(basculerBoite).toHaveBeenCalledWith('demo', false);
    expect(await screen.findByText('L’OS retrouve vos mails chez Infomaniak')).toBeTruthy();
    expect(texte()).toContain('Vous pouvez continuer à lire.');
    const avancement = screen.getByRole<HTMLProgressElement>('progressbar');
    expect([avancement.value, avancement.max]).toEqual([3000, 12000]);
  });

  it.each([
    [{ sansOriginal: 0 }, null],
    [{ sansOriginal: null }, null],
    [{ sansOriginal: 1200 }, '1 200 mails ne sont pas encore gardés en entier.'],
    [{ sansOriginal: 1 }, '1 mail n’est pas encore gardé en entier.'],
    [
      { etat: 'copie', copies: 300, total: 1000, sansOriginal: 300 } as const,
      'La copie de Gmail n’est pas finie : 300 mails sur 1 000.',
    ],
  ])('avant de passer, dit ce qui n’est pas encore gardé (%o)', async (plus, attendu) => {
    montrer({ etat: 'possible' }, plus);
    await screen.findByText('Votre messagerie est maintenant chez Infomaniak');
    if (attendu) {
      expect(texte()).toContain(attendu);
      expect(texte()).toContain('rebranchez Gmail');
    } else expect(texte()).not.toContain('rebranchez Gmail');
    expect(passer()).toBeTruthy();
  });

  it('une autre adresse branchée : les deux sont nommées, rien à cliquer que les paramètres', async () => {
    montrer({ etat: 'autre_adresse', adresse: 'autre@exemple.example' });
    expect(await screen.findByText(/autre@exemple\.example/)).toBeTruthy();
    expect(texte()).toContain('moi@exemple.example');
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.getByRole('link', { name: 'Ouvrir les paramètres' })).toBeTruthy();
  });

  it('si les nouveaux mails arrivent encore ailleurs, prévient et laisse choisir', async () => {
    montrer({ etat: 'possible' });
    await screen.findByText('Votre messagerie est maintenant chez Infomaniak');
    vi.mocked(basculerBoite).mockRejectedValueOnce(
      new ApiError('Vos nouveaux mails n’arrivent pas encore chez Infomaniak.', 409, {
        code: 'reception',
      }),
    );
    fireEvent.click(passer());
    expect((await screen.findByRole('alert')).textContent).toContain(
      'Vos nouveaux mails n’arrivent pas encore chez Infomaniak',
    );
    vi.mocked(basculerBoite).mockResolvedValue(
      boiteCopiee({ bascule: { etat: 'en_cours', vus: 0 } }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Passer quand même' }));
    expect(basculerBoite).toHaveBeenLastCalledWith('demo', true);
    expect(await screen.findByText('L’OS retrouve vos mails chez Infomaniak')).toBeTruthy();
  });

  it('un refus se lit, et le bouton reste', async () => {
    montrer({ etat: 'possible' });
    await screen.findByText('Votre messagerie est maintenant chez Infomaniak');
    vi.mocked(basculerBoite).mockRejectedValue(new Error('Le serveur ne répond pas.'));
    fireEvent.click(passer());
    expect((await screen.findByRole('alert')).textContent).toContain('Le serveur ne répond pas.');
    expect((passer() as HTMLButtonElement).disabled).toBe(false);
  });

  it('en panne, dit que la recherche reprendra d’elle-même', async () => {
    montrer({ etat: 'en_cours', vus: 40 }, { erreur: 'Infomaniak ne répond pas.' });
    expect(await screen.findByText('Infomaniak ne répond pas')).toBeTruthy();
    expect(texte()).toContain('chez Infomaniak : l’OS reprendra tout seul');
  });

  it('se relit toutes les cinq secondes tant qu’elle dure', async () => {
    vi.useFakeTimers();
    montrer({ etat: 'en_cours', vus: 40 });
    await act(() => vi.advanceTimersByTimeAsync(0));
    const avant = vi.mocked(fetchEtatBoite).mock.calls.length;
    await act(() => vi.advanceTimersByTimeAsync(5_000));
    expect(vi.mocked(fetchEtatBoite).mock.calls.length).toBe(avant + 1);
  });

  describe('après', () => {
    const finie = { etat: 'finie', ranges: 0, le: '2026-12-28T12:00:00.000Z' } as const;

    it('dit une fois ce qui a été retrouvé', async () => {
      const { unmount } = montrer({ ...finie, retrouves: 11980, gardes: 23 });
      expect(await screen.findByText('Votre messagerie est passée sur Infomaniak')).toBeTruthy();
      expect(texte()).toContain('11 980 mails retrouvés, 23 gardés seulement dans l’OS.');
      fireEvent.click(screen.getByRole('button', { name: 'Compris' }));
      expect(screen.queryByText('Votre messagerie est passée sur Infomaniak')).toBeNull();
      unmount();
      render(<Ecran />);
      await act(() => Promise.resolve());
      expect(screen.queryByText('Votre messagerie est passée sur Infomaniak')).toBeNull();
    });

    it('mène aux filtres, qui ne viennent pas de Gmail', async () => {
      montrer({ ...finie, retrouves: 12, gardes: 0 });
      fireEvent.click(await screen.findByRole('button', { name: 'Voir les filtres proposés' }));
      expect(filtres).toHaveBeenCalledTimes(1);
      expect(texte()).toContain('Les filtres de Gmail ne suivent pas');
    });

    it('quand rien ne manque, le dit', async () => {
      montrer({ ...finie, retrouves: 1, gardes: 0 });
      expect(await screen.findByText(/1 mail retrouvé\. Rien ne manque\./)).toBeTruthy();
    });
  });
});
