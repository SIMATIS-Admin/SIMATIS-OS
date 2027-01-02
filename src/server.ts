import { ReglagesRelecture } from './transcription/reglages.js';
import { relectureDepuisEnv } from './transcription/relecture.js';
import { registerRelectureVisios } from './transcription/visios.js';
import { registerAutis } from './autis/runtime.js';
import { reprendreRecherchesInterrompues } from './enrichissement/routine.js';
import { interrompreRecherches } from './enrichissement/recherche-tache.js';
import { buildApp } from './app.js';
import { loadConfig, type Config } from './config.js';
import { createDb } from './db.js';
import './connexions/index.js';
import { startScheduler } from './connexions/service.js';
import { startPassagesLinkedin } from './inbox/linkedin-passages.js';
import { startComptesRendus } from './inbox/rdv-passes.js';
import { startPlanification } from './routines/planification.js';
import { startRelevePartenaires } from './partenaires/releve.js';
import { startPartagePlan } from './plan-action/partage-minuterie.js';
import { startEnvois } from './messages/envoi.js';
import { startOriginaux } from './messages/originaux.js';
import { startAgendas } from './agenda/acces.js';
import { technique } from './db/technique.js';
import { startCopieMails } from './messages/passage.js';
import { startReports } from './messages/reporter.js';
import { ouvrirBoite } from './messages/routes.js';
import { startReservations } from './reservation/passage.js';
import { startReleveSite } from './site/releve.js';
import { startRelevePassations } from './diagnostic/passation.js';
import { startReleveVma } from './vma/releve.js';
import { startRelancesVma } from './vma/relances.js';
import { creerClientOpenAI } from './enrichissement/client.js';
import { reprendreLotsInterrompus } from './enrichissement/lot.js';
import { reglagesDe } from './enrichissement/routes.js';
import { appDatabaseUrl, ensureAppRole, lectureRoleOf } from './db/roles.js';
import { seedDemoIfEmpty } from './demo/seed.js';
import { runMigrations } from './migrate.js';
import { readVersion } from './version.js';

let config: Config;
try {
  config = loadConfig(process.env);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}

// The app runs as the restricted role; the owner connection only serves startup work below.
const { db, pool } = createDb(
  appDatabaseUrl(config.databaseUrl, config.appDbRole, config.appDbPassword),
);
// Transfers move rows between instances, which the restricted role cannot do under Row-Level Security.
const transfert = createDb(config.databaseUrl);
const reglagesRelecture = process.env.AUTIS_DATA_DIR ? new ReglagesRelecture(process.env) : null;
const relire =
  process.env.AUTIS_RELECTURE === 'on' && reglagesRelecture
    ? reglagesRelecture.relire
    : relectureDepuisEnv(process.env);
const app = buildApp({
  relire,
  pool,
  db,
  transfertDb: transfert.db,
  version: readVersion(),
  backupStatusFile: config.backupStatusFile,
  lectureRole: lectureRoleOf(config.appDbRole),
  realWrites: config.realWrites,
  visioNomHote: config.visioNomHote,
  cockpitPrenom: config.cockpitPrenom,
  secretsDir: config.secretsDir,
  mailsDir: config.mailsDir,
  sitePlan:
    config.site && config.sitePlanToken
      ? { url: config.site.url, token: config.sitePlanToken }
      : null,
  siteRelie: config.site !== null,
  vma: config.site && config.vmaOsToken ? { url: config.site.url, token: config.vmaOsToken } : null,
  enrichissement: config.enrichissement,
  partageKdriveUrl: config.partageKdriveUrl,
  hotesAutorises: config.hotesAutorises,
  relais: config.relaisUrl
    ? {
        url: config.relaisUrl,
        ...(config.relaisCleInscription ? { cleInscription: config.relaisCleInscription } : {}),
      }
    : null,
  logger: { level: config.logLevel },
});

// An idle client losing its connection (database restart) must not crash the process.
pool.on('error', (err) => app.log.warn({ err }, 'idle database client error'));
transfert.pool.on('error', (err) => app.log.warn({ err }, 'idle database client error'));

