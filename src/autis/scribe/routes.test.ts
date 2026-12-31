import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import Fastify, { type FastifyInstance } from 'fastify';
import { registerOriginGuard } from '../../origin-guard.js';
import { RechercheScribe } from './recherche.js';
import { ReglagesScribe } from './reglages.js';
import { registerScribeRoutes } from './routes.js';

const API = '/api/autis/scribe';
const CLES = { MISTRAL_API_KEY: 'cle-fictive-mistral', ANTHROPIC_API_KEY: 'cle-fictive-claude' };
const evenement = (corps: object) => `data: ${JSON.stringify(corps)}\n\n`;
const delta = (text: string) =>
  evenement({ type: 'content_block_delta', delta: { type: 'text_delta', text } });

let dossier: string;
let app: FastifyInstance;
let journal: string;
const transport = vi.fn<typeof fetch>();
beforeEach(async () => {
  dossier = await mkdtemp(path.join(tmpdir(), 'autis-scribe-'));
  await mkdir(path.join(dossier, 'brain'));
  await writeFile(
    path.join(dossier, 'brain/phare.md'),
    '# Le phare\n\nHoraires fictifs : le matin.',
  );
  transport.mockReset();
  journal = '';
});
afterEach(async () => {
  await app.close();
  await rm(dossier, { recursive: true, force: true });
});
const demarrer = (env: NodeJS.ProcessEnv = CLES) => {
  app = Fastify({ logger: { stream: { write: (l: string) => void (journal += l) } } });
  registerOriginGuard(app);
  registerScribeRoutes(app, {
    reglages: new ReglagesScribe({ AUTIS_DATA_DIR: dossier, ...env }, null),
    recherche: new RechercheScribe(dossier),
    vocabulaire: () => Promise.resolve(['Quorvalys']),
    modele: 'claude-sonnet-5-6',
    cerveau: true,
    fetchFn: transport,
  });
};
const question = (texte = 'Quels sont les horaires du phare ?') =>
  app.inject({
    method: 'POST',
    url: `${API}/reponse`,
    payload: { echanges: [{ role: 'vous', texte }] },
  });
const lignes = (corps: string) =>
  corps
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l) as Record<string, unknown>);

