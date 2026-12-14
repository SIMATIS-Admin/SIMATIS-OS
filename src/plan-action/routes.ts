import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Database } from '../db.js';
import { getInstanceBySlug } from '../instances/service.js';
import {
  ajouterElement,
  ElementIntrouvable,
  modifierElement,
  supprimerElement,
} from './elements.js';
import {
  ajouterQuestion,
  annulerDemande,
  appliquerMessage,
  ecarterMessage,
} from './conversation.js';
import { annulerBrouillon, demanderBrouillon } from './brouillon-demande.js';
import { importerAtelier } from './brouillon.js';
import { creerPlanFormel, plansCommerciauxDisponibles } from './copie.js';
import { decalerPlan } from './decalage.js';
import { creerPlanExemple } from './exemple.js';
import {
  copieSchema,
  creationPlanSchema,
  decalageSchema,
  estGenre,
  patchPlanSchema,
  versionSchema,
  brouillonSchema,
  appliquerSchema,
  questionSchema,
  revueCreation,
  revuePatch,
} from './saisie.js';
import {
  createPlan,
  deletePlan,
  EntrepriseIntrouvable,
  getPlanComplet,
  listPlans,
  listPlansDesMandats,
  PlanIndisponible,
  PlanIntrouvable,
  PlanInvalide,
  verifier,
  updatePlan,
} from './service.js';
import { listerHistorique } from './historique.js';
import {
  demanderDecisions,
  listerRevues,
  modifierRevue,
  preparerRevue,
  RevueIntrouvable,
  supprimerRevue,
} from './revues.js';
import { aujourdhuiParis, calculerSuivi } from './suivi.js';
import { tachesDuPlan } from './taches.js';
import {
  ajouterDateContrat,
  DateContratIntrouvable,
  listerDatesContrat,
  modifierDateContrat,
  supprimerDateContrat,
} from './contrat.js';
import {
  creerIndicateur,
  IndicateurIntrouvable,
  listerIndicateurs,
  modifierIndicateur,
  releverPlan,
  saisirReleve,
  supprimerIndicateur,
  supprimerReleve,
} from './indicateurs.js';
import { CATALOGUE } from './mesures-plan.js';
import {
  AccesIntrouvable,
  creerAcces,
  liaisonClient,
  listerAcces,
  publierInstance,
  renouvelerAcces,
  revoquerAcces,
} from './partage.js';
import { listerRetours } from './partage-retours.js';
import {
  fermerPartie,
  listerOuvertures,
  OuvertureIntrouvable,
  ouvrirPartie,
} from './ouvertures.js';
import { CIBLES_OUVERTURE, NIVEAUX_OUVERTURE } from './schema.js';
import type { Instance } from '../instances/schema.js';
import { canWriteReal } from '../propositions/service.js';
import { figerVersion, lireVersion, listerVersions } from './versions.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const erreur = (e: unknown, reply: FastifyReply) => {
  if (e instanceof PlanIndisponible) return reply.code(403).send({ error: e.message });
  if (
    e instanceof PlanIntrouvable ||
    e instanceof ElementIntrouvable ||
    e instanceof RevueIntrouvable ||
    e instanceof DateContratIntrouvable ||
    e instanceof IndicateurIntrouvable ||
    e instanceof AccesIntrouvable ||
    e instanceof OuvertureIntrouvable
  )
    return reply.code(404).send({ error: e.message });
  if (e instanceof PlanInvalide || e instanceof EntrepriseIntrouvable)
    return reply.code(400).send({ error: e.message });
  throw e;
};

// Mode dégradé : le site qui reçoit les pages des plans (absent = non configuré) et le verrou du serveur.
export type PartageDeps = {
  site: { url: string; token: string } | null;
  realWrites: boolean;
  fetch?: typeof fetch;
};

