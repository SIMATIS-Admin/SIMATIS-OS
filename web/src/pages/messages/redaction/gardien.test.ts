import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../messages.js', () => ({
  modifierRedaction: vi.fn(),
  retirerSiVide: vi.fn(),
}));

import { ApiError } from '../../../api.js';
import { modifierRedaction, retirerSiVide } from '../../../messages.js';
import { redactionMail } from '../essais.js';
import { gardienDe, type EtatGarde } from './gardien.js';

const modifier = vi.mocked(modifierRedaction);
const passer = (ms: number) => vi.advanceTimersByTimeAsync(ms);
let n = 0;
const nouveau = () => {
  const id = `g${++n}`;
  const etats: EtatGarde[] = [];
  const g = gardienDe('demo', id);
  g.suivre((e) => etats.push(e));
  return { g, id, etats };
};

describe('Le brouillon se garde tout seul', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    modifier.mockReset().mockResolvedValue(redactionMail());
    vi.mocked(retirerSiVide).mockReset().mockResolvedValue({});
  });
  afterEach(() => vi.useRealTimers());

  it('attend la fin de la frappe et n’envoie que la dernière version', async () => {
    const { g, id, etats } = nouveau();
    g.noter({ corps: 'Bon' });
    await passer(500);
    g.noter({ corps: 'Bonjour' });
    g.noter({ objet: 'Point' });
    await passer(700);
    expect(modifier).not.toHaveBeenCalled();
    await passer(200);
    expect(modifier.mock.calls).toEqual([['demo', id, { corps: 'Bonjour', objet: 'Point' }, '']]);
    expect(etats.at(-1)).toBe('garde');
  });

  it('garde un seul enregistrement à la fois, dans l’ordre', async () => {
    const { g } = nouveau();
    let finir = () => undefined as void;
    modifier.mockImplementationOnce(() => new Promise((ok) => (finir = () => ok(redactionMail()))));
    g.noter({ corps: '1' });
    const premier = g.garder();
    await passer(0);
    g.noter({ corps: '2' });
    const second = g.garder();
    await passer(0);
    expect(modifier).toHaveBeenCalledTimes(1);
    finir();
    expect(await premier).toBe(true);
    expect(await second).toBe(true);
    expect(modifier.mock.calls.map((c) => c[2])).toEqual([{ corps: '1' }, { corps: '2' }]);
  });

  it('ne perd rien quand le serveur ne répond pas, et réessaie seul', async () => {
    const { g, etats } = nouveau();
    modifier.mockRejectedValueOnce(new Error('coupé'));
    g.noter({ corps: 'Bonjour', objet: 'Point' });
    expect(await g.garder()).toBe(false);
    expect(etats.at(-1)).toBe('echec');
    g.noter({ corps: 'Bonjour Paul' });
    await passer(5_000);
    expect(modifier.mock.calls.at(-1)?.[2]).toEqual({ corps: 'Bonjour Paul', objet: 'Point' });
    expect(etats.at(-1)).toBe('garde');
  });

  it('continue après la fermeture, et rend le texte à la réouverture', async () => {
    const { g, id } = nouveau();
    modifier.mockRejectedValue(new Error('coupé'));
    g.noter({ corps: 'Bonjour' });
    g.quitter(false);
    await passer(100);
    expect(gardienDe('demo', id).attend).toEqual({ corps: 'Bonjour' });
    modifier.mockResolvedValue(redactionMail());
    await passer(5_000);
    expect(modifier.mock.calls.at(-1)?.[2]).toEqual({ corps: 'Bonjour' });
    expect(gardienDe('demo', id).attend).toEqual({});
  });

  it('s’arrête quand le mail est déjà parti', async () => {
    const { g, etats } = nouveau();
    modifier.mockRejectedValue(new ApiError('Déjà parti.', 409, {}));
    g.noter({ corps: 'Bonjour' });
    expect(await g.garder()).toBe(false);
    await passer(20_000);
    expect(modifier).toHaveBeenCalledTimes(1);
    expect(etats.at(-1)).toBe('ferme');
  });

  it('jette un brouillon quitté sans rien écrire, sauf s’il est rouvert aussitôt', async () => {
    const { g, id } = nouveau();
    const fin = g.suivre(() => undefined);
    fin();
    g.quitter(true);
    gardienDe('demo', id).suivre(() => undefined);
    await passer(1_000);
    expect(retirerSiVide).not.toHaveBeenCalled();
    g.quitter(true);
    await passer(1_000);
    expect(vi.mocked(retirerSiVide).mock.calls).toEqual([['demo', id]]);
  });

  it('dit au serveur quelle version il a sous les yeux', async () => {
    const { g, id } = nouveau();
    g.voir('2026-12-01T10:00:00.000Z');
    modifier.mockResolvedValue(redactionMail({ modifieLe: '2026-12-01T10:05:00.000Z' }));
    g.noter({ corps: '1' });
    await g.garder();
    g.noter({ corps: '2' });
    await g.garder();
    expect(modifier.mock.calls.map((c) => c[3])).toEqual([
      '2026-12-01T10:00:00.000Z',
      '2026-12-01T10:05:00.000Z',
    ]);
    // Une liste plus ancienne ne le fait pas reculer.
    g.voir('2026-12-01T10:01:00.000Z');
    expect(g.vu).toBe('2026-12-01T10:05:00.000Z');
    // Un texte pas encore gardé repose sur la version d'avant : rouvrir n'y change rien.
    modifier.mockRejectedValue(new Error('coupé'));
    g.noter({ corps: '3' });
    await g.garder();
    gardienDe('demo', id).voir('2026-12-01T11:00:00.000Z');
    expect(g.vu).toBe('2026-12-01T10:05:00.000Z');
    g.oublier();
  });

  it('s’arrête quand un autre écran a écrit, sans perdre le texte', async () => {
    const { g, id, etats } = nouveau();
    modifier.mockRejectedValue(new ApiError('Modifié ailleurs.', 409, { ailleurs: true }));
    g.noter({ corps: 'Bonjour' });
    expect(await g.garder()).toBe(false);
    g.noter({ corps: 'Bonjour Paul' });
    await passer(20_000);
    expect(modifier).toHaveBeenCalledTimes(1);
    expect(etats.at(-1)).toBe('ailleurs');
    // Rouvert, il repart de la dernière version.
    g.oublier();
    const neuf = gardienDe('demo', id);
    expect(neuf).not.toBe(g);
    // L'écran quitté finit de se fermer après l'ouverture du suivant.
    g.oublier();
    expect(gardienDe('demo', id)).toBe(neuf);
  });
});
