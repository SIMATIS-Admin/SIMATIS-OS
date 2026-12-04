import { spawn } from 'node:child_process';
import { transcrireMorceau, type Lanceur, type OutilsTranscription } from './transcription.js';

type Api = <T>(chemin: string, corps?: unknown) => Promise<T>;
type Travail = { id: string; jeton: string; mime: string; audio: string };

// Aucun transcript dans les journaux du processus. Chaque commande a une durée bornée.
export const lancerDictee: Lanceur = (commande, args) =>
  new Promise((resolve) => {
    const enfant = spawn(commande, args, { stdio: 'ignore' });
    const timer = setTimeout(() => {
      enfant.kill('SIGKILL');
    }, 120_000);
    enfant.once('error', () => {
      clearTimeout(timer);
      resolve(127);
    });
    enfant.once('exit', (code) => {
      clearTimeout(timer);
      resolve(code ?? 124);
    });
  });

export async function passerDictees(
  api: Api,
  outils: OutilsTranscription | null,
  lancer: Lanceur,
): Promise<number> {
  const travaux = await api<Travail[]>(`/api/runner/dictees?disponible=${outils ? '1' : '0'}`);
  if (!outils) return 0;
  const presence = setInterval(() => {
    void api('/api/runner/dictees?disponible=1&prendre=0').catch(() => undefined);
  }, 5_000);
  presence.unref();
  try {
    for (const travail of travaux) {
      let texte = '';
      let erreur: string | undefined;
      try {
        texte = await transcrireMorceau(
          {
            mime: travail.mime,
            audio: Buffer.from(travail.audio, 'base64'),
            dureeMaxSecondes: 120,
          },
          outils,
          lancer,
        );
        if (!texte) erreur = 'Aucune parole reconnue. Réessayez en parlant près du micro.';
      } catch {
        erreur = 'La transcription a échoué. Vérifiez le transcripteur local puis réessayez.';
      }
      // Une dictée annulée reste annulée : l’API refuse les résultats tardifs.
      await api(`/api/runner/dictees/${travail.id}`, {
        jeton: travail.jeton,
        texte,
        ...(erreur ? { erreur } : {}),
      });
    }
    return travaux.length;
  } finally {
    clearInterval(presence);
  }
}
