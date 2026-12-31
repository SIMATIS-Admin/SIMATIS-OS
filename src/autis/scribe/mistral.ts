import { appeler, indisponible } from './appel.js';

const API = 'https://api.mistral.ai/v1/audio';
const DELAI_MS = 30_000;

export const VOIX = [
  { id: 'voice_3161', nom: 'Baptiste' },
  { id: 'voice_3159', nom: 'Julien' },
  { id: 'voice_589', nom: 'Lea' },
  { id: 'voice_592', nom: 'Marie' },
  { id: 'voice_3137', nom: 'Manon' },
  { id: 'voice_3141', nom: 'Camille' },
] as const;
export const VOIX_DEFAUT = 'voice_3161';

/** Texte de la question. Le vocabulaire donne la graphie des noms propres, un terme par champ. */
export async function transcrireQuestion(
  cle: string,
  son: { mime: string; audio: Buffer },
  vocabulaire: string[],
  fetchFn: typeof fetch = fetch,
): Promise<string> {
  const type = son.mime.split(';')[0]!.trim();
  const corps = new FormData();
  corps.set('model', 'voxtral-mini-transcribe-3-1');
  corps.set('language', 'fr');
  for (const terme of vocabulaire) corps.append('context_bias', terme);
  corps.set(
    'file',
    new Blob([new Uint8Array(son.audio)], { type }),
    `question.${type.split('/')[1]!.replace('x-', '')}`,
  );
  const r = await appeler(
    'Mistral',
    `${API}/transcriptions`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${cle}` },
      body: corps,
      signal: AbortSignal.timeout(DELAI_MS),
    },
    fetchFn,
  );
  const { text } = (await r.json().catch(() => ({}))) as { text?: unknown };
  if (typeof text !== 'string') throw indisponible('Mistral');
  return text.trim();
}

/** Une phrase dite, en MP3. Baptiste et Julien n’existent que dans la version 3.1. */
export async function direPhrase(
  cle: string,
  voix: string,
  texte: string,
  fetchFn: typeof fetch = fetch,
): Promise<Buffer> {
  const r = await appeler(
    'Mistral',
    `${API}/speech`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${cle}`, 'Content-Type': 'application/json' },
      // Pas de champ `language` : ce modèle le refuse.
      body: JSON.stringify({
        model: 'voxtral-mini-tts-3-1',
        voice_id: voix,
        response_format: 'mp3',
        input: texte,
      }),
      signal: AbortSignal.timeout(DELAI_MS),
    },
    fetchFn,
  );
  const { audio_data } = (await r.json().catch(() => ({}))) as { audio_data?: unknown };
  if (typeof audio_data !== 'string' || !audio_data) throw indisponible('Mistral');
  return Buffer.from(audio_data, 'base64');
}
