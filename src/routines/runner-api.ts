import type { Relire } from '../transcription/relecture.js';
import type { fileCodex } from '../enrichissement/codex.js';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Database } from '../db.js';
import { MOTEUR_RECHERCHE, type Options } from '../preferences/service.js';
import { withInstance } from '../db/context.js';
import { getInstanceBySlug, listInstances } from '../instances/service.js';
import { createToken, resolveToken, revokeToken } from '../mcp/tokens.js';
import { executions } from '../routines/schema.js';
import { echangesAjout } from '../inbox/schema.js';
import { demarrerEchange, EchangeInconnu, EchangeRefuse, finirEchange } from '../inbox/echanges.js';
import { attentesClaude, ChatIndisponible, demarrerAttente } from '../diagnostic/chat.js';
import type { GoogleLectureDeps } from '../diagnostic/drive.js';
import { finDeDemande } from '../diagnostic/support.js';
import { and, eq } from 'drizzle-orm';
import { currentInstance } from '../db/columns.js';
import { CampagneInvalide } from '../prospection/campagnes.js';
import {
  abandonnerCampagnes,
  campagnesEnAttente,
  demarrerCampagne,
  finirCampagne,
} from '../prospection/redaction.js';
import { prospectionBrouillons } from '../prospection/schema.js';
import {
  declarerLancement,
  enregistrerReleve,
  lancementSchema,
  releveSchema,
} from '../ia/conso/service.js';
import { registerTranscriptionRunnerRoutes } from '../visio/enregistrement.routes.js';
import { registerInboxAssistantRunnerRoutes } from '../inbox/assistant.routes.js';
import { registerClaudeMailRunnerRoutes } from '../messages/claude.routes.js';
import { taireErreurs } from '../messages/erreurs.js';
import { registerPlanConversationRunnerRoutes } from '../plan-action/conversation.routes.js';
import { registerPlanBrouillonRunnerRoutes } from '../plan-action/brouillon.routes.js';
import { registerDevisPreparationRunnerRoutes } from '../conversion/devis-preparation.routes.js';
import { registerMarketingRunnerRoutes } from '../marketing/retouches.routes.js';
import { registerResumeRunnerRoutes } from '../visio/resume.routes.js';
import { ROUTINES } from './params.js';
import { connexionsAbsentes } from './prealable.js';
import type { DemandeReconnexion } from './reconnexion.js';
import { ETATS_CLAUDE, REFUS_ENVOI } from './schema.js';
import { signalerPoste } from './sante.js';
import type { FileDictees } from '../dictee/file.js';
import { registerDicteeRunnerRoutes } from '../dictee/routes.js';
import {
  DejaEnCours,
  demarrerExecution,
  echouerExecution,
  fermerOrphelines,
  getExecution,
  getRoutine,
  remettreEnAttente,
  RoutineInconnue,
} from './service.js';

const UNE_HEURE = 60 * 60_000;
const UN_QUART_HEURE = 15 * 60_000;

