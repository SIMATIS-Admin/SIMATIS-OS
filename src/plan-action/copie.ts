import { and, desc, eq, sql } from 'drizzle-orm';
import type { Executor } from '../db.js';
import { withInstance } from '../db/context.js';
import { instances, type Instance } from '../instances/schema.js';
import { jourDecale } from './decalage.js';
import {
  planActeurs,
  planActions,
  planChantiers,
  planJalons,
  planPhases,
  planResponsabilites,
  plansAction,
  type PlanAction,
} from './schema.js';
import { chargerPlan, PlanIntrouvable, PlanInvalide, verifier } from './service.js';

export type PlanCommercialDisponible = {
  id: string;
  titre: string;
  demarrage: string | null;
  statut: PlanAction['statut'];
  nbChantiers: number;
  nbActions: number;
  // Un plan commercial ne donne qu'un plan formel.
  dejaCopie: boolean;
};

const AUCUNE_ENTREPRISE =
  'Ce mandat n’est lié à aucune entreprise : le plan commercial ne peut pas être retrouvé.';

// Le plan commercial vit dans l'espace de Marc (« propre ») ; le mandat le retrouve par l'entreprise
// dont il est issu.
async function espaceSource(db: Executor, mandat: Instance) {
  const entrepriseId = mandat.config.origine?.entrepriseId;
  if (!entrepriseId) throw new PlanInvalide(AUCUNE_ENTREPRISE);
  const [propre] = await db
    .select()
    .from(instances)
    .where(and(eq(instances.type, 'propre'), eq(instances.statut, 'actif')))
    .orderBy(desc(instances.createdAt));
  return { propre: propre ?? null, entrepriseId };
}

export async function plansCommerciauxDisponibles(
  db: Executor,
  mandat: Instance,
): Promise<PlanCommercialDisponible[]> {
  verifier(mandat);
  if (mandat.type !== 'mandat' || !mandat.config.origine?.entrepriseId) return [];
  const { propre, entrepriseId } = await espaceSource(db, mandat);
  if (!propre) return [];
  const envoyes = await withInstance(db, propre.id, (tx) =>
    tx
      .select({
        id: plansAction.id,
        titre: plansAction.titre,
        demarrage: plansAction.demarrage,
        statut: plansAction.statut,
        // Nom de table écrit en toutes lettres : sans jointure, Drizzle ne qualifie pas « id ».
        nbChantiers: sql<number>`(select count(*)::int from ${planChantiers} where ${planChantiers.planId} = "plans_action"."id")`,
        nbActions: sql<number>`(select count(*)::int from ${planActions} where ${planActions.planId} = "plans_action"."id")`,
      })
      .from(plansAction)
      .where(
        and(
          eq(plansAction.instanceId, propre.id),
          eq(plansAction.nature, 'commercial'),
          eq(plansAction.statut, 'envoye'),
          eq(plansAction.entrepriseId, entrepriseId),
        ),
      )
      .orderBy(desc(plansAction.updatedAt)),
  );
  const copies = await withInstance(db, mandat.id, (tx) =>
    tx
      .select({ origine: plansAction.originePlanId })
      .from(plansAction)
      .where(eq(plansAction.instanceId, mandat.id)),
  );
  const copiees = new Set(copies.map((c) => c.origine));
  return envoyes.map((p) => ({ ...p, dejaCopie: copiees.has(p.id) }));
}

