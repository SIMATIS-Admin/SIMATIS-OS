// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { EcouteScribe } from './ecoute.js';

let niveau: number | null;
vi.mock('../mesure.js', () => ({
  MesureSonore: class {
    niveau = () => niveau;
    fermer = vi.fn();
  },
}));
class EnregistreurFictif {
  static isTypeSupported = (t: string) => t === 'audio/mp4';
  state = 'inactive';
  mimeType = 'audio/mp4';
  ondataavailable: ((e: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  onerror: (() => void) | null = null;
  start() {
    this.state = 'recording';
  }
  stop() {
    this.state = 'inactive';
    queueMicrotask(() => {
      this.ondataavailable?.({ data: new Blob(['question fictive']) });
      this.onstop?.();
    });
  }
}
const piste = {
  onended: null as (() => void) | null,
  onmute: null as (() => void) | null,
  stop: vi.fn(),
};
const ouvrir = vi.fn();
beforeEach(() => {
  vi.useFakeTimers();
  niveau = 0.1;
  piste.stop.mockClear();
  ouvrir.mockReset().mockResolvedValue({ getAudioTracks: () => [piste], getTracks: () => [piste] });
  vi.stubGlobal('MediaRecorder', EnregistreurFictif);
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: ouvrir } });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('rend la question au silence et referme le micro', async () => {
  const e = new EcouteScribe();
  await e.demarrer();
  expect(e.niveau()).toBe(0.1);
  niveau = 0.6;
  await vi.advanceTimersByTimeAsync(1000);
  niveau = 0.1;
  await vi.advanceTimersByTimeAsync(1500);
  const son = await e.resultat;
  expect(son!.type).toBe('audio/mp4');
  expect(son!.size).toBeGreaterThan(0);
  expect(piste.stop).toHaveBeenCalled();
});
it('rend null quand personne n’a parlé', async () => {
  const e = new EcouteScribe();
  await e.demarrer();
  await vi.advanceTimersByTimeAsync(8100);
  expect(await e.resultat).toBeNull();
  expect(piste.stop).toHaveBeenCalled();
});
it('envoie sur demande, sans attendre le silence', async () => {
  const e = new EcouteScribe();
  await e.demarrer();
  niveau = 0.6;
  await vi.advanceTimersByTimeAsync(400);
  e.terminer();
  await vi.advanceTimersByTimeAsync(0);
  expect(await e.resultat).not.toBeNull();
});
it('n’envoie rien quand le système reprend le micro, et l’explique', async () => {
  const e = new EcouteScribe();
  await e.demarrer();
  niveau = 0.6;
  await vi.advanceTimersByTimeAsync(400);
  const echec = expect(e.resultat).rejects.toThrow('Le microphone a été repris');
  piste.onmute!();
  await echec;
  expect(piste.stop).toHaveBeenCalled();
});
it('referme le micro si l’écoute est annulée pendant son ouverture', async () => {
  let accorder!: (s: unknown) => void;
  ouvrir.mockReturnValue(new Promise((r) => (accorder = r)));
  const e = new EcouteScribe();
  const ouverture = e.demarrer();
  e.annuler();
  accorder({ getAudioTracks: () => [piste], getTracks: () => [piste] });
  await ouverture;
  expect(await e.resultat).toBeNull();
  expect(piste.stop).toHaveBeenCalled();
});
it('explique un micro refusé ou absent', async () => {
  ouvrir.mockRejectedValue(new DOMException('non', 'NotAllowedError'));
  await expect(new EcouteScribe().demarrer()).rejects.toThrow('Autorisez Autis à utiliser');
  vi.stubGlobal('navigator', {});
  await expect(new EcouteScribe().demarrer()).rejects.toThrow('adresse HTTPS');
});
it('referme le micro si l’enregistrement ne peut pas démarrer', async () => {
  vi.stubGlobal(
    'MediaRecorder',
    class extends EnregistreurFictif {
      override start() {
        throw new DOMException('not supported', 'NotSupportedError');
      }
    },
  );
  await expect(new EcouteScribe().demarrer()).rejects.toThrow('Le microphone est indisponible');
  expect(piste.stop).toHaveBeenCalled();
});