// API of the local runner (npm run runner): it picks the requested runs, gets a temporary MCP token
// limited to the run's instance, launches Claude, then reports the end. Only a « runner » token
// opens it.
export function registerRunnerApi(
  app: FastifyInstance,
  {
    db,
    codex,
    google,
    engagement,
    dictees,
    relire = null,
    reconnexion,
    prenom,
  }: {
    db: Database;
    codex?: ReturnType<typeof fileCodex>;
    google?: GoogleLectureDeps;
    // Engagement des IA décidé par le pilote : sans Claude engagé, le runner refuse ses tâches.
    engagement?: () => Promise<Pick<Options, 'claudeEngage' | 'chatgptEngage'>>;
    dictees?: FileDictees;
    relire?: Relire | null;
    reconnexion: DemandeReconnexion;
    prenom?: string | undefined;
  },
): void {
  const auth = async (request: FastifyRequest, reply: FastifyReply) => {
    const header = request.headers.authorization ?? '';
    const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    const resolved = token ? await resolveToken(db, token) : null;
    if (resolved?.jeton.portee !== 'runner') {
      await reply.code(401).send({ error: "Jeton d'exécuteur invalide" });
      return false;
    }
    return true;
  };

  registerTranscriptionRunnerRoutes(app, { db, auth, relecture: !!relire, prenom });
  if (dictees) registerDicteeRunnerRoutes(app, { file: dictees, auth, relire });
  registerResumeRunnerRoutes(app, { db, auth });
  registerDevisPreparationRunnerRoutes(app, { db, auth });
  registerPlanBrouillonRunnerRoutes(app, { db, auth });
  registerPlanConversationRunnerRoutes(app, { db, auth });
  registerInboxAssistantRunnerRoutes(app, { db, auth });
  void app.register((mails, _options, pret) => {
    taireErreurs(mails);
    registerClaudeMailRunnerRoutes(mails, { db, auth });
    pret();
  });
  registerMarketingRunnerRoutes(app, { db, auth });

  // Journal de consommation IA : relevé des sessions du Mac et lancements de l'exécuteur.
  app.post('/api/runner/conso-ia', { bodyLimit: 20 * 1024 * 1024 }, async (request, reply) => {
    if (!(await auth(request, reply))) return reply;
    const corps = releveSchema.safeParse(request.body);
    if (!corps.success) return reply.code(400).send({ error: 'Relevé de consommation invalide' });
    await enregistrerReleve(db, corps.data);
    return { ok: true };
  });
  app.post('/api/runner/lancements', async (request, reply) => {
    if (!(await auth(request, reply))) return reply;
    const corps = lancementSchema.safeParse(request.body);
    if (!corps.success) return reply.code(400).send({ error: 'Lancement invalide' });
    const { debut, ...reste } = corps.data;
    return declarerLancement(db, { ...reste, debut: debut ?? new Date().toISOString() });
  });

  // Routines, ajout à l'Inbox et campagnes tournent toujours sur Claude ; `engage` dit si le pilote l'autorise.
  app.get('/api/runner/moteur', async (request, reply) => {
    if (!(await auth(request, reply))) return reply;
    return { moteur: 'claude', engage: (await engagement?.())?.claudeEngage ?? true };
  });

  if (codex) {
    app.get('/api/runner/codex', async (request, reply) => {
      if (!(await auth(request, reply))) return reply;
      return { travail: codex.prendre(), moteur: MOTEUR_RECHERCHE };
    });
    app.post('/api/runner/codex', async (request, reply) => {
      if (!(await auth(request, reply))) return reply;
      const corps = z
        .object({ id: z.string().uuid(), ok: z.boolean(), resultat: z.unknown() })
        .safeParse(request.body);
      if (!corps.success) return reply.code(400).send({ error: 'Résultat de recherche invalide' });
      codex.finir(corps.data.id, corps.data.resultat, corps.data.ok);
      return { ok: true };
    });
  }

  const presence = z.object({
    nom: z.string().trim().min(1).max(200),
    claude: z.string().max(200).nullable(),
    skills: z.array(z.string().max(200)).max(500),
    // Facultatifs : un exécuteur plus ancien que le serveur ne les envoie pas.
    enMain: z.array(z.uuid()).max(50).optional(),
    etat: z
      .object({
        claude: z.enum(ETATS_CLAUDE),
        depuis: z.iso.datetime(),
        expireLe: z.iso.datetime().optional(),
        notes: z
          .object({
            raison: z.enum(REFUS_ENVOI),
            nombre: z.number().int().nonnegative(),
            depuis: z.iso.datetime(),
          })
          .optional(),
      })
      .optional(),
  });
  app.post<{ Body: unknown }>('/api/runner/presence', async (request, reply) => {
    if (!(await auth(request, reply))) return reply;
    const parsed = presence.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: 'Présence invalide' });
    const { enMain, ...poste } = parsed.data;
    await signalerPoste(db, poste);
    if (enMain) await fermerOrphelines(db, enMain);
    return { ok: true, reconnecter: reconnexion.prendre() };
  });

  app.get('/api/runner/demandes', async (request, reply) => {
    if (!(await auth(request, reply))) return reply;
    const out: { ordre: [number, number]; demande: object }[] = [];
    for (const instance of await listInstances(db)) {
      const rows = await withInstance(db, instance.id, (tx) =>
        tx
          .select()
          .from(executions)
          .where(
            and(eq(executions.instanceId, currentInstance), eq(executions.statut, 'demandee')),
          ),
      );
      for (const e of rows) {
        const { skill, absentes } = await withInstance(db, instance.id, async (tx) => ({
          skill: (await getRoutine(tx, e.routine)).skill,
          absentes: await connexionsAbsentes(tx, instance),
        }));
        out.push({
          ordre: [e.demandePar === 'pilote' ? 0 : 1, e.createdAt.getTime()],
          demande: {
            id: e.id,
            instance: instance.slug,
            nom: instance.nom,
            routine: e.routine,
            libelle: ROUTINES.find((r) => r.cle === e.routine)?.nom ?? e.routine,
            skill,
            absentes,
            // A demo never gets the second brain, whatever its routine.
            cerveau:
              ROUTINES.find((r) => r.cle === e.routine)?.cerveau === true &&
              instance.type !== 'prospect',
            methode: e.routine === 'quotidienne' && instance.type === 'propre',
          },
        });
      }
    }
    // Le pilote attend devant l'écran : sa demande passe avant celles de la planification.
    return out
      .sort((a, b) => a.ordre[0] - b.ordre[0] || a.ordre[1] - b.ordre[1])
      .map((x) => x.demande);
  });

  const corps = z.object({
    instance: z.string(),
    tokenId: z.uuid().optional(),
    erreur: z.string().max(2000).optional(),
    cause: z.enum(['interrompue', 'delai', 'arret', 'skill', 'engagement']).optional(),
    // Rien n'a été fait et la cause va passer : la demande reprend sa place.
    remettre: z.boolean().optional(),
  });
  type Route = { Params: { id: string }; Body: unknown };

  app.post<Route>('/api/runner/executions/:id/demarrer', async (request, reply) => {
    if (!(await auth(request, reply))) return reply;
    const parsed = corps.safeParse(request.body);
    const instance = parsed.success ? await getInstanceBySlug(db, parsed.data.instance) : null;
    if (!instance) return reply.code(404).send({ error: 'Instance inconnue' });
    let execution;
    try {
      execution = await withInstance(db, instance.id, (tx) =>
        demarrerExecution(tx, request.params.id),
      );
    } catch (error) {
      if (error instanceof DejaEnCours || error instanceof RoutineInconnue) {
        return reply.code(409).send({ error: error.message });
      }
      throw error;
    }
    const { id: tokenId, token } = await createToken(db, {
      nom: `routine:${execution.routine}`,
      portee: 'instance',
      instanceId: instance.id,
      expiresAt: new Date(Date.now() + UNE_HEURE),
    });
    return { execution, tokenId, token };
  });

  app.post<Route>('/api/runner/executions/:id/fin', async (request, reply) => {
    if (!(await auth(request, reply))) return reply;
    const parsed = corps.safeParse(request.body);
    const instance = parsed.success ? await getInstanceBySlug(db, parsed.data.instance) : null;
    if (!parsed.success || !instance) return reply.code(404).send({ error: 'Instance inconnue' });
    if (parsed.data.tokenId) await revokeToken(db, parsed.data.tokenId);
    const { erreur, cause, remettre } = parsed.data;
    let execution;
    try {
      execution = await withInstance(db, instance.id, async (tx) => {
        const { id } = request.params;
        const entamee = (await getExecution(tx, id)).etapes.some((e) => e.statut === 'fait');
        if (remettre && !entamee) return remettreEnAttente(tx, id);
        if (remettre)
          return echouerExecution(
            tx,
            id,
            'Claude s’est arrêté en cours de route : limite d’usage, connexion ou réseau.',
            'runner',
            'interrompue',
          );
        // Seul le rapport manque à une routine entamée : la refaire doublerait son travail.
        const parDefaut = erreur || !entamee ? 'arret' : undefined;
        return echouerExecution(
          tx,
          id,
          erreur ?? "La routine s'est arrêtée sans rapport.",
          'runner',
          cause ?? parDefaut,
        );
      });
    } catch (error) {
      if (error instanceof RoutineInconnue) return reply.code(404).send({ error: error.message });
      throw error;
    }
    return { statut: execution.statut };
  });

  // Conversations du diagnostic en attente de Claude (un projet à la fois, comme l'Inbox).
  app.get('/api/runner/diagnostic/attentes', async (request, reply) => {
    if (!(await auth(request, reply))) return reply;
    return attentesClaude(db, google);
  });

  app.post<Route>('/api/runner/diagnostic/attentes/:id/demarrer', async (request, reply) => {
    if (!(await auth(request, reply))) return reply;
    const parsed = corps.safeParse(request.body);
    const instance = parsed.success ? await getInstanceBySlug(db, parsed.data.instance) : null;
    if (!instance) return reply.code(404).send({ error: 'Instance inconnue' });
    let pris;
    try {
      pris = await demarrerAttente(db, instance, request.params.id);
    } catch (error) {
      if (error instanceof ChatIndisponible) return reply.code(409).send({ error: error.message });
      throw error;
    }
    // Préparer un deck (recherche de marché, copie du modèle) prend bien plus qu'une réponse.
    const { id: tokenId, token } = await createToken(db, {
      nom: 'diagnostic-chat',
      portee: 'instance',
      instanceId: instance.id,
      expiresAt: new Date(Date.now() + (pris.demande ? UNE_HEURE : UN_QUART_HEURE)),
    });
    return { tokenId, token };
  });

  app.post<Route>('/api/runner/diagnostic/attentes/:id/fin', async (request, reply) => {
    if (!(await auth(request, reply))) return reply;
    const parsed = corps.safeParse(request.body);
    const instance = parsed.success ? await getInstanceBySlug(db, parsed.data.instance) : null;
    if (!parsed.success || !instance) return reply.code(404).send({ error: 'Instance inconnue' });
    if (parsed.data.tokenId) await revokeToken(db, parsed.data.tokenId);
    await finDeDemande(db, instance, request.params.id, parsed.data.erreur);
    return { ok: true };
  });

  // Add conversations of the Inbox waiting for Claude, with what was said so far.
  app.get('/api/runner/echanges', async (request, reply) => {
    if (!(await auth(request, reply))) return reply;
    const out = [];
    for (const instance of await listInstances(db)) {
      const rows = await withInstance(db, instance.id, (tx) =>
        tx
          .select()
          .from(echangesAjout)
          .where(
            and(
              eq(echangesAjout.instanceId, currentInstance),
              eq(echangesAjout.statut, 'attente_claude'),
            ),
          ),
      );
      for (const e of rows) {
        out.push({
          id: e.id,
          instance: instance.slug,
          nom: instance.nom,
          messages: e.messages,
          brouillon: e.brouillon,
        });
      }
    }
    return out;
  });

  // Campagnes de prospection dont Claude doit rédiger les brouillons.
  app.get('/api/runner/campagnes', async (request, reply) => {
    if (!(await auth(request, reply))) return reply;
    const out = [];
    for (const instance of await listInstances(db)) {
      const rows = await withInstance(db, instance.id, async (tx) => {
        await abandonnerCampagnes(tx);
        const attente = await campagnesEnAttente(tx);
        const nb = await tx
          .select({ campagneId: prospectionBrouillons.campagneId })
          .from(prospectionBrouillons)
          .where(
            and(
              eq(prospectionBrouillons.instanceId, currentInstance),
              eq(prospectionBrouillons.etat, 'a_rediger'),
            ),
          );
        return attente.map((c) => ({
          ...c,
          nbBrouillons: nb.filter((x) => x.campagneId === c.id).length,
        }));
      });
      for (const c of rows) out.push({ ...c, instance: instance.slug, nom: instance.nom });
    }
    return out;
  });

  app.post<Route>('/api/runner/campagnes/:id/demarrer', async (request, reply) => {
    if (!(await auth(request, reply))) return reply;
    const parsed = corps.safeParse(request.body);
    const instance = parsed.success ? await getInstanceBySlug(db, parsed.data.instance) : null;
    if (!instance) return reply.code(404).send({ error: 'Instance inconnue' });
    try {
      await withInstance(db, instance.id, (tx) => demarrerCampagne(tx, request.params.id));
    } catch (error) {
      if (error instanceof CampagneInvalide) return reply.code(409).send({ error: error.message });
      throw error;
    }
    const { id: tokenId, token } = await createToken(db, {
      nom: 'campagne-prospection',
      portee: 'instance',
      instanceId: instance.id,
      expiresAt: new Date(Date.now() + UN_QUART_HEURE),
    });
    return { tokenId, token };
  });

  app.post<Route>('/api/runner/campagnes/:id/fin', async (request, reply) => {
    if (!(await auth(request, reply))) return reply;
    const parsed = corps.safeParse(request.body);
    const instance = parsed.success ? await getInstanceBySlug(db, parsed.data.instance) : null;
    if (!parsed.success || !instance) return reply.code(404).send({ error: 'Instance inconnue' });
    if (parsed.data.tokenId) await revokeToken(db, parsed.data.tokenId);
    await withInstance(db, instance.id, (tx) =>
      finirCampagne(tx, request.params.id, parsed.data.erreur),
    );
    return { ok: true };
  });

  app.post<Route>('/api/runner/echanges/:id/demarrer', async (request, reply) => {
    if (!(await auth(request, reply))) return reply;
    const parsed = corps.safeParse(request.body);
    const instance = parsed.success ? await getInstanceBySlug(db, parsed.data.instance) : null;
    if (!instance) return reply.code(404).send({ error: 'Instance inconnue' });
    try {
      await withInstance(db, instance.id, (tx) => demarrerEchange(tx, request.params.id));
    } catch (error) {
      if (error instanceof EchangeRefuse || error instanceof EchangeInconnu) {
        return reply.code(409).send({ error: error.message });
      }
      throw error;
    }
    const { id: tokenId, token } = await createToken(db, {
      nom: 'ajout-inbox',
      portee: 'instance',
      instanceId: instance.id,
      expiresAt: new Date(Date.now() + UN_QUART_HEURE),
    });
    return { tokenId, token };
  });

  app.post<Route>('/api/runner/echanges/:id/fin', async (request, reply) => {
    if (!(await auth(request, reply))) return reply;
    const parsed = corps.safeParse(request.body);
    const instance = parsed.success ? await getInstanceBySlug(db, parsed.data.instance) : null;
    if (!parsed.success || !instance) return reply.code(404).send({ error: 'Instance inconnue' });
    if (parsed.data.tokenId) await revokeToken(db, parsed.data.tokenId);
    const echange = await withInstance(db, instance.id, (tx) =>
      finirEchange(
        tx,
        request.params.id,
        parsed.data.erreur ?? "Claude n'a pas répondu. Réécrivez votre message pour réessayer.",
      ),
    );
    return { statut: echange.statut };
  });
}
