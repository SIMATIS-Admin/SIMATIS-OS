import { createReadStream } from 'node:fs';
import { appendFile, mkdir, mkdtemp, readFile, rename, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import type { FastifyReply } from 'fastify';
import type { Lanceur } from '../runner/transcription.js';

/** Réunit les morceaux dans `sortie` et rend la durée totale, en secondes. */
export type Assembler = (entrees: string[], sortie: string) => Promise<number>;

// Une prise de trois heures compte plus de mille morceaux : les ouvrir tous à la fois dépasserait
// la limite de fichiers du système.
const ENTREES_PAR_LOT = 30;

export async function assemblerEcoute(
  entrees: string[],
  sortie: string,
  ffmpeg: string,
  lancer: Lanceur,
): Promise<number> {
  await mkdir(path.dirname(sortie), { recursive: true });
  // À côté de la sortie : un renommage n'est possible que sur le même volume.
  const travail = await mkdtemp(`${sortie}-`);
  try {
    const suite = path.join(travail, 'suite.aac');
    for (let i = 0; i < entrees.length; i += ENTREES_PAR_LOT) {
      const lot = entrees.slice(i, i + ENTREES_PAR_LOT);
      const partie = path.join(travail, 'partie.aac');
      const code = await lancer(ffmpeg, [
        '-y',
        ...lot.flatMap((entree) => ['-i', entree]),
        '-filter_complex',
        `${lot.map((_, j) => `[${j}:a:0]`).join('')}concat=n=${lot.length}:v=0:a=1`,
        '-ar',
        '48000',
        '-ac',
        '1',
        '-c:a',
        'aac',
        '-b:a',
        '64k',
        partie,
      ]);
      if (code !== 0) throw new Error('assemblage audio impossible');
      // Le format ADTS se prolonge octet par octet, quels que soient les appareils d'origine.
      await appendFile(suite, await readFile(partie));
    }
    const complet = path.join(travail, 'complet.m4a');
    const suivi = path.join(travail, 'suivi');
    const code = await lancer(ffmpeg, [
      '-y',
      '-progress',
      suivi,
      '-i',
      suite,
      '-c',
      'copy',
      '-movflags',
      '+faststart',
      complet,
    ]);
    if (code !== 0) throw new Error('assemblage audio impossible');
    const temps = [...(await readFile(suivi, 'utf8')).matchAll(/^out_time_us=(\d+)$/gm)];
    await rename(complet, sortie);
    return Math.round(Number(temps.at(-1)?.[1] ?? 0) / 1_000_000);
  } finally {
    await rm(travail, { recursive: true, force: true });
  }
}

/** Safari ne lit un son que si le serveur sait en rendre une partie. */
export async function servirAudio(
  reply: FastifyReply,
  fichier: string,
  mime: string,
  demande: string | undefined,
) {
  const { size } = await stat(fichier);
  void reply
    .type(mime)
    .header('X-Content-Type-Options', 'nosniff')
    .header('Accept-Ranges', 'bytes');
  const bornes = /^bytes=(\d*)-(\d*)$/.exec(demande ?? '');
  if (!bornes || (!bornes[1] && !bornes[2]))
    return reply.header('Content-Length', size).send(createReadStream(fichier));
  const debut = bornes[1] ? Number(bornes[1]) : Math.max(0, size - Number(bornes[2]));
  const fin = bornes[1] && bornes[2] ? Math.min(Number(bornes[2]), size - 1) : size - 1;
  if (debut > fin) return reply.code(416).header('Content-Range', `bytes */${size}`).send();
  return reply
    .code(206)
    .header('Content-Range', `bytes ${debut}-${fin}/${size}`)
    .header('Content-Length', fin - debut + 1)
    .send(createReadStream(fichier, { start: debut, end: fin }));
}