async function prepareDatabase(): Promise<void> {
  const owner = createDb(config.databaseUrl);
  try {
    await runMigrations(owner.db);
    await ensureAppRole(owner.pool, { role: config.appDbRole, password: config.appDbPassword });
    if (config.demo && (await seedDemoIfEmpty(owner.db))) {
      app.log.info('empty database: fictive demo instances loaded');
    }
  } finally {
    await owner.pool.end();
  }
}

let stopScheduler = () => {};
let stopPlanification = () => {};
let stopPassagesLinkedin = () => {};
let stopAgendas = () => {};
let stopComptesRendus = () => {};
let stopCopieMails = () => {};
let stopOriginaux = () => {};
let stopEnvois = () => Promise.resolve();
let stopReports = () => Promise.resolve();
let stopReleveSite = () => {};
let stopReservations = () => {};
let stopPartagePlan = () => {};
let stopReleveVma = () => {};
let stopRelevePassations = () => {};
let stopRelancesVma = () => {};
let stopRelevePartenaires = () => {};
try {
  await prepareDatabase();
  await interrompreRecherches(db);
  await reprendreRecherchesInterrompues(db);
  await registerAutis(app, process.env, db, relire, reglagesRelecture);
  await registerRelectureVisios(app, db, relire);
  await app.listen({ host: config.host, port: config.port });
  // Un enrichissement laissé en cours par l'arrêt précédent repart des fiches non traitées.
  if (config.enrichissement)
    void reprendreLotsInterrompus(
      db,
      creerClientOpenAI(config.enrichissement),
      reglagesDe(config.enrichissement),
    ).catch((err: unknown) => app.log.warn({ err }, 'enrichment resume failed'));
  stopScheduler = startScheduler(db, {
    secretsDir: config.secretsDir,
    realWrites: config.realWrites,
    onError: (err) => app.log.warn({ err }, 'connection scheduler pass failed'),
  });
  stopPlanification = startPlanification(db, {
    onError: (err) => app.log.warn({ err }, 'routine planning pass failed'),
  });
  stopPassagesLinkedin = startPassagesLinkedin(db, {
    secretsDir: config.secretsDir,
    onResult: (r) => {
      if (r.nouveaux > 0) app.log.info(r, 'linkedin messages filed');
    },
    onError: (err, slug) => app.log.warn({ err, slug }, 'linkedin pass failed'),
  });
  stopAgendas = startAgendas(db, {
    secretsDir: config.secretsDir,
    onError: (err, slug) => app.log.warn({ probleme: technique(err), slug }, 'agenda pass failed'),
  });
  stopComptesRendus = startComptesRendus(db, {
    secretsDir: config.secretsDir,
    prenom: config.cockpitPrenom,
    onError: (err, slug) =>
      app.log.warn({ probleme: technique(err), slug }, 'meeting report pass failed'),
  });
  const ouvrir = ouvrirBoite(db, config.secretsDir, { mailsDir: config.mailsDir });
  stopCopieMails = startCopieMails(db, {
    ouvrir,
    onError: (probleme, slug) => app.log.warn({ probleme, slug }, 'mail copy pass failed'),
  });
  stopEnvois = startEnvois(db, {
    secretsDir: config.secretsDir,
    realWrites: config.realWrites,
    ouvrir,
    onError: (err) => app.log.warn({ probleme: technique(err) }, 'mail sending pass failed'),
  });
  stopReports = startReports(db, {
    realWrites: config.realWrites,
    ouvrir,
    onError: (probleme, slug) => app.log.warn({ probleme, slug }, 'mail filing pass failed'),
  });
  if (config.mailsDir) {
    const arreter = startOriginaux(db, {
      dossier: config.mailsDir,
      ouvrir,
      onError: (probleme, slug) => app.log.warn({ probleme, slug }, 'mail originals pass failed'),
    });
    // Un original coupé en route se reprend au passage suivant : l'arrêt ne l'attend pas.
    stopOriginaux = () => void arreter();
  }
  if (config.relaisUrl) {
    stopRelevePartenaires = startRelevePartenaires(db, {
      url: config.relaisUrl,
      secretsDir: config.secretsDir,
      realWrites: config.realWrites,
      onResult: (bilans) => {
        for (const b of bilans) {
          if (b.traitees + b.envoyees + b.abandonnees > 0) app.log.info(b, 'agents relay pass');
        }
      },
      onError: (err, slug) => app.log.warn({ err, slug }, 'agents relay pass failed'),
    });
  }
  if (config.site) {
    stopReleveSite = startReleveSite(db, {
      ...config.site,
      ecriture: { secretsDir: config.secretsDir, realWrites: config.realWrites },
      onResult: (r) => {
        if (r.recues > 0) app.log.info(r, 'website contact requests pulled');
      },
      onError: (err) => app.log.warn({ err }, 'website contact pass failed'),
    });
    stopReservations = startReservations(db, {
      ...config.site,
      secretsDir: config.secretsDir,
      realWrites: config.realWrites,
      hote: config.visioNomHote,
      onResult: (r) => {
        if (Object.keys(r).length > 0) app.log.info(r, 'website bookings pulled');
      },
      onError: (err) => app.log.warn({ probleme: technique(err) }, 'website booking pass failed'),
    });
    stopReleveVma = startReleveVma(db, {
      ...config.site,
      ecriture: { secretsDir: config.secretsDir, realWrites: config.realWrites },
      onResult: (r) => {
        if (r.recus > 0) app.log.info(r, 'test de VMA results pulled');
      },
      onError: (err) => app.log.warn({ err }, 'test de VMA pass failed'),
    });
    stopRelevePassations = startRelevePassations(db, {
      ...config.site,
      onResult: (r) => {
        if (r.enregistres > 0) app.log.info(r, 'diagnostic passations pulled');
        if (r.inconnus > 0)
          app.log.warn(r, 'diagnostic passations left on the site (unknown project)');
      },
      onError: (err) => app.log.warn({ err }, 'diagnostic passation pass failed'),
    });
    if (config.vmaRelanceAuto && config.vmaOsToken) {
      stopRelancesVma = startRelancesVma(db, {
        ecriture: { secretsDir: config.secretsDir, realWrites: config.realWrites },
        onResult: (r) => {
          if (r.relancees + r.simulees + r.echecs > 0)
            app.log.info(r, 'test de VMA reminders sent');
        },
        onError: (err) => app.log.warn({ err }, 'test de VMA reminders failed'),
      });
    }
  }
  // Les plans partagés avec les clients : pages du site (si le site est relié) et copies dans le CRM
  // des clients reliés par le relais, qui n'ont pas besoin du site.
  if ((config.site && config.sitePlanToken) || config.relaisUrl) {
    stopPartagePlan = startPartagePlan(db, {
      ...(config.site && config.sitePlanToken
        ? { url: config.site.url, token: config.sitePlanToken }
        : {}),
      realWrites: config.realWrites,
      onResult: (r) => {
        if (r.recus + r.publies + r.effaces > 0) app.log.info(r, 'plan pages pass');
      },
      onError: (err) => app.log.warn({ err }, 'plan pages pass failed'),
    });
  }
} catch (err) {
  app.log.fatal({ err }, 'startup failed');
  await pool.end();
  await transfert.pool.end();
  process.exit(1);
}

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => {
    app.log.info({ signal }, 'shutting down');
    stopScheduler();
    stopPlanification();
    stopPassagesLinkedin();
    stopAgendas();
    stopComptesRendus();
    stopCopieMails();
    stopOriginaux();
    const envoisFinis = Promise.all([stopEnvois(), stopReports()]);
    stopReleveSite();
    stopReservations();
    stopPartagePlan();
    stopReleveVma();
    stopRelevePassations();
    stopRelancesVma();
    stopRelevePartenaires();
    void app
      .close()
      .then(() => envoisFinis)
      .then(() => pool.end())
      .then(() => transfert.pool.end())
      .then(() => process.exit(0));
  });
}
