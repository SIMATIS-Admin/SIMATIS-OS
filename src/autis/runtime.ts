import type { ReglagesRelecture } from '../transcription/reglages.js';
import { amorceDepuisGlossaire } from '../runner/transcription.js';
import { lireVocabulaire, type Relire } from '../transcription/relecture.js';
import type { Database } from '../db.js';
import { importerVisios } from './visios.js';
import { access } from 'node:fs/promises';
import type { FastifyInstance } from 'fastify';
import { transcrireMorceaux } from '../runner/transcription.js';
import { lancerDictee } from '../runner/dictee.js';
import { creerLienOS } from './os.js';
import { NotesAutis } from './store.js';
import { ExportCerveauAutis } from './cerveau.js';
import { registerAutisRoutes } from './routes.js';
import { TravailleurAutis } from './worker.js';
import { assemblerEcoute } from './ecoute.js';

export async function registerAutis(
  app: FastifyInstance,
  env: NodeJS.ProcessEnv,
  db?: Database,
  relire: Relire | null = null,
  reglages: ReglagesRelecture | null = null,
) {
  if (!env.AUTIS_DATA_DIR) return;
  const notes = new NotesAutis(env.AUTIS_DATA_DIR, !!relire);
  const outils =
    env.AUTIS_WHISPER_BIN && env.AUTIS_WHISPER_MODEL
      ? {
          ffmpeg: env.AUTIS_FFMPEG_BIN || 'ffmpeg',
          whisper: env.AUTIS_WHISPER_BIN,
          modele: env.AUTIS_WHISPER_MODEL,
        }
      : null;
  let transcription = false;
  if (outils) {
    try {
      await Promise.all([access(outils.whisper), access(outils.modele)]);
      transcription = true;
    } catch {
      /* L’interface explique que le moteur attend sa configuration. */
    }
  }
  let cerveau = false;
  if (env.AUTIS_CERVEAU_WRITES === 'on' && env.AUTIS_CERVEAU_DIR) {
    try {
      await access(`${env.AUTIS_CERVEAU_DIR}/.git`);
      cerveau = true;
    } catch {
      /* L’envoi attend le clone privé dédié. */
    }
  }
  const exporteur = cerveau ? new ExportCerveauAutis(env.AUTIS_CERVEAU_DIR!) : null;
  registerAutisRoutes(
    app,
    notes,
    () => ({
      transcription,
      cerveau,
      relecture: !!relire,
      ...(db && env.AUTIS_VISIOS_INSTANCE ? { os: env.AUTIS_VISIOS_INSTANCE } : {}),
    }),
    env.AUTIS_CERVEAU_DIR,
    reglages,
    db && env.AUTIS_VISIOS_INSTANCE ? creerLienOS(db, env.AUTIS_VISIOS_INSTANCE) : null,
  );
  const travailleur = new TravailleurAutis(
    notes,
    transcription && outils
      ? async (sons) =>
          transcrireMorceaux(
            sons,
            {
              ...outils,
              amorce: amorceDepuisGlossaire(await lireVocabulaire(env.AUTIS_CERVEAU_DIR)),
            },
            (commande, args) =>
              lancerDictee(commande, commande === outils.whisper ? [...args, '-t', '2'] : args),
            { dureeMaxSecondes: 120 },
          )
      : null,
    exporteur ? (n) => exporteur.envoyer(n) : null,
    relire
      ? (texte, contexte) => relire(texte, { ...contexte, instance: env.AUTIS_VISIOS_INSTANCE })
      : null,
    outils
      ? (entrees, sortie) => assemblerEcoute(entrees, sortie, outils.ffmpeg, lancerDictee)
      : null,
    reglages ? () => reglages.automatique() : undefined,
    (message) => app.log.warn(`Autis, ${message}`),
  );
  await travailleur.reprendre();
  let minuteur: ReturnType<typeof setInterval> | undefined;
  app.addHook('onListen', () => {
    let prochainImport = 0;
    let importActif = false;
    const passer = () => {
      if (db && env.AUTIS_VISIOS_INSTANCE && Date.now() >= prochainImport && !importActif) {
        prochainImport = Date.now() + 30_000;
        importActif = true;
        void importerVisios(db, notes, env.AUTIS_VISIOS_INSTANCE)
          .catch(() =>
            app.log.warn('Autis : copie des visios différée ; les originaux sont conservés.'),
          )
          .finally(() => {
            importActif = false;
          });
      }
      void travailleur
        .passer()
        .catch(() => app.log.error('Autis : traitement différé, les notes sont conservées.'));
      void travailleur
        .assembler()
        .catch(() => app.log.warn('Autis : écoute différée, les sons sont conservés.'));
    };
    minuteur = setInterval(passer, 2000);
    minuteur.unref();
    passer();
    return Promise.resolve();
  });
  app.addHook('onClose', () => {
    clearInterval(minuteur);
    return Promise.resolve();
  });
}
