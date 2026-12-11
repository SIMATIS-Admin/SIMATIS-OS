import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import { FichierIllisible, lireFichier, type Feuille } from '../base-vivante/lecture.js';
import type { Database } from '../db.js';
import { withInstance } from '../db/context.js';
import { getInstanceBySlug, SLUG } from '../instances/service.js';
import { logEvent } from '../journal/service.js';
import { analyserImport, validerImport } from './import.js';
import { ImportInvalide } from './import-pennylane.js';
import {
  archiverMouvement,
  comptabiliserMouvement,
  creerMouvement,
  mouvementSchema,
  suiviCca,
} from './cca.js';
import {
  emettreFacture,
  emettreSchema,
  encaisserFacture,
  encaisserSchema,
  FactureIntrouvable,
  FactureInvalide,
  lireFacturesEmises,
} from './factures-emission.js';
import { facturesParMandat } from './factures.js';
import { delaiMandatSchema, ecrireDelaiMandat, lireDelaisMandats } from './mandats.js';
import {
  aboSchema,
  archiverLieu,
  archiverTrajet,
  avancerMois,
  avancerSchema,
  baremeSchema,
  creerBareme,
  creerLieu,
  creerTrajet,
  creerVehicule,
  etatIkMois,
  exporterCsv,
  IkIntrouvable,
  IkInvalide,
  lieuSchema,
  lireConfigIk,
  modifierTrajet,
  moisIk,
  poserAbonnement,
  trajetPatchSchema,
  trajetSchema,
  validerBareme,
  vehiculeSchema,
} from './ik.js';
import { saisirTva, suiviTva, tvaSaisieSchema } from './tva.js';
import {
  ecrirePlan,
  ecrireReglages,
  lireReglages,
  projeter,
  ReglagesInvalides,
  reglagesSchema,
} from './tresorerie.js';
import { type Hypothese } from './pipe.js';
import { ajustementSchema, planSchema } from './plan.js';
import {
  calculerCascade,
  calculerPlacements,
  calculerProjection,
  lirePlanComplet,
} from './plan-service.js';
import { remunerationSchema } from './remuneration.js';
import {
  archiverRevenu,
  creerRevenu,
  lireRevenu,
  modifierOccurrenceRevenu,
  modifierRevenu,
  occurrenceRevenuSchema,
  refacturationsDeDepense,
  refacturationsParEcheance,
  reinitialiserOccurrenceRevenu,
  facturesAEmettre,
  RevenuIntrouvable,
  RevenuInvalide,
  revenuPatchSchema,
  revenuSchema,
  revenusDuMois,
} from './revenus.js';
import {
  archiverDepense,
  lireDepense,
  creerDepense,
  DepenseIntrouvable,
  DepenseInvalide,
  depensePatchSchema,
  depenseSchema,
  modifierOccurrence,
  modifierSerie,
  occurrenceSchema,
  occurrencesDepenses,
  reinitialiserOccurrence,
  syntheseDepenses,
} from './service.js';

export const MODULE_GESTION = 'gestion';

const moisSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
const jourSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

