/* eslint-disable @typescript-eslint/require-await -- Doubles du transport réseau. */
import { afterEach, expect, it, vi } from 'vitest';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { creerRelecture, relectureDepuisEnv } from './relecture.js';
let dossier: string | undefined;
afterEach(async () => {
  if (dossier) await rm(dossier, { recursive: true, force: true });
  dossier = undefined;
});
const reponse = (texte: string, status = 'completed') =>
  Response.json({
    status,
    output: [{ content: [{ type: 'output_text', text: JSON.stringify({ texte }) }] }],
  });
it('utilise le vocabulaire privé explicite sans outils web et sans le transmettre à une autre instance', async () => {
  dossier = await mkdtemp(path.join(tmpdir(), 'relecture-'));
  await mkdir(path.join(dossier, 'brain/outils'), { recursive: true });
  await writeFile(
    path.join(dossier, 'brain/outils/glossaire-visio.txt'),
    '# Commentaire ignoré\nAtelier Nacre — confusion : nacker\n',
  );
  const fetcher = vi
    .fn<typeof fetch>()
    .mockImplementation(async () => reponse('Le plan de l’Atelier Nacre.'));
  const relire = creerRelecture(
    { cle: 'fictive', modele: 'modele-test', cerveau: dossier, instance: 'demo' },
    fetcher,
  );
  await relire('Le plan de latelier nacker.', { instance: 'demo', titre: 'Une idée' });
  const corps = JSON.parse(fetcher.mock.calls[0]![1]!.body as string) as Record<string, unknown>;
  expect(corps.store).toBe(false);
  expect(corps).not.toHaveProperty('tools');
  expect(JSON.parse(corps.input as string)).toMatchObject({
    vocabulaire: 'Atelier Nacre — confusion : nacker',
    titre: 'Une idée',
  });
  expect(corps.instructions).toMatch(/négations, nombres, dates/);
  await relire('Une idée.', { instance: 'autre' });
  const autre = JSON.parse(fetcher.mock.calls[1]![1]!.body as string) as { input: string };
  expect((JSON.parse(autre.input) as { vocabulaire: string }).vocabulaire).toBe('');
});
it('refuse une réponse incomplète, un résumé et une réattribution des interlocuteurs', async () => {
  for (const [brut, sortie, etat] of [
    ['Bonjour.', 'Bonjour.', 'incomplete'],
    ['Une idée importante. '.repeat(30), 'Résumé.', 'completed'],
    ['Moi : Bonjour.\nAutres : Bonsoir.', 'Autres : Bonjour.\nMoi : Bonsoir.', 'completed'],
  ] as const) {
    const relire = creerRelecture(
      { cle: 'fictive', modele: 'test' },
      vi.fn<typeof fetch>().mockResolvedValue(reponse(sortie, etat)),
    );
    await expect(relire(brut)).rejects.toBeDefined();
  }
});
it('ne divulgue pas la réponse du fournisseur dans les erreurs et exige une activation explicite', async () => {
  const relire = creerRelecture(
    { cle: 'fictive', modele: 'test' },
    vi.fn<typeof fetch>().mockResolvedValue(new Response('secret fournisseur', { status: 401 })),
  );
  await expect(relire('Bonjour.')).rejects.toThrow('momentanément indisponible');
  expect(relectureDepuisEnv({ OPENAI_API_KEY: 'fictive' })).toBeNull();
});
it('utilise le contrat Anthropic, conserve le contexte et refuse une réponse tronquée', async () => {
  const transport = vi.fn<typeof fetch>().mockImplementation(async () =>
    Response.json({
      stop_reason: 'end_turn',
      content: [{ type: 'text', text: JSON.stringify({ texte: 'Un plan d’étapes fictif.' }) }],
    }),
  );
  const relire = creerRelecture(
    { fournisseur: 'anthropic', cle: 'cle-fictive', modele: 'modele-test' },
    transport,
  );
  expect(await relire('Un plandétapes fictif.', { titre: 'Une idée' })).toBe(
    'Un plan d’étapes fictif.',
  );
  const appel = transport.mock.calls[0]!;
  expect(appel[0]).toBe('https://api.anthropic.com/v1/messages');
  expect(appel[1]?.headers).toMatchObject({
    'x-api-key': 'cle-fictive',
    'anthropic-version': '2023-06-01',
  });
  const body = JSON.parse(appel[1]!.body as string) as {
    messages: { content: string }[];
    output_config: unknown;
    tools?: unknown;
  };
  expect(JSON.parse(body.messages[0]!.content)).toMatchObject({ titre: 'Une idée' });
  expect(body.output_config).toBeDefined();
  expect(body.tools).toBeUndefined();
  transport.mockResolvedValue(
    Response.json({
      stop_reason: 'max_tokens',
      content: [{ type: 'text', text: '{"texte":"Tronqué"}' }],
    }),
  );
  await expect(relire('Un texte complet.')).rejects.toThrow('incomplète');
});

it('sépare la synthèse de la correction et demande de distinguer hypothèses et décisions', async () => {
  const transport = vi
    .fn<typeof fetch>()
    .mockImplementation(async () => reponse('### Décisions explicites\n\nAucune.'));
  const relire = creerRelecture({ cle: 'fictive', modele: 'test' }, transport);
  const texte = 'Une hypothèse fictive à explorer. '.repeat(30);
  await expect(relire(texte, { usage: 'synthese' })).resolves.toContain('Aucune.');
  const corps = JSON.parse(transport.mock.calls[0]![1]!.body as string) as { instructions: string };
  expect(corps.instructions).toContain("Une idée évoquée n'est pas une décision");
  expect(corps.instructions).toContain("N'invente aucun fait");
  await expect(relire(texte)).rejects.toThrow('réessayée');
});
