import { expect, it, vi } from 'vitest';
import { direPhrase, transcrireQuestion, VOIX, VOIX_DEFAUT } from './mistral.js';

const transport = (reponse: () => Response | Promise<Response>) =>
  vi.fn<typeof fetch>().mockImplementation(() => Promise.resolve(reponse()));
const son = { mime: 'audio/mp4', audio: Buffer.from('son fictif') };

it('propose Baptiste par défaut', () => {
  expect(VOIX.find((v) => v.id === VOIX_DEFAUT)?.nom).toBe('Baptiste');
});
it('envoie la question à transcrire avec le vocabulaire, un terme par champ', async () => {
  const t = transport(() => Response.json({ text: '  Où en est Quorvalys ? ' }));
  expect(await transcrireQuestion('cle-fictive', son, ['Quorvalys', 'Jean Exemple'], t)).toBe(
    'Où en est Quorvalys ?',
  );
  const [url, init] = t.mock.calls[0]!;
  expect(url).toBe('https://api.mistral.ai/v1/audio/transcriptions');
  expect(init?.headers).toEqual({ Authorization: 'Bearer cle-fictive' });
  const corps = init?.body as FormData;
  expect(corps.get('model')).toBe('voxtral-mini-transcribe-3-1');
  expect(corps.get('language')).toBe('fr');
  expect(corps.getAll('context_bias')).toEqual(['Quorvalys', 'Jean Exemple']);
  const fichier = corps.get('file') as File;
  expect(fichier.name).toBe('question.mp4');
  expect(await fichier.text()).toBe('son fictif');
});
it('demande la voix sans préciser la langue, que ce modèle refuse', async () => {
  const t = transport(() =>
    Response.json({ audio_data: Buffer.from('mp3 fictif').toString('base64') }),
  );
  expect((await direPhrase('cle-fictive', 'voice_3161', 'Bonjour.', t)).toString()).toBe(
    'mp3 fictif',
  );
  const [url, init] = t.mock.calls[0]!;
  expect(url).toBe('https://api.mistral.ai/v1/audio/speech');
  expect(JSON.parse(init?.body as string)).toEqual({
    model: 'voxtral-mini-tts-3-1',
    voice_id: 'voice_3161',
    response_format: 'mp3',
    input: 'Bonjour.',
  });
});
it.each([
  [401, 'La clé Mistral est refusée'],
  [402, 'Le crédit Mistral est épuisé'],
  [429, 'Mistral reçoit trop de demandes'],
  [500, 'Mistral est momentanément indisponible'],
])('explique le refus %i sans recopier la réponse du fournisseur', async (statut, message) => {
  const t = transport(() => new Response('détail privé', { status: statut }));
  const erreur = await direPhrase('cle-fictive', VOIX_DEFAUT, 'Bonjour.', t).catch(
    (e: unknown) => e,
  );
  expect(erreur).toMatchObject({ statut: 503 });
  expect((erreur as Error).message).toContain(message);
  expect((erreur as Error).message).not.toContain('détail privé');
});
it('distingue un service injoignable, un délai dépassé et une réponse illisible', async () => {
  const refus = (e: Error) => vi.fn<typeof fetch>().mockRejectedValue(e);
  await expect(transcrireQuestion('c', son, [], refus(new TypeError('réseau')))).rejects.toThrow(
    'Mistral est injoignable',
  );
  await expect(
    transcrireQuestion('c', son, [], refus(new DOMException('lent', 'TimeoutError'))),
  ).rejects.toThrow('Mistral n’a pas répondu à temps');
  await expect(
    direPhrase(
      'c',
      VOIX_DEFAUT,
      'Bonjour.',
      transport(() => Response.json({})),
    ),
  ).rejects.toThrow('Mistral est momentanément indisponible');
});