// Gestion est réservée à « Mon activité » : instance de type `propre` avec le module activé.
export function registerGestionRoutes(app: FastifyInstance, deps: { db: Database }): void {
  const { db } = deps;

  async function dansGestion<T>(
    slug: string,
    reply: FastifyReply,
    fn: (
      tx: Parameters<Parameters<typeof withInstance<T>>[2]>[0],
      instanceId: string,
    ) => Promise<T>,
  ) {
    const instance = await getInstanceBySlug(db, slug);
    if (!instance) return reply.code(404).send({ error: 'Instance inconnue' });
    if (instance.type !== 'propre' || !(instance.config.modules ?? []).includes(MODULE_GESTION))
      return reply.code(403).send({ error: "Gestion n'est pas activée dans cet espace." });
    try {
      return await withInstance(db, instance.id, (tx) => fn(tx, instance.id));
    } catch (e) {
      if (e instanceof DepenseIntrouvable) return reply.code(404).send({ error: e.message });
      if (e instanceof ReglagesInvalides) return reply.code(400).send({ error: e.message });
      if (e instanceof RevenuIntrouvable) return reply.code(404).send({ error: e.message });
      if (e instanceof RevenuInvalide) return reply.code(400).send({ error: e.message });
      if (e instanceof IkIntrouvable) return reply.code(404).send({ error: e.message });
      if (e instanceof IkInvalide) return reply.code(400).send({ error: e.message });
      if (e instanceof DepenseInvalide) return reply.code(400).send({ error: e.message });
      if (e instanceof FactureIntrouvable) return reply.code(404).send({ error: e.message });
      if (e instanceof FactureInvalide) return reply.code(400).send({ error: e.message });
      if (e instanceof ImportInvalide || e instanceof FichierIllisible)
        return reply.code(400).send({ error: e.message });
      throw e;
    }
  }
  const invalide = (reply: FastifyReply) => reply.code(400).send({ error: 'Requête invalide' });

  app.get<{ Params: { slug: string }; Querystring: { mois?: string } }>(
    '/api/i/:slug/gestion/depenses',
    async (request, reply) => {
      const mois = moisSchema.safeParse(request.query.mois);
      if (!mois.success) return invalide(reply);
      return dansGestion(request.params.slug, reply, async (tx) => {
        const de = `${mois.data}-01`;
        const a = `${mois.data}-31`;
        const refac = await refacturationsParEcheance(tx, de, a);
        return {
          synthese: await syntheseDepenses(tx, mois.data),
          // Refacturable = prévu à refacturer ; refacturé = réellement facturé ou encaissé (recette distincte).
          occurrences: (await occurrencesDepenses(tx, de, a)).map((o) => ({
            ...o,
            refacturablePrevuCents: refac.get(o.cle)?.prevuCents ?? 0,
            refactureCents: refac.get(o.cle)?.factureCents ?? 0,
          })),
        };
      });
    },
  );

  app.post<{ Params: { slug: string } }>(
    '/api/i/:slug/gestion/depenses',
    async (request, reply) => {
      const parsed = depenseSchema.safeParse(request.body);
      if (!parsed.success) return invalide(reply);
      const r = await dansGestion(request.params.slug, reply, async (tx, instanceId) => {
        const d = await creerDepense(tx, instanceId, parsed.data);
        await logEvent(tx, {
          acteur: 'pilote',
          action: 'Dépense Gestion créée',
          niveau: 'L2',
          details: { depenseId: d.id },
        });
        return d;
      });
      return reply.sent ? r : reply.code(201).send(r);
    },
  );

  app.get<{ Params: { slug: string; id: string } }>(
    '/api/i/:slug/gestion/depenses/:id',
    async (request, reply) => {
      if (!z.uuid().safeParse(request.params.id).success) return invalide(reply);
      return dansGestion(request.params.slug, reply, async (tx) => ({
        ...(await lireDepense(tx, request.params.id)),
        refacturations: (await refacturationsDeDepense(tx, request.params.id)).map((r) => ({
          id: r.id,
          mandat: r.mandat,
          montantHtCents: r.montantHtCents,
        })),
      }));
    },
  );

  app.patch<{ Params: { slug: string; id: string } }>(
    '/api/i/:slug/gestion/depenses/:id',
    async (request, reply) => {
      const parsed = depensePatchSchema.safeParse(request.body);
      if (!parsed.success || !z.uuid().safeParse(request.params.id).success) return invalide(reply);
      return dansGestion(request.params.slug, reply, async (tx) => {
        const d = await modifierSerie(tx, request.params.id, parsed.data);
        await logEvent(tx, {
          acteur: 'pilote',
          action: 'Dépense Gestion modifiée',
          niveau: 'L2',
          details: { depenseId: d.id },
        });
        return d;
      });
    },
  );

  app.delete<{ Params: { slug: string; id: string } }>(
    '/api/i/:slug/gestion/depenses/:id',
    async (request, reply) => {
      if (!z.uuid().safeParse(request.params.id).success) return invalide(reply);
      const r = await dansGestion(request.params.slug, reply, async (tx) => {
        await archiverDepense(tx, request.params.id);
        await logEvent(tx, {
          acteur: 'pilote',
          action: 'Dépense Gestion archivée',
          niveau: 'L2',
          details: { depenseId: request.params.id },
        });
        return { ok: true };
      });
      return r;
    },
  );

  app.put<{ Params: { slug: string; id: string; date: string } }>(
    '/api/i/:slug/gestion/depenses/:id/occurrences/:date',
    async (request, reply) => {
      const parsed = occurrenceSchema.safeParse(request.body);
      if (
        !parsed.success ||
        !z.uuid().safeParse(request.params.id).success ||
        !jourSchema.safeParse(request.params.date).success
      )
        return invalide(reply);
      return dansGestion(request.params.slug, reply, async (tx, instanceId) => {
        const d = await modifierOccurrence(
          tx,
          instanceId,
          request.params.id,
          request.params.date,
          parsed.data,
        );
        await logEvent(tx, {
          acteur: 'pilote',
          action: 'Occurrence de dépense Gestion modifiée',
          niveau: 'L2',
          details: { depenseId: d.id },
        });
        return d;
      });
    },
  );

  app.delete<{ Params: { slug: string; id: string; date: string } }>(
    '/api/i/:slug/gestion/depenses/:id/occurrences/:date',
    async (request, reply) => {
      if (
        !z.uuid().safeParse(request.params.id).success ||
        !jourSchema.safeParse(request.params.date).success
      )
        return invalide(reply);
      return dansGestion(request.params.slug, reply, async (tx) => {
        await reinitialiserOccurrence(tx, request.params.id, request.params.date);
        return { ok: true };
      });
    },
  );

  app.get<{ Params: { slug: string }; Querystring: { mois?: string } }>(
    '/api/i/:slug/gestion/revenus',
    async (request, reply) => {
      const mois = moisSchema.safeParse(request.query.mois);
      if (!mois.success) return invalide(reply);
      return dansGestion(request.params.slug, reply, (tx) => revenusDuMois(tx, mois.data));
    },
  );

  app.post<{ Params: { slug: string } }>('/api/i/:slug/gestion/revenus', async (request, reply) => {
    const parsed = revenuSchema.safeParse(request.body);
    if (!parsed.success) return invalide(reply);
    const r = await dansGestion(request.params.slug, reply, async (tx, instanceId) => {
      const l = await creerRevenu(tx, instanceId, parsed.data);
      await logEvent(tx, {
        acteur: 'pilote',
        action: 'Recette Gestion créée',
        niveau: 'L2',
        details: { revenuId: l.id },
      });
      return l;
    });
    return reply.sent ? r : reply.code(201).send(r);
  });

  app.get<{ Params: { slug: string; id: string } }>(
    '/api/i/:slug/gestion/revenus/:id',
    async (request, reply) => {
      if (!z.uuid().safeParse(request.params.id).success) return invalide(reply);
      return dansGestion(request.params.slug, reply, (tx) => lireRevenu(tx, request.params.id));
    },
  );

  app.patch<{ Params: { slug: string; id: string } }>(
    '/api/i/:slug/gestion/revenus/:id',
    async (request, reply) => {
      const parsed = revenuPatchSchema.safeParse(request.body);
      if (!parsed.success || !z.uuid().safeParse(request.params.id).success) return invalide(reply);
      return dansGestion(request.params.slug, reply, async (tx) => {
        const l = await modifierRevenu(tx, request.params.id, parsed.data);
        await logEvent(tx, {
          acteur: 'pilote',
          action: 'Recette Gestion modifiée',
          niveau: 'L2',
          details: { revenuId: l.id },
        });
        return l;
      });
    },
  );

  app.delete<{ Params: { slug: string; id: string } }>(
    '/api/i/:slug/gestion/revenus/:id',
    async (request, reply) => {
      if (!z.uuid().safeParse(request.params.id).success) return invalide(reply);
      return dansGestion(request.params.slug, reply, async (tx) => {
        await archiverRevenu(tx, request.params.id);
        await logEvent(tx, {
          acteur: 'pilote',
          action: 'Recette Gestion archivée',
          niveau: 'L2',
          details: { revenuId: request.params.id },
        });
        return { ok: true };
      });
    },
  );

  app.put<{ Params: { slug: string; id: string; date: string } }>(
    '/api/i/:slug/gestion/revenus/:id/occurrences/:date',
    async (request, reply) => {
      const parsed = occurrenceRevenuSchema.safeParse(request.body);
      if (
        !parsed.success ||
        !z.uuid().safeParse(request.params.id).success ||
        !jourSchema.safeParse(request.params.date).success
      )
        return invalide(reply);
      return dansGestion(request.params.slug, reply, async (tx, instanceId) => {
        const l = await modifierOccurrenceRevenu(
          tx,
          instanceId,
          request.params.id,
          request.params.date,
          parsed.data,
        );
        await logEvent(tx, {
          acteur: 'pilote',
          action: 'Échéance de recette Gestion modifiée',
          niveau: 'L2',
          details: { revenuId: l.id },
        });
        return l;
      });
    },
  );

  app.delete<{ Params: { slug: string; id: string; date: string } }>(
    '/api/i/:slug/gestion/revenus/:id/occurrences/:date',
    async (request, reply) => {
      if (
        !z.uuid().safeParse(request.params.id).success ||
        !jourSchema.safeParse(request.params.date).success
      )
        return invalide(reply);
      return dansGestion(request.params.slug, reply, async (tx) => {
        await reinitialiserOccurrenceRevenu(tx, request.params.id, request.params.date);
        return { ok: true };
      });
    },
  );

  app.get<{ Params: { slug: string }; Querystring: { jusqua?: string } }>(
    '/api/i/:slug/gestion/factures-a-emettre',
    async (request, reply) => {
      const jusqua = jourSchema.safeParse(request.query.jusqua);
      if (!jusqua.success) return invalide(reply);
      return dansGestion(request.params.slug, reply, (tx) => facturesAEmettre(tx, jusqua.data));
    },
  );

  const projectionSchema = z.object({
    horizon: z.coerce
      .number()
      .int()
      .refine((n) => [1, 3, 6, 12, 24].includes(n)),
    granularite: z.enum(['mois', 'semaine']).default('mois'),
    retard: z.coerce.number().int().min(0).max(365).default(0),
    decalage: z.coerce.number().int().min(0).max(6).default(0),
    exclus: z
      .string()
      .default('')
      .transform((s) => (s ? s.split(',') : []))
      .pipe(z.array(z.uuid()).max(200)),
    pipe: z.enum(['0', '1']).default('1'),
    remuneration: z.enum(['0', '1']).default('1'),
    // Hypothèses « id:montant:probabilité », l'un des deux pouvant rester vide.
    hyp: z
      .string()
      .default('')
      .transform((s) => (s ? s.split(',') : []))
      .pipe(
        z
          .array(
            z
              .string()
              .regex(/^[0-9a-f-]{36}:(\d{1,9}(\.\d{1,2})?)?:(\d{1,3})?$/)
              .refine((x) => (x.split(':')[2] ? Number(x.split(':')[2]) <= 100 : true)),
          )
          .max(200),
      )
      .transform((l) => {
        const m = new Map<string, Hypothese>();
        for (const x of l) {
          const [id, montant, proba] = x.split(':') as [string, string, string];
          m.set(id, {
            montant: montant ? Number(montant) : null,
            probabilite: proba ? Number(proba) : null,
          });
        }
        return m;
      }),
  });
  app.get<{ Params: { slug: string }; Querystring: Record<string, string> }>(
    '/api/i/:slug/gestion/tresorerie',
    async (request, reply) => {
      const q = projectionSchema.safeParse(request.query);
      if (!q.success) return invalide(reply);
      return dansGestion(request.params.slug, reply, (tx) =>
        projeter(tx, {
          horizonMois: q.data.horizon,
          granularite: q.data.granularite,
          retardJours: q.data.retard,
          decalageMois: q.data.decalage,
          exclus: q.data.exclus,
          inclurePipe: q.data.pipe === '1',
          inclureRemuneration: q.data.remuneration === '1',
          hypotheses: q.data.hyp,
        }),
      );
    },
  );

  // Import des transactions bancaires : le fichier (Excel ou CSV) voyage en base64 dans le JSON, comme
  // les autres imports de l'OS. Les deux routes relisent le fichier : rien n'est conservé entre elles.
  const importSchema = z.object({
    nomFichier: z.string().trim().min(1).max(200),
    contenuBase64: z.string().min(1),
    decisions: z.record(z.string(), z.enum(['importer', 'rapprocher', 'ignorer'])).default({}),
  });
  const feuilleDe = async (nom: string, contenuBase64: string): Promise<Feuille> => {
    const [premiere] = await lireFichier(nom, Buffer.from(contenuBase64, 'base64'));
    if (!premiere) throw new ImportInvalide('Ce fichier ne contient aucune ligne.');
    return premiere;
  };
  app.post<{ Params: { slug: string } }>(
    '/api/i/:slug/gestion/import/analyse',
    { bodyLimit: 14_000_000 },
    async (request, reply) => {
      const corps = importSchema.safeParse(request.body);
      if (!corps.success) return invalide(reply);
      return dansGestion(request.params.slug, reply, async (tx) =>
        analyserImport(tx, await feuilleDe(corps.data.nomFichier, corps.data.contenuBase64)),
      );
    },
  );
  app.post<{ Params: { slug: string } }>(
    '/api/i/:slug/gestion/import/valider',
    { bodyLimit: 14_000_000 },
    async (request, reply) => {
      const corps = importSchema.safeParse(request.body);
      if (!corps.success) return invalide(reply);
      return dansGestion(request.params.slug, reply, async (tx, instanceId) => {
        const feuille = await feuilleDe(corps.data.nomFichier, corps.data.contenuBase64);
        const r = await validerImport(tx, instanceId, feuille, corps.data.decisions);
        if (r.importees + r.rapprochees + r.ignorees > 0)
          await logEvent(tx, {
            acteur: 'pilote',
            action: `Transactions bancaires importées (${r.importees} nouvelles, ${r.rapprochees} rapprochées, ${r.ignorees} ignorées)`,
            niveau: 'L2',
          });
        return r;
      });
    },
  );

  app.get<{ Params: { slug: string } }>('/api/i/:slug/gestion/reglages', async (request, reply) =>
    dansGestion(request.params.slug, reply, (tx) => lireReglages(tx)),
  );
  app.put<{ Params: { slug: string } }>('/api/i/:slug/gestion/reglages', async (request, reply) => {
    const parsed = reglagesSchema.safeParse(request.body);
    if (!parsed.success) return invalide(reply);
    return dansGestion(request.params.slug, reply, async (tx, instanceId) => {
      const r = await ecrireReglages(tx, instanceId, parsed.data);
      await logEvent(tx, {
        acteur: 'pilote',
        action: 'Réglages de trésorerie Gestion modifiés',
        niveau: 'L2',
      });
      return r;
    });
  });

  // Plan de rémunération : hypothèses du plan et rémunération du gérant, enregistrées ensemble.
  const planCorpsSchema = z.object({
    plan: planSchema,
    remuneration: remunerationSchema.nullable(),
  });
  app.get<{ Params: { slug: string } }>('/api/i/:slug/gestion/plan', async (request, reply) =>
    dansGestion(request.params.slug, reply, (tx) => lirePlanComplet(tx)),
  );
  app.put<{ Params: { slug: string } }>('/api/i/:slug/gestion/plan', async (request, reply) => {
    const parsed = planCorpsSchema.safeParse(request.body);
    if (!parsed.success) return invalide(reply);
    return dansGestion(request.params.slug, reply, async (tx, instanceId) => {
      await ecrirePlan(tx, instanceId, parsed.data);
      await logEvent(tx, {
        acteur: 'pilote',
        action: 'Plan de rémunération Gestion modifié',
        niveau: 'L2',
      });
      return lirePlanComplet(tx);
    });
  });
  // `net`, `taux`, `minimum` et `actif` essaient une rémunération sans l'enregistrer ; `encaisse` force
  // l'encaissé du mois pour tester un montant ; `plan` remplace le plan enregistré le temps du calcul ;
  // `ajustements` excluent ou changent des lignes pour simuler (rien n'est modifié dans Gestion).
  const centimes = z.number().int().min(0).max(100_000_000);
  const cascadeSchema = z.object({
    mois: moisSchema,
    net: centimes.optional(),
    encaisse: centimes.optional(),
    taux: z.number().min(0).max(100).optional(),
    minimum: centimes.optional(),
    actif: z.boolean().optional(),
    plan: planSchema.optional(),
    ajustements: z.array(ajustementSchema).max(200).optional(),
  });
  app.post<{ Params: { slug: string } }>(
    '/api/i/:slug/gestion/plan/cascade',
    async (request, reply) => {
      const q = cascadeSchema.safeParse(request.body);
      if (!q.success) return invalide(reply);
      return dansGestion(request.params.slug, reply, (tx) =>
        calculerCascade(tx, {
          mois: q.data.mois,
          encaisseForceCents: q.data.encaisse,
          essai: {
            netCents: q.data.net,
            tauxCotisations: q.data.taux,
            minimumAnnuelCents: q.data.minimum,
            actif: q.data.actif,
          },
          plan: q.data.plan,
          ajustements: q.data.ajustements,
        }),
      );
    },
  );

  // La projection des douze mois de l'année du plan : mêmes essais de rémunération et même plan essayé
  // que la cascade du mois, sans l'encaissé forcé ni les lignes simulées, qui ne valent que pour un mois.
  const projectionAnneeSchema = z.object({
    net: centimes.optional(),
    taux: z.number().min(0).max(100).optional(),
    minimum: centimes.optional(),
    actif: z.boolean().optional(),
    plan: planSchema.optional(),
  });
  app.post<{ Params: { slug: string } }>(
    '/api/i/:slug/gestion/plan/projection',
    async (request, reply) => {
      const q = projectionAnneeSchema.safeParse(request.body ?? {});
      if (!q.success) return invalide(reply);
      return dansGestion(request.params.slug, reply, (tx) =>
        calculerProjection(tx, {
          essai: {
            netCents: q.data.net,
            tauxCotisations: q.data.taux,
            minimumAnnuelCents: q.data.minimum,
            actif: q.data.actif,
          },
          plan: q.data.plan,
        }),
      );
    },
  );

  // Le bon moment pour une grosse dépense : mêmes essais que la projection, un verdict par mois de début.
  app.post<{ Params: { slug: string } }>(
    '/api/i/:slug/gestion/plan/placement',
    async (request, reply) => {
      const q = projectionAnneeSchema.safeParse(request.body ?? {});
      if (!q.success) return invalide(reply);
      return dansGestion(request.params.slug, reply, (tx) =>
        calculerPlacements(tx, {
          essai: {
            netCents: q.data.net,
            tauxCotisations: q.data.taux,
            minimumAnnuelCents: q.data.minimum,
            actif: q.data.actif,
          },
          plan: q.data.plan,
        }),
      );
    },
  );

  app.get<{ Params: { slug: string } }>('/api/i/:slug/gestion/factures', async (req, rep) =>
    dansGestion(req.params.slug, rep, (tx) => facturesParMandat(tx)),
  );
  app.get<{ Params: { slug: string } }>('/api/i/:slug/gestion/factures/emises', async (req, rep) =>
    dansGestion(req.params.slug, rep, (tx) => lireFacturesEmises(tx)),
  );
  app.post<{ Params: { slug: string } }>(
    '/api/i/:slug/gestion/factures/emettre',
    async (request, reply) => {
      const p = emettreSchema.safeParse(request.body);
      if (!p.success) return invalide(reply);
      reply.code(201);
      return dansGestion(request.params.slug, reply, async (tx, instanceId) => {
        const emise = await emettreFacture(tx, instanceId, p.data);
        await logEvent(tx, {
          acteur: 'pilote',
          action: 'Facture de mandat émise dans Gestion',
          niveau: 'L2',
          details: { factureId: emise.id },
        });
        return emise;
      });
    },
  );
  app.post<{ Params: { slug: string; id: string } }>(
    '/api/i/:slug/gestion/factures/:id/encaisser',
    async (request, reply) => {
      const p = encaisserSchema.safeParse(request.body);
      if (!p.success || !z.uuid().safeParse(request.params.id).success) return invalide(reply);
      return dansGestion(request.params.slug, reply, async (tx, instanceId) => {
        const f = await encaisserFacture(
          tx,
          instanceId,
          request.params.id,
          p.data.dateEncaissement,
        );
        await logEvent(tx, {
          acteur: 'pilote',
          action: 'Facture de mandat encaissée dans Gestion',
          niveau: 'L2',
          details: { factureId: f.id },
        });
        return f;
      });
    },
  );
  app.get<{ Params: { slug: string } }>('/api/i/:slug/gestion/mandats/reglages', async (req, rep) =>
    dansGestion(req.params.slug, rep, async (tx) =>
      [...(await lireDelaisMandats(tx))].map(([mandat, delaiPaiementJours]) => ({
        mandat,
        delaiPaiementJours,
      })),
    ),
  );
  app.put<{ Params: { slug: string; mandat: string } }>(
    '/api/i/:slug/gestion/mandats/:mandat/reglages',
    async (request, reply) => {
      const corps = delaiMandatSchema.safeParse(request.body);
      if (!corps.success || !SLUG.test(request.params.mandat)) return invalide(reply);
      return dansGestion(request.params.slug, reply, async (tx, instanceId) => {
        await ecrireDelaiMandat(
          tx,
          instanceId,
          request.params.mandat,
          corps.data.delaiPaiementJours,
        );
        await logEvent(tx, {
          acteur: 'pilote',
          action: 'Délai de paiement d’un mandat modifié dans Gestion',
          niveau: 'L2',
        });
        return { ok: true };
      });
    },
  );

  app.get<{ Params: { slug: string }; Querystring: { mois?: string } }>(
    '/api/i/:slug/gestion/tva',
    async (request, reply) => {
      const mois = moisSchema.safeParse(request.query.mois);
      if (!mois.success) return invalide(reply);
      return dansGestion(request.params.slug, reply, (tx) => suiviTva(tx, mois.data));
    },
  );
  app.put<{ Params: { slug: string; mois: string } }>(
    '/api/i/:slug/gestion/tva/:mois',
    async (request, reply) => {
      const mois = moisSchema.safeParse(request.params.mois);
      const parsed = tvaSaisieSchema.safeParse(request.body);
      if (!mois.success || !parsed.success) return invalide(reply);
      return dansGestion(request.params.slug, reply, async (tx, instanceId) => {
        const r = await saisirTva(tx, instanceId, mois.data, parsed.data);
        await logEvent(tx, {
          acteur: 'pilote',
          action: 'TVA déclarée saisie (Gestion)',
          niveau: 'L2',
        });
        return r;
      });
    },
  );

  const idSchema = z.string().uuid();
  const ik = `/api/i/:slug/gestion/ik`;

  app.get<{ Params: { slug: string } }>(`${ik}/config`, async (request, reply) =>
    dansGestion(request.params.slug, reply, (tx) => lireConfigIk(tx)),
  );
  app.post<{ Params: { slug: string } }>(`${ik}/vehicules`, async (request, reply) => {
    const p = vehiculeSchema.safeParse(request.body);
    if (!p.success) return invalide(reply);
    return dansGestion(request.params.slug, reply, (tx, id) => creerVehicule(tx, id, p.data));
  });
  app.post<{ Params: { slug: string } }>(`${ik}/lieux`, async (request, reply) => {
    const p = lieuSchema.safeParse(request.body);
    if (!p.success) return invalide(reply);
    return dansGestion(request.params.slug, reply, (tx, id) => creerLieu(tx, id, p.data));
  });
  app.delete<{ Params: { slug: string; id: string } }>(
    `${ik}/lieux/:id`,
    async (request, reply) => {
      if (!idSchema.safeParse(request.params.id).success) return invalide(reply);
      return dansGestion(request.params.slug, reply, async (tx) => {
        await archiverLieu(tx, request.params.id);
        return { ok: true };
      });
    },
  );
  app.post<{ Params: { slug: string } }>(`${ik}/baremes`, async (request, reply) => {
    const p = baremeSchema.safeParse(request.body);
    if (!p.success) return invalide(reply);
    return dansGestion(request.params.slug, reply, async (tx, id) => {
      const b = await creerBareme(tx, id, p.data);
      await logEvent(tx, { acteur: 'pilote', action: 'Barème IK ajouté (Gestion)', niveau: 'L2' });
      return b;
    });
  });
  app.post<{ Params: { slug: string; id: string }; Body: { date?: string } }>(
    `${ik}/baremes/:id/valider`,
    async (request, reply) => {
      const date = z
        .string()
        .regex(/^\d{4}-\d{2}-\d{2}$/)
        .safeParse(request.body?.date);
      if (!idSchema.safeParse(request.params.id).success || !date.success) return invalide(reply);
      return dansGestion(request.params.slug, reply, async (tx) => {
        const b = await validerBareme(tx, request.params.id, date.data);
        await logEvent(tx, {
          acteur: 'pilote',
          action: 'Barème IK validé (Gestion)',
          niveau: 'L2',
        });
        return b;
      });
    },
  );
  app.put<{ Params: { slug: string; mois: string } }>(
    `${ik}/mois/:mois/abonnement`,
    async (request, reply) => {
      const mois = moisIk.safeParse(request.params.mois);
      const p = aboSchema.safeParse(request.body);
      if (!mois.success || !p.success) return invalide(reply);
      return dansGestion(request.params.slug, reply, async (tx, id) => {
        await poserAbonnement(tx, id, mois.data, p.data.abonnement);
        return { ok: true };
      });
    },
  );
  const etatQuery = z.object({ mois: moisIk, vehiculeId: idSchema });
  app.get<{ Params: { slug: string }; Querystring: Record<string, string> }>(
    `${ik}/etat`,
    async (request, reply) => {
      const q = etatQuery.safeParse(request.query);
      if (!q.success) return invalide(reply);
      return dansGestion(request.params.slug, reply, (tx) =>
        etatIkMois(tx, q.data.mois, q.data.vehiculeId),
      );
    },
  );
  app.get<{ Params: { slug: string }; Querystring: Record<string, string> }>(
    `${ik}/export.csv`,
    async (request, reply) => {
      const q = etatQuery.safeParse(request.query);
      if (!q.success) return invalide(reply);
      const csv = await dansGestion(request.params.slug, reply, (tx) =>
        exporterCsv(tx, q.data.mois, q.data.vehiculeId, {
          date: new Date().toISOString().slice(0, 10),
          version: 1,
        }),
      );
      if (typeof csv !== 'string') return csv;
      return reply
        .header('content-type', 'text/csv; charset=utf-8')
        .header('content-disposition', `attachment; filename="ik-${q.data.mois}.csv"`)
        .send(csv);
    },
  );
  app.post<{ Params: { slug: string } }>(`${ik}/trajets`, async (request, reply) => {
    const p = trajetSchema.safeParse(request.body);
    if (!p.success) return invalide(reply);
    return dansGestion(request.params.slug, reply, (tx, id) => creerTrajet(tx, id, p.data));
  });
  app.patch<{ Params: { slug: string; id: string } }>(
    `${ik}/trajets/:id`,
    async (request, reply) => {
      const p = trajetPatchSchema.safeParse(request.body);
      if (!p.success || !idSchema.safeParse(request.params.id).success) return invalide(reply);
      return dansGestion(request.params.slug, reply, (tx) =>
        modifierTrajet(tx, request.params.id, p.data),
      );
    },
  );
  app.delete<{ Params: { slug: string; id: string } }>(
    `${ik}/trajets/:id`,
    async (request, reply) => {
      if (!idSchema.safeParse(request.params.id).success) return invalide(reply);
      return dansGestion(request.params.slug, reply, async (tx) => {
        await archiverTrajet(tx, request.params.id);
        return { ok: true };
      });
    },
  );
  app.post<{ Params: { slug: string; mois: string } }>(
    `${ik}/mois/:mois/avancer`,
    async (request, reply) => {
      const mois = moisIk.safeParse(request.params.mois);
      const p = avancerSchema.safeParse(request.body);
      if (!mois.success || !p.success) return invalide(reply);
      return dansGestion(request.params.slug, reply, async (tx, id) => {
        const r = await avancerMois(tx, id, mois.data, p.data);
        await logEvent(tx, {
          acteur: 'pilote',
          action: `IK ${mois.data} : ${p.data.action}`,
          niveau: 'L2',
        });
        return r;
      });
    },
  );

  const cca = `/api/i/:slug/gestion/cca`;
  app.get<{ Params: { slug: string } }>(cca, async (request, reply) =>
    dansGestion(request.params.slug, reply, (tx) => suiviCca(tx)),
  );
  app.post<{ Params: { slug: string } }>(`${cca}/mouvements`, async (request, reply) => {
    const p = mouvementSchema.safeParse(request.body);
    if (!p.success) return invalide(reply);
    return dansGestion(request.params.slug, reply, async (tx, id) => {
      await creerMouvement(tx, id, p.data);
      await logEvent(tx, {
        acteur: 'pilote',
        action: "Mouvement du compte d'associé ajouté",
        niveau: 'L2',
      });
      return suiviCca(tx);
    });
  });
  app.post<{ Params: { slug: string; id: string } }>(
    `${cca}/mouvements/:id/comptabiliser`,
    async (request, reply) => {
      const p = z.object({ source: z.string().trim().min(1).max(300) }).safeParse(request.body);
      if (!p.success || !idSchema.safeParse(request.params.id).success) return invalide(reply);
      return dansGestion(request.params.slug, reply, async (tx) => {
        await comptabiliserMouvement(tx, request.params.id, p.data.source);
        return suiviCca(tx);
      });
    },
  );
  app.delete<{ Params: { slug: string; id: string } }>(
    `${cca}/mouvements/:id`,
    async (request, reply) => {
      if (!idSchema.safeParse(request.params.id).success) return invalide(reply);
      return dansGestion(request.params.slug, reply, async (tx) => {
        await archiverMouvement(tx, request.params.id);
        return suiviCca(tx);
      });
    },
  );
}
