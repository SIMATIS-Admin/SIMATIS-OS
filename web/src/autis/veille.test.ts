// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { VeilleAutis } from './veille.js';
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
function sentinelle() {
  const s = new EventTarget();
  return Object.assign(s, {
    released: false,
    type: 'screen' as const,
    onrelease: null,
    release: vi.fn().mockImplementation(() => {
      s.dispatchEvent(new Event('release'));
      return Promise.resolve();
    }),
  });
}
it('récupère le verrou au retour au premier plan et le libère à la fin', async () => {
  const premiere = sentinelle();
  const seconde = sentinelle();
  const request = vi.fn().mockResolvedValueOnce(premiere).mockResolvedValueOnce(seconde);
  vi.stubGlobal('navigator', { wakeLock: { request } });
  const visible = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
  const notifier = vi.fn();
  const veille = new VeilleAutis(notifier);
  await veille.activer();
  expect(notifier).toHaveBeenLastCalledWith('active');
  visible.mockReturnValue('hidden');
  premiere.dispatchEvent(new Event('release'));
  expect(notifier).toHaveBeenLastCalledWith('arriere-plan');
  visible.mockReturnValue('visible');
  document.dispatchEvent(new Event('visibilitychange'));
  await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(2));
  await veille.relacher();
  expect(vi.mocked(seconde).release).toHaveBeenCalledOnce();
  document.dispatchEvent(new Event('visibilitychange'));
  expect(request).toHaveBeenCalledTimes(2);
});
it('annonce un refus du système sans empêcher la capture', async () => {
  const request = vi.fn().mockRejectedValue(new Error('Batterie faible'));
  vi.stubGlobal('navigator', { wakeLock: { request } });
  const notifier = vi.fn();
  const veille = new VeilleAutis(notifier);
  await expect(veille.activer()).resolves.toBeUndefined();
  expect(notifier).toHaveBeenLastCalledWith('indisponible');
  await veille.relacher();
});
it('libère aussi un verrou obtenu après la fin de la session', async () => {
  let resoudre!: (s: WakeLockSentinel) => void;
  const request = vi.fn().mockReturnValue(
    new Promise<WakeLockSentinel>((r) => {
      resoudre = r;
    }),
  );
  vi.stubGlobal('navigator', { wakeLock: { request } });
  const notifier = vi.fn();
  const veille = new VeilleAutis(notifier);
  const debut = veille.activer();
  await veille.relacher();
  const s = sentinelle();
  resoudre(s);
  await debut;
  expect(vi.mocked(s).release).toHaveBeenCalledOnce();
  expect(notifier).not.toHaveBeenCalled();
});
