import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { FetchLike } from '../connecteurs/google/oauth.js';
import type { ConnexionDeps } from '../connexions/service.js';
import type { Database } from '../db.js';
import type { Instance } from '../instances/schema.js';
import { getInstanceBySlug, perimetre } from '../instances/service.js';
import { jourDe } from '../pilotage/realisees.js';
import { annulerAnciennes, deciderAnciennes, tachesAnciennes } from './anciennes-service.js';
import { cockpitDuClient, reporterChezLeClient } from './client.js';
import { brouillonMission, confierMission, missionsDuPerimetre } from './mission.js';
import { ETAPES_OBJECTIF, SOURCE_TAUX_MAX } from './objectif.js';
import {
  annulerSemaine,
  changerSemaine,
  semaineAValider,
  semaineDuCockpit,
  validerSemaine,
} from './semaine-service.js';
import {
  annulerReport,
  changerDuree,
  changerTaches,
  choisirMandat,
  CLES_SEANCE,
  CockpitRefuse,
  ecrireNomsAgenda,
  ecrireObjectif,
  jourDuCockpit,
  lireObjectif,
  marquerSeance,
  mettreEnCours,
  rendreDates,
  reorganiser,
  reporterTaches,
  type CockpitDeps,
} from './service.js';

// Un mois 13 ou un jour 32 donne une date invalide : `toISOString` lèverait une erreur (500).
const jourValide = (v: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T12:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(v);
};
const zJour = z.string().refine(jourValide, 'Date attendue au format AAAA-MM-JJ');
const zHeure = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Heure attendue au format HH:MM');
const zMontant = z.number().int().min(0);

const objectifSchema = z
  .object({
    mensuel: zMontant,
    // Vide tant que le pilote n'a pas fixé de date : le rythme dit alors ce qui manque.
    dateCible: z.union([z.literal(''), zJour]),
    dureeMoyenneMois: z.number().int().min(0).max(240),
    panierDefaut: zMontant,
    taux: z
      .array(
        z
          .object({
            de: z.enum(ETAPES_OBJECTIF),
            valeur: z.number().min(0).max(1),
            origine: z.enum(['estime', 'saisi']),
            source: z.string().max(SOURCE_TAUX_MAX).optional(),
          })
          .strict(),
      )
      .max(ETAPES_OBJECTIF.length)
      .refine((t) => new Set(t.map((x) => x.de)).size === t.length, 'Un taux par étape'),
    etapes: z.object({ rdv: z.string().nullable(), proposition: z.string().nullable() }).strict(),
    tempsUnitaire: z
      .object({
        mail: z.number().positive().max(240),
        demande: z.number().positive().max(240),
        publication: z.number().positive().max(240),
      })
      .strict(),
    heures: z
      .object({ debut: zHeure, fin: zHeure })
      .strict()
      .refine((h) => h.debut < h.fin, 'La fin de journée doit suivre le début'),
    exceptionnels: z
      .array(
        z
          .object({
            mois: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Mois attendu au format AAAA-MM'),
            montant: zMontant,
            libelle: z.string().max(200),
          })
          .strict(),
      )
      .max(200),
  })
  .strict();

const jourSchema = z.object({ jour: zJour });
const estLundi = (v: string) => jourValide(v) && new Date(`${v}T12:00:00Z`).getUTCDay() === 1;
const zLundi = z.string().refine(estLundi, 'Un lundi est attendu, au format AAAA-MM-JJ');
const zIdSemaine = z.string().max(120);
const zMinutes = z.number().int().min(5).max(480);
const validationSchema = z.object({
  lundi: zLundi,
  taches: z
    .array(z.object({ id: zIdSemaine, jour: zJour.nullable(), minutes: zMinutes.optional() }))
    .max(500),
});
const changementSchema = z
  .object({
    lundi: zLundi,
    id: zIdSemaine,
    jour: zJour.nullable().optional(),
    minutes: zMinutes.optional(),
  })
  .refine(
    (c) => c.jour !== undefined || c.minutes !== undefined,
    'Un jour ou une durée est attendu',
  );
const mandatSchema = z.object({ jour: zJour, slug: z.string().max(80).nullable() });
const zTache = z.object({ slug: z.string().max(80), id: z.uuid() });
const reportSchema = z.object({ jour: zJour, taches: z.array(zTache).min(1).max(500) });
const zAvant = z
  .array(
    zTache.extend({ echeance: z.iso.datetime({ offset: true }).nullable(), choisie: z.boolean() }),
  )
  .min(1)
  .max(500);