it('annonce les voix et ce qui est prêt, sans montrer les clés', async () => {
  demarrer({ MISTRAL_API_KEY: 'cle-fictive-mistral' });
  const r = await app.inject({ url: API });
  expect(r.headers['cache-control']).toBe('no-store');
  expect(r.json()).toMatchObject({
    revision: 0,
    disponibles: { mistral: true, anthropic: false },
    voixDefaut: 'voice_3161',
    cerveau: true,
  });
  expect(r.json<{ voix: { nom: string }[] }>().voix[0]!.nom).toBe('Baptiste');
  expect(r.body).not.toContain('cle-fictive');
});
it('enregistre une clé et refuse une saisie vide, trop courte ou venue d’un autre site', async () => {
  demarrer({});
  const sauver = (payload: object, headers = {}) =>
    app.inject({ method: 'PUT', url: `${API}/cles`, payload, headers });
  const r = await sauver({ revision: 0, mistral: 'cle-fictive-mistral-saisie' });
  expect(r.json()).toEqual({ revision: 1, disponibles: { mistral: true, anthropic: false } });
  expect((await sauver({ revision: 1 })).statusCode).toBe(400);
  expect((await sauver({ revision: 1, mistral: 'courte' })).statusCode).toBe(400);
  const ailleurs = { origin: 'https://exemple.test' };
  expect(
    (await sauver({ revision: 1, mistral: 'cle-fictive-mistral-pirate' }, ailleurs)).statusCode,
  ).toBe(403);
});
it('transcrit la question avec le vocabulaire du second cerveau', async () => {
  demarrer();
  transport.mockResolvedValue(Response.json({ text: 'Où en est Quorvalys ?' }));
  const r = await app.inject({
    method: 'POST',
    url: `${API}/ecoute`,
    headers: { 'content-type': 'audio/webm;codecs=opus' },
    payload: Buffer.from('son fictif'),
  });
  expect(r.json()).toEqual({ texte: 'Où en est Quorvalys ?' });
  expect((transport.mock.calls[0]![1]!.body as FormData).getAll('context_bias')).toEqual([
    'Quorvalys',
  ]);
});
it('répond au fil de l’eau : les fiches consultées, le texte, puis la fin', async () => {
  demarrer();
  transport.mockResolvedValue(
    new Response(
      delta('Le matin') + delta(', dit la fiche.') + evenement({ type: 'message_stop' }),
    ),
  );
  const r = await question();
  expect(r.headers['content-type']).toContain('application/x-ndjson');
  expect(lignes(r.body)).toEqual([
    { sources: [{ chemin: 'brain/phare.md', titre: 'Le phare' }] },
    { texte: 'Le matin' },
    { texte: ', dit la fiche.' },
    { fin: true },
  ]);
  expect(transport.mock.calls[0]![1]!.body).toContain('Horaires fictifs');
});
it('lit les index sans les présenter comme des fiches', async () => {
  await writeFile(path.join(dossier, 'brain/index.md'), '# Index\n\n- Le phare, sommaire fictif');
  demarrer();
  transport.mockResolvedValue(
    new Response(delta('Le matin') + evenement({ type: 'message_stop' })),
  );
  expect(lignes((await question()).body)[0]).toEqual({
    sources: [{ chemin: 'brain/phare.md', titre: 'Le phare' }],
  });
  expect(transport.mock.calls[0]![1]!.body).toContain('sommaire fictif');
});
it('garde le texte déjà reçu quand Claude s’interrompt, et le dit', async () => {
  demarrer();
  transport.mockResolvedValue(new Response(delta('Le matin') + evenement({ type: 'error' })));
  expect(lignes((await question()).body).slice(1)).toEqual([
    { texte: 'Le matin' },
    { erreur: 'Claude est momentanément indisponible. Réessayez dans un instant.' },
  ]);
});
it('dit une phrase avec la voix choisie et refuse une voix inconnue', async () => {
  demarrer();
  transport.mockResolvedValue(
    Response.json({ audio_data: Buffer.from('mp3 fictif').toString('base64') }),
  );
  const dire = (voix: string, texte = 'Bonjour.') =>
    app.inject({ method: 'POST', url: `${API}/voix`, payload: { voix, texte } });
  const r = await dire('voice_589');
  expect(r.headers['content-type']).toBe('audio/mpeg');
  expect(r.body).toBe('mp3 fictif');
  expect((await dire('voice_inconnue')).statusCode).toBe(400);
  expect((await dire('voice_589', ' ')).statusCode).toBe(400);
  expect((await dire('voice_589', 'a'.repeat(1001))).statusCode).toBe(400);
  expect(transport).toHaveBeenCalledTimes(1);
});
it('explique une clé manquante sans appeler personne', async () => {
  demarrer({});
  const r = await question();
  expect(r.statusCode).toBe(503);
  expect(r.json()).toEqual({
    error: 'Il manque la clé Claude. Ajoutez-la dans les réglages, à la rubrique « Le scribe ».',
  });
  const voix = await app.inject({
    method: 'POST',
    url: `${API}/voix`,
    payload: { voix: 'voice_3161', texte: 'Bonjour.' },
  });
  expect(voix.json<{ error: string }>().error).toContain('Il manque la clé Mistral');
  expect(transport).not.toHaveBeenCalled();
});
it('refuse une conversation vide ou qui ne finit pas par une question', async () => {
  demarrer();
  for (const echanges of [[], [{ role: 'scribe', texte: 'Imotep à toi' }]])
    expect(
      (await app.inject({ method: 'POST', url: `${API}/reponse`, payload: { echanges } }))
        .statusCode,
    ).toBe(400);
});
it('ne journalise ni question, ni réponse, ni extrait', async () => {
  demarrer();
  transport.mockResolvedValue(new Response(delta('Réponse privée') + evenement({ type: 'error' })));
  await question('Question privée sur le phare');
  expect(journal).toContain('Claude est momentanément indisponible');
  expect(journal).not.toMatch(/privée|Horaires|phare/);
});
it('coupe l’appel à Claude quand l’appareil s’en va', async () => {
  demarrer();
  let signal: AbortSignal | undefined;
  transport.mockImplementation((_url, init) => {
    signal = init!.signal!;
    return Promise.resolve(
      new Response(
        new ReadableStream({
          start(c) {
            c.enqueue(new TextEncoder().encode(delta('Début')));
            signal!.addEventListener('abort', () => c.error(signal!.reason));
          },
        }),
      ),
    );
  });
  const adresse = await app.listen({ port: 0, host: '127.0.0.1' });
  const abandon = new AbortController();
  const r = await fetch(`${adresse}${API}/reponse`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ echanges: [{ role: 'vous', texte: 'Le phare ?' }] }),
    signal: abandon.signal,
  });
  await r.body!.getReader().read();
  expect(signal!.aborted).toBe(false);
  abandon.abort();
  await vi.waitFor(() => expect(signal!.aborted).toBe(true));
});
