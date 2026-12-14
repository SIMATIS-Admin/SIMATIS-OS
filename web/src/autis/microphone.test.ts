// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { MicrophoneAutis } from './microphone.js';
class EnregistreurFictif {
  static instances: EnregistreurFictif[] = [];
  static isTypeSupported() {
    return true;
  }
  state = 'inactive';
  mimeType = 'audio/mp4';
  ondataavailable: ((e: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  onerror: (() => void) | null = null;
  readonly rang = EnregistreurFictif.instances.length;
  constructor() {
    EnregistreurFictif.instances.push(this);
  }
  start() {
    this.state = 'recording';
  }
  stop() {
    this.state = 'inactive';
    queueMicrotask(() => {
      this.ondataavailable?.({ data: new Blob([String(this.rang)]) });
      this.onstop?.();
    });
  }
}
const piste = {
  onended: null as (() => void) | null,
  onmute: null as (() => void) | null,
  stop: vi.fn(),
};
beforeEach(() => {
  vi.useFakeTimers();
  EnregistreurFictif.instances = [];
  piste.stop.mockClear();
  vi.stubGlobal('MediaRecorder', EnregistreurFictif);
  vi.stubGlobal('navigator', {
    mediaDevices: {
      getUserMedia: vi
        .fn()
        .mockResolvedValue({ getAudioTracks: () => [piste], getTracks: () => [piste] }),
    },
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
it('sauvegarde des fichiers complets successifs et attend le dernier avant de terminer', async () => {
  const sons: Blob[] = [];
  const erreur = vi.fn();
  const micro = new MicrophoneAutis();
  await micro.demarrer((son) => {
    sons.push(son);
    return Promise.resolve();
  }, erreur);
  await vi.advanceTimersByTimeAsync(30_000);
  expect(sons).toHaveLength(3);
  expect(piste.stop).not.toHaveBeenCalled();
  const fin = micro.arreter();
  await vi.runAllTimersAsync();
  await fin;
  expect(sons).toHaveLength(4);
  expect(piste.stop).toHaveBeenCalledOnce();
  expect(erreur).not.toHaveBeenCalled();
});
it('signale un arrêt du système et ne relance pas silencieusement le microphone', async () => {
  const erreur = vi.fn();
  const sauver = vi.fn().mockResolvedValue(undefined);
  const micro = new MicrophoneAutis();
  await micro.demarrer(sauver, erreur);
  EnregistreurFictif.instances[0]!.stop();
  await vi.runAllTimersAsync();
  await micro.arreter();
  expect(erreur).toHaveBeenCalledWith(expect.stringContaining('système a arrêté'));
  expect(EnregistreurFictif.instances).toHaveLength(1);
  expect(sauver).toHaveBeenCalledOnce();
});
it('interrompt la capture et prévient si la sauvegarde locale échoue', async () => {
  const erreur = vi.fn();
  const sauver = vi.fn().mockRejectedValue(new Error('Disque plein'));
  const micro = new MicrophoneAutis();
  await micro.demarrer(sauver, erreur);
  await vi.advanceTimersByTimeAsync(10_000);
  await vi.runAllTimersAsync();
  await micro.arreter();
  expect(erreur).toHaveBeenCalledWith(expect.stringContaining('ne peut plus sauvegarder'));
  expect(piste.stop).toHaveBeenCalled();
  expect(EnregistreurFictif.instances).toHaveLength(2);
});
it('signale la suspension réelle du micro sans prétendre continuer la capture', async () => {
  const erreur = vi.fn();
  const micro = new MicrophoneAutis();
  await micro.demarrer(vi.fn().mockResolvedValue(undefined), erreur);
  piste.onmute?.();
  await vi.runAllTimersAsync();
  await micro.arreter();
  expect(erreur).toHaveBeenCalledWith(expect.stringContaining('suspendu le microphone'));
  expect(piste.stop).toHaveBeenCalledOnce();
});