const annulationSchema = z.object({ jour: zJour, taches: zAvant });
const annulationSemaineSchema = z.object({ lundi: zLundi, taches: zAvant });
const decisionSchema = z.discriminatedUnion('decision', [
  z.object({ decision: z.enum(['campagne', 'etaler']) }),
  z.object({ decision: z.enum(['garder', 'cote']), tache: zTache }),
]);
const enCoursSchema = z.object({ jour: zJour, id: z.string().max(200).nullable() });
const dureeSchema = zTache.extend({ jour: zJour, minutes: z.number().int().min(5).max(480) });
const seanceSchema = z.object({ jour: zJour, fait: z.boolean() });
const brouillonSchema = z.object({ espace: z.string().max(80), tache: z.uuid() });
const missionSchema = z.object({
  espace: z.string().max(80),
  tacheId: z.uuid(),
  partenaireId: z.uuid(),
  titre: z.string().trim().min(1).max(200),
  consigne: z.string().trim().min(1).max(10_000),
});
const nomsSchema = z.object({
  noms: z.array(z.object({ slug: z.string().max(80), nom: z.string().max(120) })).max(200),
});

export function registerCockpitRoutes(
  app: FastifyInstance,
  deps: {
    db: Database;
    connexionDeps: ConnexionDeps;
    googleFetch?: FetchLike | undefined;
    prenom?: string | undefined;
    // Horloge injectable : les tests fixent « maintenant » (placement, réorganisation).
    maintenant?: () => Date;
  },
): void {
  const { db } = deps;
  const horloge = deps.maintenant ?? (() => new Date());
  const cockpitDeps: CockpitDeps = {
    ...deps.connexionDeps,
    ...(deps.googleFetch ? { fetch: deps.googleFetch } : {}),
    ...(deps.prenom ? { prenom: deps.prenom } : {}),
  };
  type Rt = {
    Params: { slug: string; cle: string };
    Querystring: { jour?: string; lundi?: string; espace?: string; tache?: string };
    Body: unknown;
  };

  // Le cockpit du jour est celui de Mon activité : un mandat ou une démo n'a pas ces routes.
  const surPropre =
    (action: (instance: Instance, request: FastifyRequest<Rt>, reply: FastifyReply) => unknown) =>
    async (request: FastifyRequest<Rt>, reply: FastifyReply) => {
      const instance = await getInstanceBySlug(db, request.params.slug);
      if (instance?.type !== 'propre') return reply.code(404).send({ error: 'Instance inconnue' });
      try {
        return await Promise.resolve(action(instance, request, reply));
      } catch (e) {
        if (e instanceof CockpitRefuse) return reply.code(400).send({ error: e.message });
        throw e;
      }
    };
  // Chaque réponse du jour dit aussi si une semaine attend sa validation (l'écran le rappelle) et
  // où en sont les missions confiées aux équipes des clients.
  const avecSemaine = async (instance: Instance, jour: string, lecture: Promise<object>) => ({
    ...(await lecture),
    semaineAValider: await semaineAValider(db, instance, jour),
    missions: await missionsDuPerimetre(db, await perimetre(db, instance), horloge()),
  });
  const invalide = (reply: FastifyReply, message?: string) =>
    reply.code(400).send({ error: message ?? 'Demande invalide' });

  app.get<Rt>(
    '/api/i/:slug/cockpit/jour',
    surPropre((instance, request, reply) => {
      const maintenant = horloge();
      const jour = request.query.jour ?? jourDe(maintenant);
      if (!jourValide(jour)) return invalide(reply, 'Date attendue au format AAAA-MM-JJ');
      return avecSemaine(
        instance,
        jour,
        jourDuCockpit(db, instance, cockpitDeps, jour, maintenant),
      );
    }),
  );

  app.post<Rt>(
    '/api/i/:slug/cockpit/jour/mandat',
    surPropre((instance, request, reply) => {
      const p = mandatSchema.safeParse(request.body);
      if (!p.success) return invalide(reply, p.error.issues[0]?.message);
      return avecSemaine(
        instance,
        p.data.jour,
        choisirMandat(db, instance, cockpitDeps, p.data.jour, p.data.slug, horloge()),
      );
    }),
  );

  app.post<Rt>(
    '/api/i/:slug/cockpit/jour/reorganiser',
    surPropre((instance, request, reply) => {
      const p = jourSchema.safeParse(request.body);
      if (!p.success) return invalide(reply, p.error.issues[0]?.message);
      return avecSemaine(
        instance,
        p.data.jour,
        reorganiser(db, instance, cockpitDeps, p.data.jour, horloge()),
      );
    }),
  );

  app.post<Rt>(
    '/api/i/:slug/cockpit/jour/reporter',
    surPropre((instance, request, reply) => {
      const p = reportSchema.safeParse(request.body);
      if (!p.success) return invalide(reply, p.error.issues[0]?.message);
      return avecSemaine(
        instance,
        p.data.jour,
        reporterTaches(db, instance, cockpitDeps, p.data, horloge()),
      );
    }),
  );

  app.post<Rt>(
    '/api/i/:slug/cockpit/jour/reporter/annuler',
    surPropre((instance, request, reply) => {
      const p = annulationSchema.safeParse(request.body);
      if (!p.success) return invalide(reply, p.error.issues[0]?.message);
      return avecSemaine(
        instance,
        p.data.jour,
        annulerReport(db, instance, cockpitDeps, p.data, horloge()),
      );
    }),
  );

  // Le Cockpit d'un client. Ses gestes ne changent que l'OS, et que cet espace.
  const surClient =
    (action: (instance: Instance, request: FastifyRequest<Rt>, reply: FastifyReply) => unknown) =>
    async (request: FastifyRequest<Rt>, reply: FastifyReply) => {
      const instance = await getInstanceBySlug(db, request.params.slug);
      if (!instance || instance.type === 'propre')
        return reply.code(404).send({ error: 'Instance inconnue' });
      try {
        return await Promise.resolve(action(instance, request, reply));
      } catch (e) {
        if (e instanceof CockpitRefuse) return reply.code(400).send({ error: e.message });
        throw e;
      }
    };
  const fait = async (ecriture: Promise<void>) => {
    await ecriture;
    return { ok: true };
  };
  app.get<Rt>(
    '/api/i/:slug/cockpit/client',
    surClient((client) => cockpitDuClient(db, client, cockpitDeps, horloge())),
  );
  app.post<Rt>(
    '/api/i/:slug/cockpit/client/reporter',
    surClient((client, request, reply) => {
      const p = z
        .object({ au: zJour, taches: z.array(z.uuid()).min(1).max(500) })
        .safeParse(request.body);
      if (!p.success) return invalide(reply, p.error.issues[0]?.message);
      return fait(reporterChezLeClient(db, client, cockpitDeps, p.data));
    }),
  );
  app.post<Rt>(
    '/api/i/:slug/cockpit/client/reporter/annuler',
    surClient((client, request, reply) => {
      const p = z.object({ taches: zAvant }).safeParse(request.body);
      if (!p.success) return invalide(reply, p.error.issues[0]?.message);
      return fait(rendreDates(db, client, cockpitDeps, p.data.taches));
    }),
  );
  app.post<Rt>(
    '/api/i/:slug/cockpit/client/duree',
    surClient((client, request, reply) => {
      const p = z.object({ id: z.uuid(), minutes: zMinutes }).safeParse(request.body);
      if (!p.success) return invalide(reply, p.error.issues[0]?.message);
      const { id, minutes } = p.data;
      return fait(
        changerTaches(db, client, cockpitDeps, [
          { slug: client.slug, id, patch: { dureeMinutes: minutes } },
        ]),
      );
    }),
  );

  // Les tâches anciennes, triées en une fois.
  app.get<Rt>(
    '/api/i/:slug/cockpit/anciennes',
    surPropre((instance) => tachesAnciennes(db, instance, cockpitDeps, horloge())),
  );

  app.post<Rt>(
    '/api/i/:slug/cockpit/anciennes',
    surPropre((instance, request, reply) => {
      const p = decisionSchema.safeParse(request.body);
      if (!p.success) return invalide(reply, p.error.issues[0]?.message);
      return deciderAnciennes(db, instance, cockpitDeps, p.data, horloge());
    }),
  );

  app.post<Rt>(
    '/api/i/:slug/cockpit/anciennes/annuler',
    surPropre((instance, request, reply) => {
      const p = z.object({ taches: zAvant }).safeParse(request.body);
      if (!p.success) return invalide(reply, p.error.issues[0]?.message);
      return annulerAnciennes(db, instance, cockpitDeps, p.data.taches, horloge());
    }),
  );

  app.post<Rt>(
    '/api/i/:slug/cockpit/jour/en-cours',
    surPropre((instance, request, reply) => {
      const p = enCoursSchema.safeParse(request.body);
      if (!p.success) return invalide(reply, p.error.issues[0]?.message);
      return avecSemaine(
        instance,
        p.data.jour,
        mettreEnCours(db, instance, cockpitDeps, p.data, horloge()),
      );
    }),
  );

  app.post<Rt>(
    '/api/i/:slug/cockpit/jour/duree',
    surPropre((instance, request, reply) => {
      const p = dureeSchema.safeParse(request.body);
      if (!p.success) return invalide(reply, p.error.issues[0]?.message);
      return avecSemaine(
        instance,
        p.data.jour,
        changerDuree(db, instance, cockpitDeps, p.data, horloge()),
      );
    }),
  );

  // Le texte de départ de la mission et les partenaires du mandat, pour la fenêtre « Confier la mission ».
  app.get<Rt>(
    '/api/i/:slug/cockpit/mission',
    surPropre((instance, request, reply) => {
      const p = brouillonSchema.safeParse(request.query);
      if (!p.success) return invalide(reply, p.error.issues[0]?.message);
      return brouillonMission(db, instance, p.data.espace, p.data.tache, horloge());
    }),
  );

  app.post<Rt>(
    '/api/i/:slug/cockpit/mission',
    surPropre((instance, request, reply) => {
      const p = missionSchema.safeParse(request.body);
      if (!p.success) return invalide(reply, p.error.issues[0]?.message);
      const { espace, ...mission } = p.data;
      return confierMission(db, instance, cockpitDeps, { slug: espace, ...mission }, horloge());
    }),
  );

  app.post<Rt>(
    '/api/i/:slug/cockpit/jour/seances/:cle/fait',
    surPropre((instance, request, reply) => {
      const cle = CLES_SEANCE.find((c) => c === request.params.cle);
      if (!cle) return invalide(reply, 'Séance inconnue');
      const p = seanceSchema.safeParse(request.body);
      if (!p.success) return invalide(reply, p.error.issues[0]?.message);
      return marquerSeance(db, instance, p.data.jour, cle, p.data.fait, horloge());
    }),
  );

  // La semaine : proposée tant qu'elle n'est pas validée, sans lundi celle du prochain jour travaillé.
  app.get<Rt>(
    '/api/i/:slug/cockpit/semaine',
    surPropre((instance, request, reply) => {
      const { lundi } = request.query;
      if (lundi !== undefined && !estLundi(lundi))
        return invalide(reply, 'Un lundi est attendu, au format AAAA-MM-JJ');
      return semaineDuCockpit(db, instance, cockpitDeps, lundi, horloge());
    }),
  );

  app.post<Rt>(
    '/api/i/:slug/cockpit/semaine/valider',
    surPropre((instance, request, reply) => {
      const p = validationSchema.safeParse(request.body);
      if (!p.success) return invalide(reply, p.error.issues[0]?.message);
      return validerSemaine(db, instance, cockpitDeps, p.data.lundi, p.data.taches, horloge());
    }),
  );

  // Une fois la semaine validée, chaque déplacement s'écrit tout de suite, et s'annule.
  app.post<Rt>(
    '/api/i/:slug/cockpit/semaine/changer',
    surPropre((instance, request, reply) => {
      const p = changementSchema.safeParse(request.body);
      if (!p.success) return invalide(reply, p.error.issues[0]?.message);
      return changerSemaine(db, instance, cockpitDeps, p.data, horloge());
    }),
  );

  app.post<Rt>(
    '/api/i/:slug/cockpit/semaine/annuler',
    surPropre((instance, request, reply) => {
      const p = annulationSemaineSchema.safeParse(request.body);
      if (!p.success) return invalide(reply, p.error.issues[0]?.message);
      return annulerSemaine(db, instance, cockpitDeps, p.data, horloge());
    }),
  );

  app.get<Rt>(
    '/api/i/:slug/cockpit/objectif',
    surPropre((instance) => lireObjectif(instance)),
  );

  app.put<Rt>(
    '/api/i/:slug/cockpit/objectif',
    surPropre((instance, request, reply) => {
      const p = objectifSchema.safeParse(request.body);
      if (!p.success) return invalide(reply, p.error.issues[0]?.message);
      return ecrireObjectif(db, instance, p.data);
    }),
  );

  app.put<Rt>(
    '/api/i/:slug/cockpit/noms-agenda',
    surPropre((instance, request, reply) => {
      const p = nomsSchema.safeParse(request.body);
      if (!p.success) return invalide(reply, p.error.issues[0]?.message);
      return ecrireNomsAgenda(db, instance, p.data.noms);
    }),
  );
}
