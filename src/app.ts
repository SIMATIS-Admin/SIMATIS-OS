import type { Relire } from './transcription/relecture.js';
import { entretenirMailsEnAttente } from './prospection/creneaux-frais.js';
import { tournerBrouillons } from './prospection/quotidienne.js';
import { tournerAlertes } from './base-vivante/alerte-signaux.js';
import { creerClientBodacc } from './signaux/bodacc.js';
import { tournerRecherche } from './enrichissement/routine.js';
import { exigerClaudeEngage, fileCodex } from './enrichissement/codex.js';
import { getOptions } from './preferences/service.js';
import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify';
import type pg from 'pg';
import { registerApi } from './api/routes.js';
import { registerBaseVivanteRoutes } from './base-vivante/routes.js';
import { registerReservationRoutes } from './reservation/routes.js';
import type { Config } from './config.js';
import type { ClientIA } from './enrichissement/client.js';
import { registerEnrichissementRoutes } from './enrichissement/routes.js';
import type { FetchLike } from './connecteurs/google/oauth.js';
import type { Database } from './db.js';
import type { CompteImap } from './secrets.js';
import { registerHealth } from './health.js';
import { listInstances } from './instances/service.js';
import { registerMcp } from './mcp/server.js';
import { registerOriginGuard } from './origin-guard.js';
import { registerPartenairesRoutes } from './partenaires/routes.js';
import { registerCerveauRoutes } from './cerveau/routes.js';
import { demandeReconnexion } from './routines/reconnexion.js';
import { registerRunnerApi } from './routines/runner-api.js';
import { registerAtelierRoutes } from './atelier/routes.js';
import { registerPlanActionRoutes } from './plan-action/routes.js';
import { releverTous } from './plan-action/indicateurs.js';
import { registerCockpitRoutes } from './cockpit/routes.js';
import { preparerJourneesDuMatin } from './cockpit/service.js';
import { preparerSemaineDuVendredi } from './cockpit/semaine-service.js';
import { registerPassationRoutes } from './diagnostic/passation-routes.js';
import { registerVmaRoutes } from './vma/routes.js';
import { registerGestionRoutes } from './gestion/routes.js';
import { registerProspectionRoutes } from './prospection/routes.js';
import { registerSalesnavRoutes } from './salesnav/routes.js';
import { registerInboxRoutes } from './inbox/routes.js';
import { registerAgendaRoutes } from './agenda/routes.js';
import { taireErreurs } from './messages/erreurs.js';
import { registerGestesRoutes } from './messages/gestes.routes.js';
import { registerClaudeMailRoutes } from './messages/claude.routes.js';
import { registerRedactionRoutes } from './messages/redaction.routes.js';
import { ouvrirBoite, registerMessagesRoutes } from './messages/routes.js';
import { registerEnregistrementRoutes } from './visio/enregistrement.routes.js';
import { registerNotesVisioRoutes } from './visio/notes.routes.js';
import { registerTransfertRoutes } from './transfert/routes.js';
import { registerWeb } from './web.js';
import { lireLimitesIA } from './ia/limites.js';
import { noterJauges } from './ia/conso/jauges.js';
import { archiverEtPurger } from './ia/conso/archive.js';
import { registerLimitesIARoutes } from './ia/routes.js';
import { FileDictees } from './dictee/file.js';
import { registerDicteeRoutes } from './dictee/routes.js';
import { getInstanceBySlug } from './instances/service.js';

