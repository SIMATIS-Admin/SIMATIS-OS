import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import type { Executor, Tx } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { withInstance } from '../db/context.js';
import { entreprises } from '../crm/schema.js';
import type { Instance } from '../instances/schema.js';
import { perimetre } from '../instances/service.js';
import {
  estFige,
  MESSAGE_FIGE,
  messageTransition,
  statutQuiFige,
  transitionPermise,
} from './cycle.js';
import type { CreationPlan, PatchPlan } from './saisie.js';
import { exigerPagesRetirees } from './partage-garde.js';
import { aujourdhuiParis } from './suivi.js';
import { decrirePlan, statutLibelle, tracer } from './trace.js';
import {
  planActeurs,
  planActions,
  planChantiers,
  planJalons,
  planPhases,
  planResponsabilites,
  planVersions,
  plansAction,
  type PlanAction,
  type PlanActeur,
  type PlanActionLigne,
  type PlanChantier,
  type PlanJalon,
  type PlanPhase,
  type PlanResponsabilite,
} from './schema.js';

export class PlanIndisponible extends Error {}
export class PlanIntrouvable extends Error {
  constructor() {
    super("Plan d'action introuvable dans cet espace");
  }
}
export class EntrepriseIntrouvable extends Error {
  constructor() {
    super('Entreprise introuvable dans cet espace');
  }
}
// Refus d'une règle du plan : le message est écrit pour être montré tel quel à Marc.
export class PlanInvalide extends Error {}

export type PlanListe = Omit<PlanAction, 'notePrivee'> & {
  entrepriseNom: string | null;
  nbChantiers: number;
  nbActions: number;
  // Accueil du module : ce qui est en retard, et le prochain jalon à venir.
  nbRetards: number;
  prochainJalon: { libelle: string; date: string } | null;
};

export type PlanComplet = {
  plan: PlanAction;
  phases: PlanPhase[];
  acteurs: PlanActeur[];
  chantiers: PlanChantier[];
  actions: PlanActionLigne[];
  responsabilites: PlanResponsabilite[];
  jalons: PlanJalon[];
};

// Le plan d'action est une brique activée par instance (comme le devis ou l'atelier).
export const planActionActif = (instance: Instance) =>
  (instance.config.modules ?? []).includes('plan-action');

export const verifier = (instance: Instance) => {
  if (!planActionActif(instance))
    throw new PlanIndisponible("Le plan d'action n'est pas activé dans cet espace.");
};

// Toute écriture sur un élément du plan fait remonter le plan en tête de liste.
export async function toucherPlan(tx: Tx, planId: string): Promise<void> {
  await tx.update(plansAction).set({ updatedAt: new Date() }).where(eq(plansAction.id, planId));
}

// Fige le plan tel qu'il est maintenant. Le contenu n'emporte jamais une note privée : une version
// peut être montrée au client.
export async function creerVersion(
  tx: Tx,
  instanceId: string,
  planId: string,
  libelle?: string | null,
): Promise<number> {
  const complet = await chargerPlan(tx, instanceId, planId);
  const contenu = {
    ...complet,
    // Ni la note privée, ni les échanges avec Claude ne font partie de ce qui est figé.
    plan: { ...complet.plan, notePrivee: undefined, conversation: undefined, brouillon: undefined },
    actions: complet.actions.map((a) => ({ ...a, notePrivee: undefined })),
  };
  const [dernier] = await tx
    .select({ numero: sql<number>`coalesce(max(${planVersions.numero}), 0)::int` })
    .from(planVersions)
    .where(eq(planVersions.planId, planId));
  const numero = (dernier?.numero ?? 0) + 1;
  await tx.insert(planVersions).values({
    instanceId,
    planId,
    numero,
    libelle: libelle?.trim() || null,
    contenu: JSON.parse(JSON.stringify(contenu)) as Record<string, unknown>,
  });
  return numero;
}

