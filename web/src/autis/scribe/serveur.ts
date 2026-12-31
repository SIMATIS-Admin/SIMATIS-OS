import { api, demander, json } from '../types.js';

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

export const serveurScribe = {
  etat: () => api<EtatServeurScribe>('/scribe'),
  sauverCles: (revision: number, cles: { mistral?: string; anthropic?: string }) =>
    api<Pick<EtatServeurScribe, 'revision' | 'disponibles'>>('/scribe/cles', {
      ...json({ revision, ...cles }),
      method: 'PUT',
    }),
  transcrire: async (son: Blob, signal: AbortSignal) =>
    (
      await api<{ texte: string }>('/scribe/ecoute', {
        method: 'POST',
        headers: { 'Content-Type': son.type },
        body: son,
        signal,
      })
    ).texte,
  dire: async (voix: string, texte: string, signal: AbortSignal) =>
    (await demander('/scribe/voix', { ...json({ voix, texte }), signal })).blob(),
  async *repondre(echanges: Echange[], signal: AbortSignal): AsyncGenerator<Ligne> {
    const r = await demander('/scribe/reponse', { ...json({ echanges }), signal });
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
  },
};
export type ServeurScribe = Pick<typeof serveurScribe, 'transcrire' | 'dire' | 'repondre'>;
