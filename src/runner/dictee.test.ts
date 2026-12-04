import { writeFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { passerDictees } from './dictee.js';
import type { OutilsTranscription } from './transcription.js';

const outils: OutilsTranscription = {
  ffmpeg: 'conversion-fictive',
  whisper: 'transcription-fictive',
  modele: '/modele-fictif.bin',
};
describe('Transcription des dictées', () => {
  it('annonce une indisponibilité sans modèle, sans réserver de son', async () => {
    const appels: string[] = [];
    await passerDictees(
      <T>(url: string) => {
        appels.push(url);
        return Promise.resolve([] as T);
      },
      null,
      () => Promise.reject(new Error('inattendu')),
    );
    expect(appels).toEqual(['/api/runner/dictees?disponible=0']);
  });
  it('borne la durée et rend le texte au seul travail réservé', async () => {
    const appels: { url: string; body: unknown }[] = [];
    const commandes: string[][] = [];
    const api = <T>(url: string, body?: unknown): Promise<T> => {
      appels.push({ url, body });
      return Promise.resolve(
        (body
          ? undefined
          : [
              {
                id: 'dictee-fictive',
                jeton: 'reservation-fictive',
                mime: 'audio/webm',
                audio: Buffer.from('son-fictif').toString('base64'),
              },
            ]) as T,
      );
    };
    const n = await passerDictees(api, outils, async (commande, args) => {
      commandes.push(args);
      if (commande === outils.whisper)
        await writeFile(`${args[args.indexOf('-of') + 1]}.txt`, ' Commentaire dicté. ');
      return 0;
    });
    expect(n).toBe(1);
    expect(commandes[0]).toEqual(expect.arrayContaining(['-t', '120']));
    expect(appels.at(-1)).toEqual({
      url: '/api/runner/dictees/dictee-fictive',
      body: { jeton: 'reservation-fictive', texte: 'Commentaire dicté.' },
    });
  });
  it('rend une erreur explicite sur un échec audio', async () => {
    let rendu: unknown;
    const api = <T>(_url: string, body?: unknown): Promise<T> => {
      if (body) rendu = body;
      return Promise.resolve(
        (body
          ? undefined
          : [{ id: 'fictif', jeton: 'fictif', audio: 'c29u', mime: 'audio/mp4' }]) as T,
      );
    };
    await passerDictees(api, outils, () => Promise.resolve(1));
    expect(rendu).toMatchObject({ texte: '' });
    expect((rendu as { erreur: string }).erreur).toContain('échoué');
  });
});