export async function listPlans(db: Executor, instance: Instance): Promise<PlanListe[]> {
  verifier(instance);
  const aujourdhui = aujourdhuiParis();
  return withInstance(db, instance.id, (tx) =>
    tx
      .select({
        // Sans la note privée : la liste sert aussi aux vues partagées (lots suivants).
        id: plansAction.id,
        instanceId: plansAction.instanceId,
        source: plansAction.source,
        sourceId: plansAction.sourceId,
        createdAt: plansAction.createdAt,
        updatedAt: plansAction.updatedAt,
        nature: plansAction.nature,
        entrepriseId: plansAction.entrepriseId,
        titre: plansAction.titre,
        sourceType: plansAction.sourceType,
        sourceRef: plansAction.sourceRef,
        demarrage: plansAction.demarrage,
        demarrageConfirme: plansAction.demarrageConfirme,
        statut: plansAction.statut,
        originePlanId: plansAction.originePlanId,
        brouillon: plansAction.brouillon,
        conversation: plansAction.conversation,
        entrepriseNom: entreprises.nom,
        nbChantiers: sql<number>`(select count(*)::int from ${planChantiers} where ${planChantiers.planId} = ${plansAction.id})`,
        nbActions: sql<number>`(select count(*)::int from ${planActions} where ${planActions.planId} = ${plansAction.id})`,
        // Même règle que le suivi du plan : fin passée, ni faite ni abandonnée, pas une activité continue.
        nbRetards: sql<number>`(select count(*)::int from ${planActions} where ${planActions.planId} = ${plansAction.id} and ${planActions.fin} < ${aujourdhui} and not ${planActions.continue} and ${planActions.statut} not in ('faite', 'abandonnee'))`,
        prochainJalon: sql<{
          libelle: string;
          date: string;
        } | null>`(select json_build_object('libelle', j.libelle, 'date', j.date) from ${planJalons} j where j.plan_id = ${plansAction.id} and j.atteint_le is null and j.date >= ${aujourdhui} order by j.date, j.libelle limit 1)`,
      })
      .from(plansAction)
      .leftJoin(entreprises, eq(entreprises.id, plansAction.entrepriseId))
      .where(eq(plansAction.instanceId, instance.id))
      .orderBy(desc(plansAction.updatedAt)),
  );
}

// Le plan et tout ce qu'il contient, lu dans une transaction déjà ouverte sur l'espace du plan.
export async function chargerPlan(tx: Tx, instanceId: string, id: string): Promise<PlanComplet> {
  const [plan] = await tx
    .select()
    .from(plansAction)
    .where(and(eq(plansAction.id, id), eq(plansAction.instanceId, instanceId)));
  if (!plan) throw new PlanIntrouvable();
  const [phases, acteurs, chantiers, actions, jalons] = await Promise.all([
    tx
      .select()
      .from(planPhases)
      .where(eq(planPhases.planId, id))
      .orderBy(asc(planPhases.ordre), asc(planPhases.debut)),
    tx
      .select()
      .from(planActeurs)
      .where(eq(planActeurs.planId, id))
      .orderBy(asc(planActeurs.createdAt)),
    tx
      .select()
      .from(planChantiers)
      .where(eq(planChantiers.planId, id))
      .orderBy(asc(planChantiers.ordre), asc(planChantiers.createdAt)),
    tx
      .select()
      .from(planActions)
      .where(eq(planActions.planId, id))
      .orderBy(asc(planActions.ordre), asc(planActions.createdAt)),
    tx
      .select()
      .from(planJalons)
      .where(eq(planJalons.planId, id))
      .orderBy(asc(planJalons.date), asc(planJalons.createdAt)),
  ]);
  const responsabilites = actions.length
    ? await tx
        .select()
        .from(planResponsabilites)
        .where(
          inArray(
            planResponsabilites.actionId,
            actions.map((a) => a.id),
          ),
        )
        .orderBy(asc(planResponsabilites.createdAt))
    : [];
  return { plan, phases, acteurs, chantiers, actions, responsabilites, jalons };
}

// L'espace de Marc montre aussi les plans de ses mandats actifs (même périmètre que l'Inbox),
// chacun avec l'espace où il vit : il s'ouvre et se modifie là-bas. Un mandat ne voit que les siens.
export type PlanDeMandat = PlanListe & { instanceSlug: string; instanceNom: string };

export async function listPlansDesMandats(db: Executor, propre: Instance): Promise<PlanDeMandat[]> {
  verifier(propre);
  if (propre.type !== 'propre') return [];
  const mandats = (await perimetre(db, propre)).filter(
    (i) => i.id !== propre.id && planActionActif(i),
  );
  const listes = await Promise.all(
    mandats.map(async (m) =>
      (await listPlans(db, m)).map((p) => ({ ...p, instanceSlug: m.slug, instanceNom: m.nom })),
    ),
  );
  return listes.flat();
}

export async function getPlanComplet(
  db: Executor,
  instance: Instance,
  id: string,
): Promise<PlanComplet> {
  verifier(instance);
  return withInstance(db, instance.id, (tx) => chargerPlan(tx, instance.id, id));
}