export type AppDeps = {
  relire?: Relire | null;
  pool: pg.Pool;
  db: Database;
  // Owner connection of the transfer routes (see registerTransfertRoutes); absent = no transfer.
  transfertDb?: Database;
  version: string;
  backupStatusFile?: string;
  lectureRole?: string;
  realWrites?: boolean;
  // Nom de l'hôte dans le titre des visios (« V - Client x Hôte »).
  visioNomHote?: string;
  // Prénom du pilote dans les titres de son agenda (« B - Marc »).
  cockpitPrenom?: string;
  secretsDir?: string;
  // Originaux des mails ; null ou absent = seul le texte est gardé.
  mailsDir?: string | null;
  googleFetch?: FetchLike;
  imapServeur?: Pick<CompteImap, 'host' | 'port' | 'secure'>;
  // Un autre serveur d'agendas que celui d'Infomaniak (essais).
  agendaServeur?: string;
  // Test de VMA : site et jeton des invitations ; null ou absent = non configuré.
  vma?: { url: string; token: string } | null;
  // Plan d'action, mode dégradé : site qui reçoit les pages des plans ; null ou absent = non configuré.
  sitePlan?: { url: string; token: string } | null;
  // Le site relève et reçoit les échanges de l'OS (page de rendez-vous) ; absent = non configuré.
  siteRelie?: boolean;
  // Relais d'agents des OS partenaires ; null ou absent = module éteint.
  relais?: { url: string; cleInscription?: string; fetch?: typeof fetch } | null;
  // Lien du dossier de l'espace partagé sur le kDrive ; null ou absent = pas de lien affiché.
  partageKdriveUrl?: string | null;
  // Enrichissement de listes par IA ; null ou absent = fonction éteinte (pas de clé OpenAI).
  enrichissement?: Config['enrichissement'];
  clientIA?: ClientIA;
  logger?: FastifyServerOptions['logger'];
  limitesIAFile?: string;
  // Noms privés (Tailscale) acceptés en plus de localhost.
  hotesAutorises?: string[];
};

// Ce qui est cherché dans l'OS (un nom, une phrase d'un mail) ne va pas dans le journal.
function sansRecherches(logger: FastifyServerOptions['logger']): FastifyServerOptions['logger'] {
  if (typeof logger !== 'object') return logger;
  return {
    ...logger,
    serializers: {
      req: (r) => ({
        method: r.method,
        url: r.url.split('?', 1)[0],
        host: r.host,
        remoteAddress: r.ip,
      }),
    },
  };
}

