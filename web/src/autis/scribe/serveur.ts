import { api, demander, ErreurAPI, json } from '../types.js';

export type Source = { chemin: string; titre: string };
export type Echange = { role: 'vous' | 'scribe'; texte: string };
export type Ligne = { sources?: Source[]; texte?: string; fin?: boolean; erreur?: string };
export type EtatServeurScribe = {
  revision: number;
  disponibles: { mistral: boolean; anthropic: boolean };
  voix: { id: string; nom: string }[];
  voixDefaut: string;
  cerveau: boolean;
};

// Un peu plus que les délais du serveur, qui explique mieux ses propres pannes.
const DELAI_SON_MS = 45_000;
const DELAI_REPONSE_MS = 90_000;
const borner = (signal: AbortSignal, delai: number) =>
  AbortSignal.any([signal, AbortSignal.timeout(delai)]);
/** Le navigateur décrit une coupure dans sa langue et ses mots : la dire dans les nôtres. */
const expliquer = (e: unknown) => {
  if (e instanceof ErreurAPI) return e;
  return new Error(
    e instanceof DOMException && e.name === 'TimeoutError'
      ? 'Le Mac mini n’a pas répondu à temps. Réessayez.'
      : 'La connexion au Mac mini est coupée. Réessayez dans un instant.',
    { cause: e },
  );
};

export const serveurScribe = {
  etat: () => api<EtatServeurScribe>('/scribe'),
  sauverCles: (revision: number, cles: { mistral?: string; anthropic?: string }) =>
    api<Pick<EtatServeurScribe, 'revision' | 'disponibles'>>('/scribe/cles', {
      ...json({ revision, ...cles }),
      method: 'PUT',
    }),
  transcrire: async (son: Blob, signal: AbortSignal) => {
    try {
      const { texte } = await api<{ texte: string }>('/scribe/ecoute', {
        method: 'POST',
        headers: { 'Content-Type': son.type },
        body: son,
        signal: borner(signal, DELAI_SON_MS),
      });
      return texte;
    } catch (e) {
      throw expliquer(e);
    }
  },
  dire: async (voix: string, texte: string, signal: AbortSignal) => {
    try {
      const r = await demander('/scribe/voix', {
        ...json({ voix, texte }),
        signal: borner(signal, DELAI_SON_MS),
      });
      return await r.blob();
    } catch (e) {
      throw expliquer(e);
    }
  },
  async *repondre(echanges: Echange[], signal: AbortSignal): AsyncGenerator<Ligne> {
    try {
      const r = await demander('/scribe/reponse', {
        ...json({ echanges }),
        signal: borner(signal, DELAI_REPONSE_MS),
      });
      // Safari ne sait pas parcourir un flux avec « for await ».
      const lecteur = r.body!.getReader();
      const texte = new TextDecoder();
      let reste = '';
      for (;;) {
        const { done, value } = await lecteur.read();
        if (done) return;
        reste += texte.decode(value, { stream: true });
        const lignes = reste.split('\n');
        reste = lignes.pop()!;
        for (const l of lignes) if (l) yield JSON.parse(l) as Ligne;
      }
    } catch (e) {
      throw expliquer(e);
    }
  },
};
export type ServeurScribe = Pick<typeof serveurScribe, 'transcrire' | 'dire' | 'repondre'>;