export async function createPlan(
  db: Executor,
  instance: Instance,
  input: CreationPlan,
): Promise<PlanAction> {
  verifier(instance);
  // La nature suit le type d'espace : le commercial s'écrit chez Marc avant la signature, le formel
  // dans l'espace du mandat.
  if (input.nature === 'commercial' && instance.type !== 'propre')
    throw new PlanInvalide("Un plan commercial se crée dans l'espace SIMATIS, pas dans un mandat.");
  if (input.nature === 'formel' && instance.type !== 'mandat')
    throw new PlanInvalide("Un plan formel se crée dans l'espace d'un mandat.");
  if (input.nature === 'commercial' && !input.entrepriseId)
    throw new PlanInvalide('Un plan commercial est rattaché à une entreprise.');
  return withInstance(db, instance.id, async (tx) => {
    if (input.entrepriseId) {
      // Une entreprise d'une autre instance est invisible ici (RLS) : elle n'est donc pas trouvée.
      const [entreprise] = await tx
        .select({ id: entreprises.id })
        .from(entreprises)
        .where(
          and(eq(entreprises.instanceId, currentInstance), eq(entreprises.id, input.entrepriseId)),
        );
      if (!entreprise) throw new EntrepriseIntrouvable();
    }
    const [ligne] = await tx
      .insert(plansAction)
      .values({
        instanceId: instance.id,
        nature: input.nature,
        entrepriseId: input.entrepriseId ?? null,
        titre: input.titre.trim(),
        sourceType: input.sourceType ?? 'autre',
        sourceRef: input.sourceRef ?? null,
        demarrage: input.demarrage ?? null,
      })
      .returning();
    return ligne!;
  });
}

export async function updatePlan(
  db: Executor,
  instance: Instance,
  id: string,
  patch: PatchPlan,
): Promise<PlanAction> {
  verifier(instance);
  return withInstance(db, instance.id, async (tx) => {
    const [actuel] = await tx
      .select()
      .from(plansAction)
      .where(and(eq(plansAction.id, id), eq(plansAction.instanceId, instance.id)));
    if (!actuel) throw new PlanIntrouvable();
    // Un plan commercial envoyé ne change plus, sauf sa note privée (elle ne part jamais chez le client).
    if (estFige(actuel) && Object.keys(patch).some((cle) => cle !== 'notePrivee'))
      throw new PlanInvalide(MESSAGE_FIGE);
    if (
      patch.statut !== undefined &&
      !transitionPermise(actuel.nature, actuel.statut, patch.statut)
    )
      throw new PlanInvalide(messageTransition(actuel.nature, actuel.statut, patch.statut));
    const [ligne] = await tx
      .update(plansAction)
      .set({
        ...(patch.titre === undefined ? {} : { titre: patch.titre.trim() }),
        ...(patch.sourceType === undefined ? {} : { sourceType: patch.sourceType }),
        ...(patch.sourceRef === undefined ? {} : { sourceRef: patch.sourceRef }),
        ...(patch.demarrage === undefined ? {} : { demarrage: patch.demarrage }),
        ...(patch.demarrageConfirme === undefined
          ? {}
          : { demarrageConfirme: patch.demarrageConfirme }),
        ...(patch.statut === undefined ? {} : { statut: patch.statut }),
        ...(patch.notePrivee === undefined ? {} : { notePrivee: patch.notePrivee }),
        updatedAt: new Date(),
      })
      .where(and(eq(plansAction.id, id), eq(plansAction.instanceId, instance.id)))
      .returning();
    if (!ligne) throw new PlanIntrouvable();
    // L'entrée dans le statut qui fige (envoi, validation) garde une version : c'est la référence.
    // Le changement de statut est toujours tracé, même quand le plan sort du brouillon à cet instant.
    await tracer(tx, id, () => decrirePlan(actuel, patch));
    if (patch.statut !== undefined && patch.statut !== actuel.statut)
      await tracer(
        tx,
        id,
        () => `Statut du plan : ${statutLibelle(actuel.statut)} → ${statutLibelle(patch.statut!)}`,
        { force: true },
      );
    if (patch.statut === statutQuiFige(actuel.nature) && actuel.statut !== patch.statut) {
      const numero = await creerVersion(tx, instance.id, id);
      await tracer(tx, id, () => `Plan ${statutLibelle(patch.statut!)} : version ${numero} figée`, {
        force: true,
      });
    }
    return ligne;
  });
}

export async function deletePlan(db: Executor, instance: Instance, id: string): Promise<void> {
  verifier(instance);
  await withInstance(db, instance.id, async (tx) => {
    await exigerPagesRetirees(tx, { planId: id });
    const supprimes = await tx
      .delete(plansAction)
      .where(and(eq(plansAction.id, id), eq(plansAction.instanceId, instance.id)))
      .returning({ id: plansAction.id });
    if (supprimes.length === 0) throw new PlanIntrouvable();
  });
}
