import { and, desc, eq, sql } from 'drizzle-orm';
import { ZodError } from 'zod';
import type { Executor, Tx } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { withInstance } from '../db/context.js';
import { diagnosticProjets } from '../diagnostic/schema.js';
import type { Instance } from '../instances/schema.js';
import { remplirPlanTx, type PropositionPlan } from './brouillon.js';
import { estFige, MESSAGE_FIGE } from './cycle.js';
import { planActions, planChantiers, plansAction, type BrouillonDemande } from './schema.js';
import { PlanIntrouvable, PlanInvalide, verifier } from './service.js';

const PAR_PASSAGE = 3;
const MAX_NOTES = 20_000;
const MAX_REVUE = 12_000;
const MAX_RAPPORT = 3_000;

export type EntreeBrouillon = {
  source: 'diagnostic' | 'notes';
  texte?: string | null | undefined;
  consigne?: string | null | undefined;
};

const planEstVide = async (tx: Tx, planId: string) => {
  const [chantier] = await tx
    .select({ id: planChantiers.id })
    .from(planChantiers)
    .where(eq(planChantiers.planId, planId))
    .limit(1);
  const [action] = await tx
    .select({ id: planActions.id })
    .from(planActions)
    .where(eq(planActions.planId, planId))
    .limit(1);
  return !chantier && !action;
};

const dernierDiagnostic = (tx: Tx, entrepriseId: string) =>
  tx
    .select({
      contexte: diagnosticProjets.contexte,
      revue: diagnosticProjets.revue,
      rapport: diagnosticProjets.rapport,
    })
    .from(diagnosticProjets)
    .where(
      and(
        eq(diagnosticProjets.instanceId, currentInstance),
        eq(diagnosticProjets.entrepriseId, entrepriseId),
      ),
    )
    .orderBy(desc(diagnosticProjets.updatedAt))
    .limit(1);

// Marc demande un premier jet : l'exécuteur le rédige à son prochain passage. Seul un plan vide et
// non figé en reçoit un, et une demande en cours n'est pas doublée.
export async function demanderBrouillon(
  db: Executor,
  instance: Instance,
  planId: string,
  entree: EntreeBrouillon,
): Promise<BrouillonDemande> {
  verifier(instance);
  return withInstance(db, instance.id, async (tx) => {
    const [plan] = await tx
      .select()
      .from(plansAction)
      .where(and(eq(plansAction.id, planId), eq(plansAction.instanceId, instance.id)));
    if (!plan) throw new PlanIntrouvable();
    if (estFige(plan)) throw new PlanInvalide(MESSAGE_FIGE);
    if (plan.brouillon?.statut === 'demandee') return plan.brouillon;
    if (!(await planEstVide(tx, planId)))
      throw new PlanInvalide('Le plan contient déjà du travail.');
    const texte = (entree.texte ?? '').trim();
    if (entree.source === 'diagnostic') {
      if (plan.nature !== 'commercial')
        throw new PlanInvalide('Le diagnostic se lit depuis le plan commercial.');
      const [d] = plan.entrepriseId ? await dernierDiagnostic(tx, plan.entrepriseId) : [];
      if (!d) throw new PlanInvalide('Aucun diagnostic trouvé pour cette entreprise.');
    } else if (!texte) {
      throw new PlanInvalide('Collez les notes à partir desquelles rédiger le plan.');
    }
    const demande: BrouillonDemande = {
      statut: 'demandee',
      source: entree.source,
      demandeLe: new Date().toISOString(),
      ...(entree.source === 'notes' ? { texte: texte.slice(0, MAX_NOTES) } : {}),
      ...(entree.consigne?.trim() ? { consigne: entree.consigne.trim().slice(0, 1000) } : {}),
    };
    await tx.update(plansAction).set({ brouillon: demande }).where(eq(plansAction.id, planId));
    return demande;
  });
}

// Efface la demande en cours ou son échec.
export async function annulerBrouillon(db: Executor, instance: Instance, planId: string) {
  verifier(instance);
  return withInstance(db, instance.id, async (tx) => {
    const lignes = await tx
      .update(plansAction)
      .set({ brouillon: null })
      .where(and(eq(plansAction.id, planId), eq(plansAction.instanceId, instance.id)))
      .returning({ id: plansAction.id });
    if (lignes.length === 0) throw new PlanIntrouvable();
    return { ok: true };
  });
}

// Les demandes en attente, avec de quoi rédiger : le diagnostic de l'entreprise ou les notes collées.
export async function brouillonsAPreparer(tx: Tx) {
  const plans = await tx
    .select()
    .from(plansAction)
    .where(
      and(
        eq(plansAction.instanceId, currentInstance),
        sql`${plansAction.brouillon}->>'statut' = 'demandee'`,
      ),
    )
    .limit(PAR_PASSAGE);
  const out = [];
  for (const p of plans) {
    const demande = p.brouillon!;
    let contexte = demande.texte ?? '';
    if (demande.source === 'diagnostic' && p.entrepriseId) {
      const [d] = await dernierDiagnostic(tx, p.entrepriseId);
      if (!d) continue;
      contexte = [
        d.contexte ? `Contexte : ${d.contexte}` : '',
        d.revue
          ? `Revue (préconisations, plan d'action, conclusion) : ${JSON.stringify(d.revue).slice(0, MAX_REVUE)}`
          : '',
        d.rapport ? `Extrait du rapport : ${d.rapport.slice(0, MAX_RAPPORT)}` : '',
      ]
        .filter(Boolean)
        .join('\n');
    }
    out.push({
      id: p.id,
      titre: p.titre,
      nature: p.nature,
      demarrage: p.demarrage,
      source: demande.source,
      consigne: demande.consigne ?? '',
      contexte,
    });
  }
  return out;
}

// Reçoit le retour de Claude. Sans demande en cours (annulée entre-temps), il est ignoré. Une
// proposition inutilisable ou un plan devenu non vide ne casse rien : la demande passe en échec.
export async function poserBrouillon(
  tx: Tx,
  instance: Instance,
  planId: string,
  resultat: { propose: PropositionPlan } | { erreur: string },
): Promise<boolean> {
  const [plan] = await tx
    .select({ brouillon: plansAction.brouillon })
    .from(plansAction)
    .where(and(eq(plansAction.instanceId, currentInstance), eq(plansAction.id, planId)));
  const demande = plan?.brouillon;
  if (demande?.statut !== 'demandee') return false;
  const echec = (erreur: string) =>
    tx
      .update(plansAction)
      .set({ brouillon: { ...demande, statut: 'echec', erreur } })
      .where(eq(plansAction.id, planId));
  if ('erreur' in resultat) {
    await echec(resultat.erreur);
    return true;
  }
  try {
    await remplirPlanTx(tx, instance, planId, resultat.propose);
  } catch (e) {
    if (e instanceof PlanInvalide) await echec(e.message);
    else if (e instanceof ZodError) await echec('Claude a rendu un plan inutilisable. Réessayez.');
    else throw e;
    return true;
  }
  await tx.update(plansAction).set({ brouillon: null }).where(eq(plansAction.id, planId));
  return true;
}
