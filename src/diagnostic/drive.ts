import { exporterDocx } from '../connecteurs/google/google.js';
import type { FetchLike } from '../connecteurs/google/oauth.js';
import type { Instance } from '../instances/schema.js';
import { loadInstanceSecrets } from '../secrets.js';

// Lecture seule des Google Docs d'avant : l'OS n'y envoie plus rien. Ne sert que le temps que
// `diagnostic:reprendre-rapports` ait repris leurs Word dans l'OS.
export type GoogleLectureDeps = { secretsDir: string; fetch?: FetchLike };

const IDENTIFIANT_DOC = /\/document\/d\/([\w-]+)/;
export const estGoogleDoc = (lien: string | null | undefined): lien is string =>
  !!lien && IDENTIFIANT_DOC.test(lien);

export async function exporterDocParLien(
  instance: Instance,
  lien: string,
  deps: GoogleLectureDeps,
): Promise<Buffer> {
  const docId = IDENTIFIANT_DOC.exec(lien)?.[1];
  if (!docId) throw new Error('Aucun Google Doc pour ce lien');
  const secrets = await loadInstanceSecrets(deps.secretsDir, instance.slug);
  return exporterDocx({ secrets, instance }, docId, deps.fetch ? { fetch: deps.fetch } : {});
}
