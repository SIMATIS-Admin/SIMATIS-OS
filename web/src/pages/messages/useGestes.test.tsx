// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../api.js';
import { annulerGeste, classerMails, fetchPageMails, type PageMails } from '../../messages.js';
import { ligneMail } from './essais.js';
import type { Boite } from './useBoite.js';
import { useGestes } from './useGestes.js';
import { usePages, type DemandeListe } from './usePages.js';

vi.mock('../../messages.js', async (vrai) => ({
  ...(await vrai<typeof import('../../messages.js')>()),
  annulerGeste: vi.fn(),
  classerMails: vi.fn(),
  fetchPageMails: vi.fn(),
}));

const page = (...ids: string[]): PageMails => ({
  revenues: [],
  aRepondre: [],
  lignes: ids.map((id) => ligneMail(id)),
  suite: null,
});
const BOITE: DemandeListe = { vue: 'boite', filtre: 'tous', q: '' };
const attendre = <T,>() => {
  let rendre!: (v: T) => void;
  let refuser!: (e: Error) => void;
  const promesse = new Promise<T>((oui, non) => {
    rendre = oui;
    refuser = non;
  });
  return { promesse, rendre, refuser };
};

describe('Classer d’un geste', () => {
  const actualiser = vi.fn(() => Promise.resolve());
  const monter = async (demande = BOITE) => {
    const rendu = renderHook(
      ({ tour }: { tour: number }) => {
        const pages = usePages('demo', demande, true, tour);
        return {
          pages,
          gestes: useGestes('demo', { actualiser } as unknown as Boite, pages.couvrir),
        };
      },
      { initialProps: { tour: 0 } },
    );
    await waitFor(() => expect(rendu.result.current.pages.page).not.toBeNull());
    const ids = () => rendu.result.current.pages.ordre.map((l) => l.id);
    const ligne = (id: string) => rendu.result.current.pages.ordre.find((l) => l.id === id)!;
    return { ...rendu, ids, ligne };
  };
  beforeEach(() => {
    vi.mocked(fetchPageMails).mockResolvedValue(page('a', 'b', 'c'));
    vi.mocked(classerMails).mockImplementation((_slug, ids) =>
      Promise.resolve({ lot: `lot-${ids.length}`, faits: ids.length }),
    );
    vi.mocked(annulerGeste).mockResolvedValue({});
  });
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('se voit tout de suite, et ne revient pas en arrière pendant que la liste se relit', async () => {
    const { result, rerender, ids, ligne } = await monter();
    const reponse = attendre<{ lot: string; faits: number }>();
    vi.mocked(classerMails).mockReturnValueOnce(reponse.promesse);
    let fini!: Promise<boolean>;
    act(() => {
      fini = result.current.gestes.faire([ligne('b')], { geste: 'archiver' });
    });
    expect(ids()).toEqual(['a', 'c']);
    expect(result.current.gestes.fait).toBeNull();
    // Une relecture partie avant la réponse montre encore l'ancien état.
    rerender({ tour: 1 });
    await waitFor(() => expect(fetchPageMails).toHaveBeenCalledTimes(2));
    await act(() => Promise.resolve());
    expect(ids()).toEqual(['a', 'c']);
    await act(async () => {
      reponse.rendre({ lot: 'l1', faits: 1 });
      expect(await fini).toBe(true);
    });
    expect(ids()).toEqual(['a', 'c']);
    expect(result.current.gestes.fait?.texte).toBe('Conversation archivée.');
    expect(actualiser).toHaveBeenCalled();
    // Une relecture partie après la réponse fait foi, même si elle contredit le geste.
    rerender({ tour: 2 });
    await waitFor(() => expect(ids()).toEqual(['a', 'b', 'c']));
  });

  it('revient en arrière et dit pourquoi si le serveur refuse', async () => {
    const { result, ids, ligne } = await monter();
    vi.mocked(classerMails).mockRejectedValueOnce(
      new ApiError('Une boîte Gmail se classe dans Gmail.', 409, {}),
    );
    await act(async () => {
      expect(await result.current.gestes.faire([ligne('b')], { geste: 'corbeille' })).toBe(false);
    });
    expect(ids()).toEqual(['a', 'b', 'c']);
    expect(result.current.gestes.fait).toMatchObject({
      texte: '',
      refus: 'Une boîte Gmail se classe dans Gmail.',
    });
    vi.mocked(classerMails).mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await act(async () => {
      await result.current.gestes.faire([ligne('b')], { geste: 'corbeille' });
    });
    expect(result.current.gestes.fait?.refus).toBe(
      'Votre geste n’a pas été enregistré. Réessayez dans un instant.',
    );
  });

  it('annule, puis relit', async () => {
    const { result, ligne } = await monter();
    await act(async () => {
      await result.current.gestes.faire([ligne('a'), ligne('b')], { geste: 'archiver' });
    });
    expect(result.current.gestes.fait?.texte).toBe('2 conversations archivées.');
    actualiser.mockClear();
    await act(async () => {
      await result.current.gestes.revenir();
    });
    expect(annulerGeste).toHaveBeenCalledWith('demo', 'lot-2');
    expect(result.current.gestes.fait).toEqual({ texte: 'C’est annulé.' });
    expect(actualiser).toHaveBeenCalled();
    // Rien à annuler deux fois.
    await act(async () => {
      await result.current.gestes.revenir();
    });
    expect(annulerGeste).toHaveBeenCalledTimes(1);
  });

  it('découpe un très grand choix, et l’annule en entier', async () => {
    const tous = Array.from({ length: 450 }, (_, i) => `x${i}`);
    vi.mocked(fetchPageMails).mockResolvedValue(page(...tous));
    const { result, ids } = await monter();
    await act(async () => {
      await result.current.gestes.faire(result.current.pages.ordre, { geste: 'archiver' });
    });
    expect(vi.mocked(classerMails).mock.calls.map(([, x]) => x.length)).toEqual([200, 200, 50]);
    expect(ids()).toEqual([]);
    expect(result.current.gestes.fait?.texte).toBe('450 conversations archivées.');
    await act(async () => {
      await result.current.gestes.revenir();
    });
    expect(vi.mocked(annulerGeste).mock.calls.map(([, lot]) => lot)).toEqual([
      'lot-50',
      'lot-200',
      'lot-200',
    ]);
  });

  it('garde ce qui est passé quand la suite d’un grand choix est refusée', async () => {
    const tous = Array.from({ length: 250 }, (_, i) => `x${i}`);
    vi.mocked(fetchPageMails).mockResolvedValue(page(...tous));
    const { result, ids } = await monter();
    vi.mocked(classerMails)
      .mockResolvedValueOnce({ lot: 'l1', faits: 200 })
      .mockRejectedValueOnce(new ApiError('L’OS a rencontré un problème.', 500, {}));
    await act(async () => {
      await result.current.gestes.faire(result.current.pages.ordre, { geste: 'archiver' });
    });
    expect(ids()).toHaveLength(50);
    expect(result.current.gestes.fait).toMatchObject({
      texte: '200 conversations archivées.',
      refus: 'L’OS a rencontré un problème.',
    });
    expect(result.current.gestes.fait?.annuler).toBeDefined();
  });

  it('se tait quand le geste n’est pas du pilote', async () => {
    const { result, ligne } = await monter();
    await act(async () => {
      await result.current.gestes.faire([ligne('a')], { geste: 'lu' }, true);
    });
    expect(result.current.gestes.fait).toBeNull();
    vi.mocked(classerMails).mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await act(async () => {
      await result.current.gestes.faire([ligne('a')], { geste: 'lu' }, true);
    });
    expect(result.current.gestes.fait).toBeNull();
  });

  it('garde ce qui est annoncé quand le geste suivant n’a rien à dire', async () => {
    const { result, ligne } = await monter();
    await act(() => result.current.gestes.faire([ligne('a')], { geste: 'archiver' }));
    await act(() => result.current.gestes.faire([ligne('b')], { geste: 'suivre' }));
    expect(result.current.gestes.fait?.texte).toContain('archivée');
    await act(() => result.current.gestes.revenir());
    expect(annulerGeste).toHaveBeenCalledTimes(1);
  });

  it('un refus reste affiché à côté de la réussite suivante, jusqu’à ce qu’on le ferme', async () => {
    const { result, ligne } = await monter();
    vi.mocked(classerMails).mockRejectedValueOnce(new ApiError('Refusé.', 500, {}));
    await act(() => result.current.gestes.faire([ligne('a')], { geste: 'archiver' }));
    await act(() => result.current.gestes.faire([ligne('b')], { geste: 'archiver' }));
    expect(result.current.gestes.fait).toMatchObject({ refus: 'Refusé.' });
    expect(result.current.gestes.fait?.texte).toContain('archivée');
    // Et l'inverse : un refus laisse annuler ce qui vient de réussir.
    vi.mocked(classerMails).mockRejectedValueOnce(new ApiError('Encore refusé.', 500, {}));
    await act(() => result.current.gestes.faire([ligne('c')], { geste: 'archiver' }));
    expect(result.current.gestes.fait).toMatchObject({ refus: 'Encore refusé.' });
    expect(result.current.gestes.fait?.annuler).toBeTruthy();
    act(() => result.current.gestes.fini());
    expect(result.current.gestes.fait).toBeNull();
  });

  it('range à part ce qui est revenu', async () => {
    vi.mocked(fetchPageMails).mockResolvedValue({
      revenues: [ligneMail('r', { attente: '2026-01-01T08:00:00.000Z', enBoite: false })],
      aRepondre: [ligneMail('q')],
      lignes: [ligneMail('a')],
      suite: null,
    });
    const { result, ids, ligne } = await monter();
    expect(ids()).toEqual(['r', 'q', 'a']);
    act(() => void result.current.gestes.faire([ligne('r')], { geste: 'archiver' }));
    expect(result.current.pages.page?.revenues).toEqual([]);
    await act(() => Promise.resolve());
  });
});