export function buildApp({
  pool,
  db,
  transfertDb,
  version,
  backupStatusFile = './backup-status/last.json',
  lectureRole = 'simatis_app_lecture',
  realWrites = false,
  visioNomHote = 'SIMATIS',
  cockpitPrenom = 'Marc',
  secretsDir = './secrets/instances',
  mailsDir = null,
  googleFetch,
  imapServeur,
  agendaServeur,
  vma = null,
  sitePlan = null,
  siteRelie = false,
  relais = null,
  partageKdriveUrl = null,
  enrichissement = null,
  clientIA,
  relire = null,
  logger = false,
  limitesIAFile = './secrets/ia-limites.json',
  hotesAutorises = [],
}: AppDeps): FastifyInstance {
  // Les identifiants d'événements d'agenda issus d'une invitation (Teams, Outlook) dépassent 250
  // caractères : au-delà de la limite par défaut (100), la route répondait « introuvable ».
  const app = Fastify({ logger: sansRecherches(logger), routerOptions: { maxParamLength: 600 } });
  registerOriginGuard(app, hotesAutorises);
  registerHealth(app, { pool, version, backupStatusFile });
  registerLimitesIARoutes(app, limitesIAFile);
  const reconnexion = demandeReconnexion();
  registerApi(app, { db, secretsDir, realWrites, googleFetch, imapServeur, reconnexion });
  registerAgendaRoutes(app, {
    db,
    secretsDir,
    agendaServeur,
    realWrites,
    prenom: cockpitPrenom,
    hote: visioNomHote,
    fetch: googleFetch,
  });
  registerReservationRoutes(app, { db, siteRelie });
  registerBaseVivanteRoutes(app, { db, secretsDir, realWrites, googleFetch });
  if (transfertDb) registerTransfertRoutes(app, { db, transfertDb });
  registerVmaRoutes(app, { db, connexionDeps: { secretsDir, realWrites }, vma });
  registerPassationRoutes(app, { db, vma });
  const codex = fileCodex();
  const engagement = () => getOptions(db, 'marc');
  const rechercheEngagee = exigerClaudeEngage(
    codex.client,
    async () => (await engagement()).claudeEngage,
  );
  let timerRecherche: ReturnType<typeof setInterval> | undefined;
  let rechercheEnCours = false;
  app.addHook('onListen', () => {
    timerRecherche = setInterval(() => {
      if (rechercheEnCours) return;
      rechercheEnCours = true;
      void tournerRecherche(db, rechercheEngagee, new Date(), () => lireLimitesIA(limitesIAFile))
        .catch((err: unknown) => app.log.error(err, 'Routine de recherche'))
        .finally(() => {
          rechercheEnCours = false;
        });
    }, 60_000);
    return Promise.resolve();
  });
  app.addHook('onClose', () => {
    clearInterval(timerRecherche);
    return Promise.resolve();
  });
  // Historique des jauges IA : chaque nouveau relevé du collecteur est conservé.
  let timerJauges: ReturnType<typeof setInterval> | undefined;
  app.addHook('onListen', () => {
    timerJauges = setInterval(() => {
      void lireLimitesIA(limitesIAFile)
        .then((limites) => noterJauges(db, limites))
        .catch((err: unknown) => app.log.error(err, 'Historique des jauges IA'));
    }, 60_000);
    return Promise.resolve();
  });
  app.addHook('onClose', () => {
    clearInterval(timerJauges);
    return Promise.resolve();
  });
  // Archive quotidienne de la consommation IA (après 1 h du matin) et purge des vieux relevés.
  let timerArchiveIA: ReturnType<typeof setInterval> | undefined;
  let archiveIAEnCours = false;
  app.addHook('onListen', () => {
    timerArchiveIA = setInterval(() => {
      if (archiveIAEnCours) return;
      archiveIAEnCours = true;
      void archiverEtPurger(db, new Date())
        .catch((err: unknown) => app.log.error(err, 'Archive de la consommation IA'))
        .finally(() => {
          archiveIAEnCours = false;
        });
    }, 10 * 60_000);
    return Promise.resolve();
  });
  app.addHook('onClose', () => {
    clearInterval(timerArchiveIA);
    return Promise.resolve();
  });

  // Indicateurs du plan d'action : relevé des mesures de chaque plan validé ou actif.
  let timerIndicateurs: ReturnType<typeof setInterval> | undefined;
  let indicateursEnCours = false;
  app.addHook('onListen', () => {
    timerIndicateurs = setInterval(() => {
      if (indicateursEnCours) return;
      indicateursEnCours = true;
      void releverTous(db, new Date(), (err) => app.log.error(err, 'Relevé des indicateurs'))
        .catch((err: unknown) => app.log.error(err, 'Relevé des indicateurs'))
        .finally(() => {
          indicateursEnCours = false;
        });
    }, 30 * 60_000);
    return Promise.resolve();
  });
  app.addHook('onClose', () => {
    clearInterval(timerIndicateurs);
    return Promise.resolve();
  });

  // Veille quotidienne du BODACC : les nouvelles annonces sur les entreprises de la base
  // arrivent dans l'Inbox.
  const bodacc = creerClientBodacc();
  let timerSignaux: ReturnType<typeof setInterval> | undefined;
  let veilleEnCours = false;
  app.addHook('onListen', () => {
    timerSignaux = setInterval(() => {
      if (veilleEnCours) return;
      veilleEnCours = true;
      void tournerAlertes(db, bodacc)
        .catch((err: unknown) => app.log.error(err, 'Veille du BODACC'))
        .finally(() => {
          veilleEnCours = false;
        });
    }, 60_000);
    return Promise.resolve();
  });
  app.addHook('onClose', () => {
    clearInterval(timerSignaux);
    return Promise.resolve();
  });
  let timerBrouillons: ReturnType<typeof setInterval> | undefined;
  let preparationEnCours = false;
  app.addHook('onListen', () => {
    timerBrouillons = setInterval(() => {
      if (preparationEnCours) return;
      preparationEnCours = true;
      void tournerBrouillons(db, vma)
        .catch((err: unknown) => app.log.error(err, 'Préparation quotidienne'))
        .finally(() => {
          preparationEnCours = false;
        });
    }, 60_000);
    return Promise.resolve();
  });
  app.addHook('onClose', () => {
    clearInterval(timerBrouillons);
    return Promise.resolve();
  });

  let timerMailsEnAttente: ReturnType<typeof setInterval> | undefined;
  let entretienEnCours = false;
  app.addHook('onListen', () => {
    timerMailsEnAttente = setInterval(() => {
      if (entretienEnCours) return;
      entretienEnCours = true;
      void listInstances(db)
        .then((instances) =>
          entretenirMailsEnAttente(
            { db, pool, lectureRole, realWrites, secretsDir },
            instances,
            (err, slug) => app.log.error(err, `Mails en attente (${slug})`),
          ),
        )
        .catch((err: unknown) => app.log.error(err, 'Mails en attente'))
        .finally(() => {
          entretienEnCours = false;
        });
    }, 30 * 60_000);
    return Promise.resolve();
  });
  app.addHook('onClose', () => {
    clearInterval(timerMailsEnAttente);
    return Promise.resolve();
  });

  // Programme du jour du cockpit, prêt avant 8 h : le passage ne fait rien hors jour ouvré, avant
  // 7 h 45 ou quand le jour est déjà préparé.
  let timerCockpit: ReturnType<typeof setInterval> | undefined;
  let cockpitEnCours = false;
  app.addHook('onListen', () => {
    timerCockpit = setInterval(() => {
      if (cockpitEnCours) return;
      cockpitEnCours = true;
      void preparerJourneesDuMatin(
        db,
        {
          secretsDir,
          realWrites,
          prenom: cockpitPrenom,
          ...(googleFetch ? { fetch: googleFetch } : {}),
        },
        new Date(),
        (err, slug) => app.log.error(err, `Programme du jour du cockpit (${slug})`),
      )
        .then(() =>
          preparerSemaineDuVendredi(
            db,
            {
              secretsDir,
              realWrites,
              prenom: cockpitPrenom,
              ...(googleFetch ? { fetch: googleFetch } : {}),
            },
            new Date(),
            (err, slug) => app.log.error(err, `Semaine du cockpit (${slug})`),
          ),
        )
        .catch((err: unknown) => app.log.error(err, 'Programme du jour du cockpit'))
        .finally(() => {
          cockpitEnCours = false;
        });
    }, 60_000);
    return Promise.resolve();
  });
  app.addHook('onClose', () => {
    clearInterval(timerCockpit);
    return Promise.resolve();
  });

  registerEnrichissementRoutes(app, {
    codex: rechercheEngagee,
    db,
    enrichissement,
    ...(clientIA ? { client: clientIA } : {}),
  });
  registerGestionRoutes(app, { db });
  registerEnregistrementRoutes(app, { db, relecture: !!relire, prenom: cockpitPrenom });
  registerNotesVisioRoutes(app, { db, prenom: cockpitPrenom });
  const dictees = new FileDictees();
  registerDicteeRoutes(app, {
    file: dictees,
    existe: async (slug) => !!(await getInstanceBySlug(db, slug)),
  });
  registerInboxRoutes(app, { db, connexionDeps: { secretsDir, realWrites } });
  void app.register((mails, _options, pret) => {
    taireErreurs(mails);
    registerMessagesRoutes(mails, {
      db,
      ouvrir: ouvrirBoite(db, secretsDir, { fetch: googleFetch, mailsDir }),
      realWrites,
      mailsDir,
    });
    registerGestesRoutes(mails, { db });
    registerRedactionRoutes(mails, { db });
    registerClaudeMailRoutes(mails, { db });
    pret();
  });
  registerProspectionRoutes(app, { db, connexionDeps: { secretsDir, realWrites } });
  registerSalesnavRoutes(app, { db, connexionDeps: { secretsDir, realWrites } });
  registerAtelierRoutes(app, { db });
  registerPlanActionRoutes(app, {
    db,
    partage: { site: sitePlan, realWrites },
  });
  registerCockpitRoutes(app, {
    db,
    connexionDeps: { secretsDir, realWrites },
    googleFetch,
    prenom: cockpitPrenom,
  });
  registerPartenairesRoutes(app, { db, secretsDir, realWrites, relais });
  registerMcp(app, { db, pool, lectureRole, realWrites, secretsDir });
  registerRunnerApi(app, {
    db,
    dictees,
    relire,
    reconnexion,
    codex,
    engagement,
    prenom: cockpitPrenom,
    drive: { secretsDir, realWrites, ...(googleFetch ? { fetch: googleFetch } : {}) },
  });
  registerCerveauRoutes(app, { db, lienKdrive: partageKdriveUrl, realWrites });
  registerWeb(app);
  return app;
}
