import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { serveurScribe, type Ligne } from './serveur.js';

const appel = vi.fn<typeof fetch>();
beforeEach(() => {
  appel.mockReset();
  vi.stubGlobal('fetch', appel);
});
afterEach(() => vi.unstubAllGlobals());
const jamais = () => new AbortController().signal;
const QUESTION = [{ role: 'vous' as const, texte: 'Le phare ?' }];
const lire = async (signal = jamais()) => {
  const lignes: Ligne[] = [];
  for await (const l of serveurScribe.repondre(QUESTION, signal)) lignes.push(l);
  return lignes;
};
/** Un flux qui rend ces morceaux, puis finit comme demandé. */
const flux = (morceaux: string[], fin: (c: ReadableStreamDefaultController) => void) => {
  let i = 0;
  return new Response(
    new ReadableStream({
      pull(c) {
        if (i < morceaux.length) c.enqueue(new TextEncoder().encode(morceaux[i++]));
        else fin(c);
      },
    }),
  );
};

it('lit les lignes même quand le réseau les coupe n’importe où', async () => {
  appel.mockResolvedValue(flux(['{"texte":"Le ph', 'are"}\n{"fin":', 'true}\n'], (c) => c.close()));
  expect(await lire()).toEqual([{ texte: 'Le phare' }, { fin: true }]);
});
it('explique en français une coupure du réseau, avant ou pendant la réponse', async () => {
  const COUPURE = 'La connexion au Mac mini est coupée. Réessayez dans un instant.';
  appel.mockRejectedValueOnce(new TypeError('Load failed'));
  await expect(lire()).rejects.toThrow(COUPURE);
  appel.mockResolvedValueOnce(
    flux(['{"texte":"Le phare"}\n'], (c) => c.error(new TypeError('Load failed'))),
  );
  await expect(lire()).rejects.toThrow(COUPURE);
  appel.mockRejectedValue(new TypeError('Load failed'));
  await expect(serveurScribe.transcrire(new Blob(['son']), jamais())).rejects.toThrow(COUPURE);
  await expect(serveurScribe.dire('voice_3161', 'Bonjour', jamais())).rejects.toThrow(COUPURE);
});
it('garde l’explication donnée par le serveur', async () => {
  appel.mockResolvedValue(Response.json({ error: 'La clé Mistral est refusée.' }, { status: 503 }));
  await expect(serveurScribe.dire('voice_3161', 'Bonjour', jamais())).rejects.toThrow(
    'La clé Mistral est refusée.',
  );
});
it('n’attend pas sans fin une connexion figée', async () => {
  vi.useFakeTimers();
  try {
    // Le délai réel d’AbortSignal échappe aux horloges simulées.
    vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
      const c = new AbortController();
      setTimeout(() => c.abort(new DOMException('trop long', 'TimeoutError')), ms);
      return c.signal;
    });
    appel.mockImplementation(
      (_u, o) =>
        new Promise((_r, refuser) =>
          o!.signal!.addEventListener('abort', () => refuser(o!.signal!.reason as Error)),
        ),
    );
    const attente = expect(serveurScribe.transcrire(new Blob(['son']), jamais())).rejects.toThrow(
      'Le Mac mini n’a pas répondu à temps. Réessayez.',
    );
    await vi.advanceTimersByTimeAsync(60_000);
    await attente;
  } finally {
    vi.useRealTimers();
    vi.restoreAllMocks();
  }
});