// À la signature : le plan formel naît d'une copie du plan commercial envoyé. Le plan commercial
// reste tel qu'il a été vendu ; la copie n'emporte ni notes privées ni liens vers les contacts de
// l'espace de Marc, et repart en brouillon.
export async function creerPlanFormel(
  db: Executor,
  mandat: Instance,
  entree: { planCommercialId: string; demarrage?: string | null },
): Promise<PlanAction> {
  verifier(mandat);
  if (mandat.type !== 'mandat')
    throw new PlanInvalide('Le plan formel se crée dans l’espace d’un mandat.');
  const { propre, entrepriseId } = await espaceSource(db, mandat);
  if (!propre) throw new PlanIntrouvable();
  const source = await withInstance(db, propre.id, (tx) =>
    chargerPlan(tx, propre.id, entree.planCommercialId).catch(() => {
      throw new PlanIntrouvable();
    }),
  );
  if (
    source.plan.nature !== 'commercial' ||
    !source.plan.entrepriseId ||
    source.plan.entrepriseId !== entrepriseId
  )
    throw new PlanIntrouvable();
  if (source.plan.statut !== 'envoye')
    throw new PlanInvalide('Seul un plan commercial envoyé peut donner un plan formel.');
  // Si le plan commercial n'a pas de démarrage, il n'y a rien à décaler : on pose simplement celui-ci.
  const demarrage = entree.demarrage ?? source.plan.demarrage;
  const decale = (jour: string | null) =>
    jour === null ? null : jourDecale(jour, source.plan.demarrage, entree.demarrage ?? null);
  if (entree.demarrage && !/^\d{4}-\d{2}-\d{2}$/.test(entree.demarrage))
    throw new PlanInvalide('Date de démarrage invalide');

  return withInstance(db, mandat.id, async (tx) => {
    const [existant] = await tx
      .select({ id: plansAction.id })
      .from(plansAction)
      .where(
        and(eq(plansAction.instanceId, mandat.id), eq(plansAction.originePlanId, source.plan.id)),
      );
    if (existant) throw new PlanInvalide('Ce plan commercial a déjà donné un plan formel.');
    const base = { instanceId: mandat.id };
    const [plan] = await tx
      .insert(plansAction)
      .values({
        ...base,
        nature: 'formel',
        titre: source.plan.titre,
        sourceType: source.plan.sourceType,
        sourceRef: source.plan.sourceRef,
        demarrage,
        originePlanId: source.plan.id,
      })
      .returning();
    const planId = plan!.id;

    for (const p of source.phases)
      await tx.insert(planPhases).values({
        ...base,
        planId,
        libelle: p.libelle,
        debut: decale(p.debut)!,
        fin: decale(p.fin)!,
        ordre: p.ordre,
      });

    const acteurs = new Map<string, string>();
    for (const a of source.acteurs) {
      const [nouveau] = await tx
        .insert(planActeurs)
        .values({
          ...base,
          planId,
          camp: a.camp,
          libelle: a.libelle,
          domaine: a.domaine,
          profil: a.profil,
        })
        .returning({ id: planActeurs.id });
      acteurs.set(a.id, nouveau!.id);
    }

    const chantiers = new Map<string, string>();
    for (const c of source.chantiers) {
      const [nouveau] = await tx
        .insert(planChantiers)
        .values({
          ...base,
          planId,
          numero: c.numero,
          titre: c.titre,
          priorite: c.priorite,
          couleur: c.couleur,
          ordre: c.ordre,
        })
        .returning({ id: planChantiers.id });
      chantiers.set(c.id, nouveau!.id);
    }

    // Les actions d'abord, puis leurs sous-actions : une sous-action pointe vers son action.
    const actions = new Map<string, string>();
    for (const a of [...source.actions].sort(
      (x, y) => Number(!!x.parentId) - Number(!!y.parentId),
    )) {
      const [nouveau] = await tx
        .insert(planActions)
        .values({
          ...base,
          planId,
          chantierId: chantiers.get(a.chantierId)!,
          parentId: a.parentId ? actions.get(a.parentId)! : null,
          ref: a.ref,
          titre: a.titre,
          livrable: a.livrable,
          debut: decale(a.debut),
          fin: decale(a.fin),
          continue: a.continue,
          ordre: a.ordre,
        })
        .returning({ id: planActions.id });
      actions.set(a.id, nouveau!.id);
    }

    for (const r of source.responsabilites)
      await tx.insert(planResponsabilites).values({
        ...base,
        actionId: actions.get(r.actionId)!,
        acteurId: acteurs.get(r.acteurId)!,
        role: r.role,
        du: decale(r.du),
        au: decale(r.au),
      });

    for (const j of source.jalons)
      await tx.insert(planJalons).values({
        ...base,
        planId,
        date: decale(j.date)!,
        libelle: j.libelle,
        type: j.type,
        actionId: j.actionId ? (actions.get(j.actionId) ?? null) : null,
        description: j.description,
      });

    return plan!;
  });
}
