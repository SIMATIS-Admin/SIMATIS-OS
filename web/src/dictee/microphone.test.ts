// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { capturerMicro } from './microphone.js';
afterEach(() => vi.unstubAllGlobals());
describe('Capture du microphone', () => {
  it('inclut le dernier morceau et libère la piste à l’arrêt', async () => {
    const stop = vi.fn();
    vi.stubGlobal('navigator', {
      mediaDevices: { getUserMedia: () => Promise.resolve({ getTracks: () => [{ stop }] }) },
    });
    class EnregistreurFictif {
      static isTypeSupported = (mime: string) => mime === 'audio/mp4';
      state = 'inactive';
      mimeType = 'audio/mp4';
      ondataavailable?: (e: { data: Blob }) => void;
      onstop?: () => void;
      start() {
        this.state = 'recording';
      }
      stop() {
        this.state = 'inactive';
        this.ondataavailable?.({ data: new Blob(['dernier-morceau']) });
        this.onstop?.();
      }
    }
    vi.stubGlobal('MediaRecorder', EnregistreurFictif);
    const capture = await capturerMicro(new AbortController().signal);
    capture.arreter();
    const son = await capture.fin;
    expect(son.size).toBe(15);
    expect(son.type).toBe('audio/mp4');
    expect(stop).toHaveBeenCalledOnce();
  });
  it('ferme un micro autorisé après l’annulation de la demande', async () => {
    const stop = vi.fn();
    let accorder!: (flux: unknown) => void;
    vi.stubGlobal('navigator', {
      mediaDevices: {
        getUserMedia: () =>
          new Promise((resolve) => {
            accorder = resolve;
          }),
      },
    });
    vi.stubGlobal('MediaRecorder', class {});
    const controle = new AbortController();
    const capture = capturerMicro(controle.signal);
    controle.abort();
    accorder({ getTracks: () => [{ stop }] });
    await expect(capture).rejects.toMatchObject({ name: 'AbortError' });
    expect(stop).toHaveBeenCalledOnce();
  });
});