export function registerPlanActionRoutes(
  app: FastifyInstance,
  deps: { db: Database; partage?: PartageDeps },
): void {
  const { db } = deps;
  const partage: PartageDeps = deps.partage ?? { site: null, realWrites: false };
  type Rt = {
    Params: {
      slug: string;
      id: string;
      genre: string;
      elementId: string;
      numero: string;
      messageId: string;
      revueId: string;
      dateId: string;
      indId: string;
      periode: string;
      accesId: string;
      ouvertureId: string;
    };
    Body: unknown;
  };

  // Résout l'instance puis exécute l'action ; les refus du service deviennent des codes HTTP.
  const surInstance =
    (
      action: (
        instance: NonNullable<Awaited<ReturnType<typeof getInstanceBySlug>>>,
        request: FastifyRequest<Rt>,
        reply: FastifyReply,
      ) => unknown,
    ) =>
    async (request: FastifyRequest<Rt>, reply: FastifyReply) => {
      const instance = await getInstanceBySlug(db, request.params.slug);
      if (!instance) return reply.code(404).send({ error: 'Instance inconnue' });
      try {
        return await Promise.resolve(action(instance, request, reply));
      } catch (e) {
        return erreur(e, reply);
      }
    };

  const introuvable = (reply: FastifyReply, message: string) =>
    reply.code(404).send({ error: message });
  const invalide = (reply: FastifyReply, message?: string) =>
    reply.code(400).send({ error: message ?? 'Plan invalide' });

  app.get<Rt>(
    '/api/i/:slug/plans-action',
    surInstance((instance) => listPlans(db, instance)),
  );

  app.post<Rt>(
    '/api/i/:slug/plans-action',
    surInstance((instance, request, reply) => {
      const parsed = creationPlanSchema.safeParse(request.body);
      if (!parsed.success) return invalide(reply, parsed.error.issues[0]?.message);
      return createPlan(db, instance, parsed.data);
    }),
  );

  // Dans l'espace de Marc : les plans de ses mandats actifs, à ouvrir dans leur espace.
  app.get<Rt>(
    '/api/i/:slug/plans-action/mandats',
    surInstance((instance) => listPlansDesMandats(db, instance)),
  );

  // Un plan fictif pour essayer le module ; une seule route de plus que les plans eux-mêmes.
  app.post<Rt>(
    '/api/i/:slug/plans-action/exemple',
    surInstance((instance) => creerPlanExemple(db, instance)),
  );

  // Dans un mandat : les plans commerciaux envoyés à ce client, puis la copie en plan formel.
  app.get<Rt>(
    '/api/i/:slug/plans-action/commerciaux',
    surInstance((instance) => plansCommerciauxDisponibles(db, instance)),
  );

  app.post<Rt>(
    '/api/i/:slug/plans-action/depuis-commercial',
    surInstance((instance, request, reply) => {
      const parsed = copieSchema.safeParse(request.body);
      if (!parsed.success) return invalide(reply, 'Plan commercial invalide');
      return creerPlanFormel(db, instance, parsed.data);
    }),
  );

  app.get<Rt>(
    '/api/i/:slug/plans-action/:id',
    surInstance((instance, request, reply) =>
      UUID.test(request.params.id)
        ? getPlanComplet(db, instance, request.params.id)
        : introuvable(reply, "Plan d'action introuvable dans cet espace"),
    ),
  );

  app.patch<Rt>(
    '/api/i/:slug/plans-action/:id',
    surInstance((instance, request, reply) => {
      if (!UUID.test(request.params.id))
        return introuvable(reply, "Plan d'action introuvable dans cet espace");
      const parsed = patchPlanSchema.safeParse(request.body);
      if (!parsed.success) return invalide(reply, parsed.error.issues[0]?.message);
      return updatePlan(db, instance, request.params.id, parsed.data);
    }),
  );

  app.delete<Rt>(
    '/api/i/:slug/plans-action/:id',
    surInstance(async (instance, request, reply) => {
      if (!UUID.test(request.params.id))
        return introuvable(reply, "Plan d'action introuvable dans cet espace");
      await deletePlan(db, instance, request.params.id);
      return { ok: true };
    }),
  );

  // Changer le démarrage et décaler d'autant tout ce qui reste à faire.
  app.post<Rt>(
    '/api/i/:slug/plans-action/:id/decaler',
    surInstance((instance, request, reply) => {
      if (!UUID.test(request.params.id))
        return introuvable(reply, "Plan d'action introuvable dans cet espace");
      const parsed = decalageSchema.safeParse(request.body);
      if (!parsed.success) return invalide(reply, 'Date de démarrage invalide');
      return decalerPlan(db, instance, request.params.id, parsed.data.demarrage);
    }),
  );

  // Le suivi (retards, jalons, avancement) est calculé à la lecture, jamais stocké.
  app.get<Rt>(
    '/api/i/:slug/plans-action/:id/suivi',
    surInstance(async (instance, request, reply) =>
      UUID.test(request.params.id)
        ? calculerSuivi(await getPlanComplet(db, instance, request.params.id), aujourdhuiParis())
        : introuvable(reply, "Plan d'action introuvable dans cet espace"),
    ),
  );

  app.get<Rt>(
    '/api/i/:slug/plans-action/:id/historique',
    surInstance((instance, request, reply) =>
      UUID.test(request.params.id)
        ? listerHistorique(db, instance, request.params.id)
        : introuvable(reply, "Plan d'action introuvable dans cet espace"),
    ),
  );

  // Les tâches liées aux actions du plan (le lien se fait depuis le cockpit), par action.
  app.get<Rt>(
    '/api/i/:slug/plans-action/:id/taches',
    surInstance((instance, request, reply) =>
      UUID.test(request.params.id)
        ? tachesDuPlan(db, instance, request.params.id)
        : introuvable(reply, "Plan d'action introuvable dans cet espace"),
    ),
  );

  // Revues : préparer, écrire le compte rendu, demander les décisions à Claude, tenir.
  const sansRevue = (reply: FastifyReply) => introuvable(reply, 'Revue introuvable dans ce plan');
  app.get<Rt>(
    '/api/i/:slug/plans-action/:id/revues',
    surInstance((instance, request, reply) =>
      UUID.test(request.params.id)
        ? listerRevues(db, instance, request.params.id)
        : introuvable(reply, "Plan d'action introuvable dans cet espace"),
    ),
  );
  app.post<Rt>(
    '/api/i/:slug/plans-action/:id/revues',
    surInstance((instance, request, reply) => {
      if (!UUID.test(request.params.id))
        return introuvable(reply, "Plan d'action introuvable dans cet espace");
      const parsed = revueCreation.safeParse(request.body ?? {});
      if (!parsed.success) return invalide(reply, 'Revue invalide');
      return preparerRevue(db, instance, request.params.id, parsed.data);
    }),
  );
  app.patch<Rt>(
    '/api/i/:slug/plans-action/:id/revues/:revueId',
    surInstance((instance, request, reply) => {
      const { id, revueId } = request.params;
      if (!UUID.test(id)) return introuvable(reply, "Plan d'action introuvable dans cet espace");
      if (!UUID.test(revueId)) return sansRevue(reply);
      const parsed = revuePatch.safeParse(request.body ?? {});
      if (!parsed.success) return invalide(reply, 'Revue invalide');
      return modifierRevue(db, instance, id, revueId, parsed.data);
    }),
  );
  app.delete<Rt>(
    '/api/i/:slug/plans-action/:id/revues/:revueId',
    surInstance(async (instance, request, reply) => {
      const { id, revueId } = request.params;
      if (!UUID.test(id)) return introuvable(reply, "Plan d'action introuvable dans cet espace");
      if (!UUID.test(revueId)) return sansRevue(reply);
      await supprimerRevue(db, instance, id, revueId);
      return { ok: true };
    }),
  );
  app.post<Rt>(
    '/api/i/:slug/plans-action/:id/revues/:revueId/decisions',
    surInstance((instance, request, reply) => {
      const { id, revueId } = request.params;
      if (!UUID.test(id)) return introuvable(reply, "Plan d'action introuvable dans cet espace");
      if (!UUID.test(revueId)) return sansRevue(reply);
      return demanderDecisions(db, instance, id, revueId);
    }),
  );

  // Dates du contrat : une référence extérieure au plan, qui ne bouge pas avec lui.
  const planInconnu = (reply: FastifyReply) =>
    introuvable(reply, "Plan d'action introuvable dans cet espace");
  app.get<Rt>(
    '/api/i/:slug/plans-action/:id/contrat',
    surInstance((instance, request, reply) =>
      UUID.test(request.params.id)
        ? listerDatesContrat(db, instance, request.params.id)
        : planInconnu(reply),
    ),
  );
  app.post<Rt>(
    '/api/i/:slug/plans-action/:id/contrat',
    surInstance((instance, request, reply) =>
      UUID.test(request.params.id)
        ? ajouterDateContrat(db, instance, request.params.id, request.body ?? {})
        : planInconnu(reply),
    ),
  );
  app.patch<Rt>(
    '/api/i/:slug/plans-action/:id/contrat/:dateId',
    surInstance((instance, request, reply) => {
      const { id, dateId } = request.params;
      if (!UUID.test(id)) return planInconnu(reply);
      if (!UUID.test(dateId)) return introuvable(reply, 'Date du contrat introuvable dans ce plan');
      return modifierDateContrat(db, instance, id, dateId, request.body ?? {});
    }),
  );
  app.delete<Rt>(
    '/api/i/:slug/plans-action/:id/contrat/:dateId',
    surInstance(async (instance, request, reply) => {
      const { id, dateId } = request.params;
      if (!UUID.test(id)) return planInconnu(reply);
      if (!UUID.test(dateId)) return introuvable(reply, 'Date du contrat introuvable dans ce plan');
      await supprimerDateContrat(db, instance, id, dateId);
      return { ok: true };
    }),
  );

  // Indicateurs : mesures du catalogue relevées sur le CRM de l'espace, ou saisies à la main.
  const JOUR = /^\d{4}-\d{2}-\d{2}$/;
  const sansIndicateur = (reply: FastifyReply) =>
    introuvable(reply, 'Indicateur introuvable dans ce plan');
  // Mode dégradé : pages privées publiées sur le site pour les clients sans CRM branché.
  const modePartage = (instance: Parameters<typeof canWriteReal>[0], parRelais: boolean) =>
    !partage.site && !parRelais
      ? 'non_configure'
      : canWriteReal(instance, partage.realWrites)
        ? 'reel'
        : 'a_blanc';
  const lienPage = (jeton: string) =>
    partage.site ? `${partage.site.url.replace(/\/+$/, '')}/plan?t=${jeton}` : null;
  const etatPartage = async (instance: Instance, planId: string) => {
    const liaison = await liaisonClient(db, instance);
    return {
      mode: modePartage(instance, liaison !== null),
      // « relais » : le plan va dans le CRM du client relié ; « site » : pages à lien sur le site.
      canal: liaison ? ('relais' as const) : ('site' as const),
      connexion: liaison?.nom ?? null,
      acces: await listerAcces(db, instance, planId),
      retours: await listerRetours(db, instance, planId),
      // Ce que Marc a ouvert à des membres en plus de leur partie.
      ouvertures: await listerOuvertures(db, instance, planId),
    };
  };
  app.get<Rt>(
    '/api/i/:slug/plans-action/:id/partage',
    surInstance(async (instance, request, reply) => {
      if (!UUID.test(request.params.id)) return planInconnu(reply);
      await getPlanComplet(db, instance, request.params.id);
      return etatPartage(instance, request.params.id);
    }),
  );
  app.post<Rt>(
    '/api/i/:slug/plans-action/:id/partage',
    surInstance(async (instance, request, reply) => {
      if (!UUID.test(request.params.id)) return planInconnu(reply);
      const corps = request.body as { acteurId?: unknown; refClient?: unknown } | null;
      const acteurId = corps?.acteurId;
      if (typeof acteurId !== 'string' || !UUID.test(acteurId)) {
        return invalide(reply, 'Choisissez la personne du client.');
      }
      if (corps?.refClient !== undefined && typeof corps.refClient !== 'string') {
        return invalide(reply, 'Identifiant du client invalide.');
      }
      const a = await creerAcces(db, instance, request.params.id, {
        acteurId,
        ...(typeof corps?.refClient === 'string' ? { refClient: corps.refClient } : {}),
      });
      return { ...a, lien: a.jeton ? lienPage(a.jeton) : null };
    }),
  );
  app.post<Rt>(
    '/api/i/:slug/plans-action/:id/partage/ouvertures',
    surInstance(async (instance, request, reply) => {
      verifier(instance);
      if (!UUID.test(request.params.id)) return planInconnu(reply);
      const corps = request.body as {
        acteurId?: unknown;
        cible?: unknown;
        cibleId?: unknown;
        niveau?: unknown;
      } | null;
      if (typeof corps?.acteurId !== 'string' || !UUID.test(corps.acteurId)) {
        return invalide(reply, 'Choisissez la personne du client.');
      }
      if (typeof corps.cible !== 'string' || !CIBLES_OUVERTURE.some((c) => c === corps.cible)) {
        return invalide(reply, 'Choisissez la partie à ouvrir.');
      }
      if (
        corps.niveau !== undefined &&
        (typeof corps.niveau !== 'string' || !NIVEAUX_OUVERTURE.some((n) => n === corps.niveau))
      ) {
        return invalide(reply, 'Choisissez un niveau : aperçu ou détail.');
      }
      if (
        corps.cibleId !== undefined &&
        corps.cibleId !== null &&
        (typeof corps.cibleId !== 'string' || !UUID.test(corps.cibleId))
      ) {
        return invalide(reply, 'Partie inconnue.');
      }
      await ouvrirPartie(db, instance, request.params.id, {
        acteurId: corps.acteurId,
        cible: corps.cible as (typeof CIBLES_OUVERTURE)[number],
        cibleId: typeof corps.cibleId === 'string' ? corps.cibleId : null,
        ...(typeof corps.niveau === 'string'
          ? { niveau: corps.niveau as (typeof NIVEAUX_OUVERTURE)[number] }
          : {}),
      });
      return etatPartage(instance, request.params.id);
    }),
  );
  app.delete<Rt>(
    '/api/i/:slug/plans-action/:id/partage/ouvertures/:ouvertureId',
    surInstance(async (instance, request, reply) => {
      const { id, ouvertureId } = request.params;
      if (!UUID.test(id)) return planInconnu(reply);
      if (!UUID.test(ouvertureId)) return reply.code(404).send({ error: 'Partie introuvable' });
      await fermerPartie(db, instance, id, ouvertureId);
      return etatPartage(instance, id);
    }),
  );
  app.post<Rt>(
    '/api/i/:slug/plans-action/:id/partage/publier',
    surInstance(async (instance, request, reply) => {
      if (!UUID.test(request.params.id)) return planInconnu(reply);
      if (!partage.site && !(await liaisonClient(db, instance))) {
        return invalide(reply, "Le site n'est pas configuré (SITE_PLAN_TOKEN).");
      }
      await getPlanComplet(db, instance, request.params.id);
      await publierInstance(
        db,
        instance,
        {
          ...(partage.site ?? {}),
          realWrites: partage.realWrites,
          ...(partage.fetch ? { fetch: partage.fetch } : {}),
        },
        new Date(),
        (e) => app.log.warn({ err: e }, 'plan page publication failed'),
        request.params.id,
      );
      return etatPartage(instance, request.params.id);
    }),
  );
  app.post<Rt>(
    '/api/i/:slug/plans-action/:id/partage/:accesId/renouveler',
    surInstance(async (instance, request, reply) => {
      const { id, accesId } = request.params;
      if (!UUID.test(id)) return planInconnu(reply);
      if (!UUID.test(accesId)) return reply.code(404).send({ error: 'Accès introuvable' });
      const a = await renouvelerAcces(db, instance, id, accesId);
      return { ...a, lien: a.jeton ? lienPage(a.jeton) : null };
    }),
  );
  app.delete<Rt>(
    '/api/i/:slug/plans-action/:id/partage/:accesId',
    surInstance(async (instance, request, reply) => {
      const { id, accesId } = request.params;
      if (!UUID.test(id)) return planInconnu(reply);
      if (!UUID.test(accesId)) return reply.code(404).send({ error: 'Accès introuvable' });
      await revoquerAcces(db, instance, id, accesId);
      return { ok: true };
    }),
  );

  const catalogue = () =>
    Object.entries(CATALOGUE).map(([mesure, fiche]) => ({ mesure, ...fiche }));
  app.get<Rt>(
    '/api/i/:slug/plans-action/:id/indicateurs',
    surInstance(async (instance, request, reply) => {
      if (!UUID.test(request.params.id)) return planInconnu(reply);
      return {
        catalogue: catalogue(),
        indicateurs: await listerIndicateurs(db, instance, request.params.id),
      };
    }),
  );
  app.post<Rt>(
    '/api/i/:slug/plans-action/:id/indicateurs',
    surInstance((instance, request, reply) =>
      UUID.test(request.params.id)
        ? creerIndicateur(db, instance, request.params.id, request.body ?? {})
        : planInconnu(reply),
    ),
  );
  app.post<Rt>(
    '/api/i/:slug/plans-action/:id/indicateurs/relever',
    surInstance(async (instance, request, reply) => {
      if (!UUID.test(request.params.id)) return planInconnu(reply);
      await releverPlan(db, instance, request.params.id);
      return {
        catalogue: catalogue(),
        indicateurs: await listerIndicateurs(db, instance, request.params.id),
      };
    }),
  );
  app.patch<Rt>(
    '/api/i/:slug/plans-action/:id/indicateurs/:indId',
    surInstance((instance, request, reply) => {
      const { id, indId } = request.params;
      if (!UUID.test(id)) return planInconnu(reply);
      if (!UUID.test(indId)) return sansIndicateur(reply);
      return modifierIndicateur(db, instance, id, indId, request.body ?? {});
    }),
  );
  app.delete<Rt>(
    '/api/i/:slug/plans-action/:id/indicateurs/:indId',
    surInstance(async (instance, request, reply) => {
      const { id, indId } = request.params;
      if (!UUID.test(id)) return planInconnu(reply);
      if (!UUID.test(indId)) return sansIndicateur(reply);
      await supprimerIndicateur(db, instance, id, indId);
      return { ok: true };
    }),
  );
  app.post<Rt>(
    '/api/i/:slug/plans-action/:id/indicateurs/:indId/releves',
    surInstance((instance, request, reply) => {
      const { id, indId } = request.params;
      if (!UUID.test(id)) return planInconnu(reply);
      if (!UUID.test(indId)) return sansIndicateur(reply);
      return saisirReleve(db, instance, id, indId, request.body ?? {});
    }),
  );
  app.delete<Rt>(
    '/api/i/:slug/plans-action/:id/indicateurs/:indId/releves/:periode',
    surInstance(async (instance, request, reply) => {
      const { id, indId, periode } = request.params;
      if (!UUID.test(id)) return planInconnu(reply);
      if (!UUID.test(indId)) return sansIndicateur(reply);
      if (!JOUR.test(periode)) return introuvable(reply, 'Relevé introuvable pour cette période');
      await supprimerReleve(db, instance, id, indId, periode);
      return { ok: true };
    }),
  );

  // Versions figées du plan : la dernière est la référence.
  app.get<Rt>(
    '/api/i/:slug/plans-action/:id/versions',
    surInstance((instance, request, reply) =>
      UUID.test(request.params.id)
        ? listerVersions(db, instance, request.params.id)
        : introuvable(reply, "Plan d'action introuvable dans cet espace"),
    ),
  );

  app.get<Rt>(
    '/api/i/:slug/plans-action/:id/versions/:numero',
    surInstance((instance, request, reply) => {
      const numero = Number(request.params.numero);
      if (!UUID.test(request.params.id) || !Number.isInteger(numero) || numero < 1)
        return introuvable(reply, 'Version introuvable dans ce plan');
      return lireVersion(db, instance, request.params.id, numero);
    }),
  );

  app.post<Rt>(
    '/api/i/:slug/plans-action/:id/versions',
    surInstance((instance, request, reply) => {
      if (!UUID.test(request.params.id))
        return introuvable(reply, "Plan d'action introuvable dans cet espace");
      const parsed = versionSchema.safeParse(request.body ?? {});
      if (!parsed.success) return invalide(reply, parsed.error.issues[0]?.message);
      return figerVersion(db, instance, request.params.id, parsed.data.libelle);
    }),
  );

  // Premier jet : repris de l'export de l'atelier, ou demandé à Claude (l'exécuteur le rédige).
  app.post<Rt>(
    '/api/i/:slug/plans-action/:id/import-atelier',
    surInstance(async (instance, request, reply) => {
      if (!UUID.test(request.params.id))
        return introuvable(reply, "Plan d'action introuvable dans cet espace");
      await importerAtelier(db, instance, request.params.id, request.body);
      return { ok: true };
    }),
  );

  app.post<Rt>(
    '/api/i/:slug/plans-action/:id/brouillon',
    surInstance((instance, request, reply) => {
      if (!UUID.test(request.params.id))
        return introuvable(reply, "Plan d'action introuvable dans cet espace");
      const parsed = brouillonSchema.safeParse(request.body ?? {});
      if (!parsed.success) return invalide(reply, parsed.error.issues[0]?.message);
      return demanderBrouillon(db, instance, request.params.id, parsed.data);
    }),
  );

  app.delete<Rt>(
    '/api/i/:slug/plans-action/:id/brouillon',
    surInstance((instance, request, reply) => {
      if (!UUID.test(request.params.id))
        return introuvable(reply, "Plan d'action introuvable dans cet espace");
      return annulerBrouillon(db, instance, request.params.id);
    }),
  );

  // Conversation de modification : Marc demande, Claude propose, Marc applique ou écarte.
  const sansPlan = (reply: FastifyReply) =>
    introuvable(reply, "Plan d'action introuvable dans cet espace");
  app.post<Rt>(
    '/api/i/:slug/plans-action/:id/conversation',
    surInstance((instance, request, reply) => {
      if (!UUID.test(request.params.id)) return sansPlan(reply);
      const parsed = questionSchema.safeParse(request.body ?? {});
      if (!parsed.success) return invalide(reply, parsed.error.issues[0]?.message);
      return ajouterQuestion(db, instance, request.params.id, parsed.data.texte);
    }),
  );
  app.delete<Rt>(
    '/api/i/:slug/plans-action/:id/conversation',
    surInstance((instance, request, reply) => {
      if (!UUID.test(request.params.id)) return sansPlan(reply);
      return annulerDemande(db, instance, request.params.id);
    }),
  );
  app.post<Rt>(
    '/api/i/:slug/plans-action/:id/conversation/:messageId/appliquer',
    surInstance((instance, request, reply) => {
      const { id, messageId } = request.params;
      if (!UUID.test(id) || !UUID.test(messageId)) return sansPlan(reply);
      const parsed = appliquerSchema.safeParse(request.body ?? {});
      if (!parsed.success) return invalide(reply, parsed.error.issues[0]?.message);
      return appliquerMessage(db, instance, id, messageId, parsed.data.indices);
    }),
  );
  app.post<Rt>(
    '/api/i/:slug/plans-action/:id/conversation/:messageId/ecarter',
    surInstance((instance, request, reply) => {
      const { id, messageId } = request.params;
      if (!UUID.test(id) || !UUID.test(messageId)) return sansPlan(reply);
      return ecarterMessage(db, instance, id, messageId);
    }),
  );

  // Éléments du plan (phases, acteurs, chantiers, actions, responsabilités, jalons).
  app.post<Rt>(
    '/api/i/:slug/plans-action/:id/:genre',
    surInstance((instance, request, reply) => {
      const { id, genre } = request.params;
      if (!UUID.test(id)) return introuvable(reply, "Plan d'action introuvable dans cet espace");
      if (!estGenre(genre)) return introuvable(reply, 'Genre inconnu');
      return ajouterElement(db, instance, id, genre, request.body);
    }),
  );

  app.patch<Rt>(
    '/api/i/:slug/plans-action/:id/:genre/:elementId',
    surInstance((instance, request, reply) => {
      const { id, genre, elementId } = request.params;
      if (!UUID.test(id)) return introuvable(reply, "Plan d'action introuvable dans cet espace");
      if (!estGenre(genre)) return introuvable(reply, 'Genre inconnu');
      if (!UUID.test(elementId)) return introuvable(reply, 'Élément introuvable dans ce plan');
      return modifierElement(db, instance, id, genre, elementId, request.body);
    }),
  );

  app.delete<Rt>(
    '/api/i/:slug/plans-action/:id/:genre/:elementId',
    surInstance(async (instance, request, reply) => {
      const { id, genre, elementId } = request.params;
      if (!UUID.test(id)) return introuvable(reply, "Plan d'action introuvable dans cet espace");
      if (!estGenre(genre)) return introuvable(reply, 'Genre inconnu');
      if (!UUID.test(elementId)) return introuvable(reply, 'Élément introuvable dans ce plan');
      await supprimerElement(db, instance, id, genre, elementId);
      return { ok: true };
    }),
  );
}
