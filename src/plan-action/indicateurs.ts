import { and, asc, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import type { Executor, Tx } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { listInstances } from '../instances/service.js';
import { CATALOGUE, mesurerPlan } from './mesures-plan.js';
import { debutPeriode, FREQUENCES, periodesJusqua, periodeSuivante } from './periodes.js';
import {
  MESURES_INDICATEUR,
  planIndicateurs,
  planReleves,
  plansAction,
  SENS_INDICATEUR,
  UNITES_INDICATEUR,
  type PlanIndicateur,
} from './schema.js';
import {
  PlanIntrouvable,
  PlanInvalide,
  planActionActif,
  toucherPlan,
  verifier,
} from './service.js';
import { aujourdhuiParis } from './suivi.js';
import { jourFr, tracer } from './trace.js';

export class IndicateurIntrouvable extends Error {
  constructor(message = 'Indicateur introuvable dans ce plan') {
    super(message);
  }
}

const MAX_INDICATEURS = 20;
// Un écart de moins de 2 % d'une période à l'autre se lit « stable ».
const SEUIL_STABLE = 0.02;
const FREQUENCE_MOT = { semaine: 'par semaine', mois: 'par mois', trimestre: 'par trimestre' };

export type ReleveLigne = { periode: string; valeur: number; origine: 'auto' | 'manuel' };
export type Tendance = 'hausse' | 'baisse' | 'stable';
export type IndicateurVue = PlanIndicateur & {
  releves: ReleveLigne[];
  derniere: { periode: string; valeur: number } | null;
  // Dernière période terminée contre la précédente ; null tant qu'il n'y en a pas deux.
  tendance: Tendance | null;
  // La tendance va dans le sens voulu ; null si stable ou sans tendance.
  favorable: boolean | null;
  // Part du chemin fait entre la valeur de départ et la cible, en %.
  progression: number | null;
};

const creation = z.object({
  libelle: z.string().trim().min(1, 'Le libellé est obligatoire').max(200),
  mesure: z.enum(MESURES_INDICATEUR, { error: 'Mesure inconnue' }),
  unite: z.enum(UNITES_INDICATEUR).optional(),
  frequence: z.enum(FREQUENCES).optional(),
  sens: z.enum(SENS_INDICATEUR).optional(),
  cible: z.number().nullish(),
  valeurDepart: z.number().nullish(),
  debut: z.iso.date('Date de début invalide').optional(),
});
const modification = creation
  .pick({ libelle: true, sens: true, cible: true, valeurDepart: true })
  .partial();
const saisie = z.object({
  periode: z.iso.date('Période invalide'),
  valeur: z.number('Valeur invalide'),
});

const lire = <T>(schema: z.ZodType<T>, valeurs: unknown, repli: string): T => {
  const r = schema.safeParse(valeurs);
  if (!r.success) throw new PlanInvalide(r.error.issues[0]?.message ?? repli);
  return r.data;
};

async function exigerPlan(tx: Tx, instance: Instance, planId: string) {
  const [plan] = await tx
    .select({ nature: plansAction.nature, statut: plansAction.statut })
    .from(plansAction)
    .where(and(eq(plansAction.id, planId), eq(plansAction.instanceId, instance.id)));
  if (!plan) throw new PlanIntrouvable();
  return plan;
}

async function lireIndicateur(tx: Tx, planId: string, indId: string): Promise<PlanIndicateur> {
  const [ind] = await tx
    .select()
    .from(planIndicateurs)
    .where(and(eq(planIndicateurs.id, indId), eq(planIndicateurs.planId, planId)));
  if (!ind) throw new IndicateurIntrouvable();
  return ind;
}

const SUIVIS = ['valide', 'actif'] as const;
const estSuivi = (statut: string) => (SUIVIS as readonly string[]).includes(statut);

function lireTendance(
  releves: ReleveLigne[],
  ind: PlanIndicateur,
  aujourdhui: string,
): Pick<IndicateurVue, 'tendance' | 'favorable'> {
  const courante = debutPeriode(aujourdhui, ind.frequence);
  const terminees = releves.filter((r) => r.periode < courante);
  const [avant, apres] = terminees.slice(-2);
  if (!avant || !apres) return { tendance: null, favorable: null };
  const ecart = apres.valeur - avant.valeur;
  const relatif =
    avant.valeur === 0 ? (ecart === 0 ? 0 : Math.sign(ecart)) : ecart / Math.abs(avant.valeur);
  const tendance: Tendance =
    Math.abs(relatif) < SEUIL_STABLE ? 'stable' : ecart > 0 ? 'hausse' : 'baisse';
  return {
    tendance,
    favorable: tendance === 'stable' ? null : (tendance === 'hausse') === (ind.sens === 'hausse'),
  };
}

function enVue(ind: PlanIndicateur, releves: ReleveLigne[], aujourdhui: string): IndicateurVue {
  const derniere = releves.at(-1) ?? null;
  const depart = ind.valeurDepart ?? releves[0]?.valeur ?? null;
  const progression =
    derniere && ind.cible !== null && depart !== null && ind.cible !== depart
      ? Math.round(((derniere.valeur - depart) / (ind.cible - depart)) * 100)
      : null;
  return {
    ...ind,
    releves,
    derniere: derniere && { periode: derniere.periode, valeur: derniere.valeur },
    ...lireTendance(releves, ind, aujourdhui),
    progression,
  };
}

// Les indicateurs du plan avec leurs relevés (du plus ancien au plus récent), dans une transaction
// déjà ouverte sur l'espace du plan.
export async function indicateursDuPlan(
  tx: Tx,
  planId: string,
  aujourdhui: string,
): Promise<IndicateurVue[]> {
  const indicateurs = await tx
    .select()
    .from(planIndicateurs)
    .where(eq(planIndicateurs.planId, planId))
    .orderBy(asc(planIndicateurs.createdAt));
  if (indicateurs.length === 0) return [];
  const lignes = await tx
    .select({
      indicateurId: planReleves.indicateurId,
      periode: planReleves.periode,
      valeur: planReleves.valeur,
      origine: planReleves.origine,
    })
    .from(planReleves)
    .where(
      inArray(
        planReleves.indicateurId,
        indicateurs.map((i) => i.id),
      ),
    )
    .orderBy(asc(planReleves.periode));
  return indicateurs.map((ind) =>
    enVue(
      ind,
      lignes
        .filter((l) => l.indicateurId === ind.id)
        .map((l) => ({ periode: l.periode, valeur: l.valeur, origine: l.origine })),
      aujourdhui,
    ),
  );
}

export async function listerIndicateurs(
  db: Executor,
  instance: Instance,
  planId: string,
  maintenant: Date = new Date(),
): Promise<IndicateurVue[]> {
  verifier(instance);
  return withInstance(db, instance.id, async (tx) => {
    await exigerPlan(tx, instance, planId);
    return indicateursDuPlan(tx, planId, aujourdhuiParis(maintenant));
  });
}

// Mesure et enregistre les périodes d'un indicateur du catalogue. Les mesures de période se rattrapent
// depuis le début ; seuls les relevés manquants et les deux derniers (données arrivées en retard) sont
// recalculés. Les mesures d'instant n'ont que la période en cours. Un relevé saisi à la main est
// laissé tel quel.
async function releverIndicateur(
  tx: Tx,
  instanceId: string,
  planId: string,
  ind: PlanIndicateur,
  maintenant: Date,
): Promise<void> {
  if (ind.mesure === 'manuelle') return;
  const aujourdhui = aujourdhuiParis(maintenant);
  let periodes = periodesJusqua(ind.debut, aujourdhui, ind.frequence);
  if (CATALOGUE[ind.mesure].nature === 'instant') periodes = periodes.slice(-1);
  else {
    const connues = new Set(
      (
        await tx
          .select({ periode: planReleves.periode })
          .from(planReleves)
          .where(eq(planReleves.indicateurId, ind.id))
      ).map((r) => r.periode),
    );
    const recentes = new Set(periodes.slice(-2));
    periodes = periodes.filter((p) => !connues.has(p) || recentes.has(p));
  }
  for (const periode of periodes) {
    const valeur = await mesurerPlan(
      tx,
      instanceId,
      planId,
      ind.mesure,
      periode,
      periodeSuivante(periode, ind.frequence),
    );
    await tx
      .insert(planReleves)
      .values({
        instanceId: currentInstance,
        indicateurId: ind.id,
        periode,
        valeur,
        origine: 'auto',
      })
      .onConflictDoUpdate({
        target: [planReleves.indicateurId, planReleves.periode],
        set: { valeur, updatedAt: new Date() },
        setWhere: eq(planReleves.origine, 'auto'),
      });
  }
}

// Relève tous les indicateurs automatiques d'un plan validé ou actif ; rien pour les autres.
// Renvoie le nombre d'indicateurs relevés.
export async function releverPlan(
  db: Executor,
  instance: Instance,
  planId: string,
  maintenant: Date = new Date(),
): Promise<number> {
  verifier(instance);
  return withInstance(db, instance.id, async (tx) => {
    const plan = await exigerPlan(tx, instance, planId);
    if (plan.nature !== 'formel' || !estSuivi(plan.statut)) return 0;
    const indicateurs = await tx
      .select()
      .from(planIndicateurs)
      .where(eq(planIndicateurs.planId, planId))
      .orderBy(asc(planIndicateurs.createdAt));
    for (const ind of indicateurs)
      await releverIndicateur(tx, instance.id, planId, ind, maintenant);
    return indicateurs.filter((i) => i.mesure !== 'manuelle').length;
  });
}

// Le passage qui fait vivre les indicateurs : tous les plans validés ou actifs des espaces qui ont le
// module. Une erreur sur un plan n'empêche pas les autres. Renvoie le nombre de plans relevés.
export async function releverTous(
  db: Executor,
  maintenant: Date = new Date(),
  surErreur: (erreur: unknown) => void = () => {},
): Promise<number> {
  let n = 0;
  for (const instance of (await listInstances(db)).filter(planActionActif)) {
    const plans = await withInstance(db, instance.id, (tx) =>
      tx
        .selectDistinct({ id: plansAction.id })
        .from(planIndicateurs)
        .innerJoin(plansAction, eq(plansAction.id, planIndicateurs.planId))
        .where(
          and(
            eq(planIndicateurs.instanceId, currentInstance),
            eq(plansAction.nature, 'formel'),
            inArray(plansAction.statut, [...SUIVIS]),
          ),
        ),
    );
    for (const { id } of plans) {
      try {
        await releverPlan(db, instance, id, maintenant);
        n++;
      } catch (e) {
        surErreur(e);
      }
    }
  }
  return n;
}

export async function creerIndicateur(
  db: Executor,
  instance: Instance,
  planId: string,
  valeurs: unknown,
  maintenant: Date = new Date(),
): Promise<PlanIndicateur> {
  verifier(instance);
  const v = lire(creation, valeurs, 'Indicateur invalide');
  return withInstance(db, instance.id, async (tx) => {
    const plan = await exigerPlan(tx, instance, planId);
    if (plan.nature !== 'formel')
      throw new PlanInvalide('Seul un plan formel suit des indicateurs.');
    const existants = await tx
      .select({ id: planIndicateurs.id })
      .from(planIndicateurs)
      .where(eq(planIndicateurs.planId, planId));
    if (existants.length >= MAX_INDICATEURS)
      throw new PlanInvalide(`Un plan suit ${MAX_INDICATEURS} indicateurs au plus.`);
    const frequence = v.frequence ?? 'mois';
    const [ind] = await tx
      .insert(planIndicateurs)
      .values({
        instanceId: currentInstance,
        planId,
        libelle: v.libelle,
        mesure: v.mesure,
        // Le catalogue impose son unité ; seule la saisie manuelle choisit la sienne.
        unite: v.mesure === 'manuelle' ? (v.unite ?? 'nombre') : CATALOGUE[v.mesure].unite,
        frequence,
        sens: v.sens ?? 'hausse',
        cible: v.cible ?? null,
        valeurDepart: v.valeurDepart ?? null,
        debut: v.debut ?? aujourdhuiParis(maintenant),
      })
      .returning();
    await toucherPlan(tx, planId);
    const nom = v.mesure === 'manuelle' ? 'saisie manuelle' : CATALOGUE[v.mesure].libelle;
    await tracer(
      tx,
      planId,
      () => `Indicateur ajouté : « ${v.libelle} » (${nom}, ${FREQUENCE_MOT[frequence]})`,
    );
    if (estSuivi(plan.statut)) await releverIndicateur(tx, instance.id, planId, ind!, maintenant);
    return ind!;
  });
}

const valeurTexte = (v: number | null) => (v === null ? 'vide' : String(v));

export async function modifierIndicateur(
  db: Executor,
  instance: Instance,
  planId: string,
  indId: string,
  valeurs: unknown,
): Promise<PlanIndicateur> {
  verifier(instance);
  const v = lire(modification, valeurs, 'Indicateur invalide');
  return withInstance(db, instance.id, async (tx) => {
    await exigerPlan(tx, instance, planId);
    const avant = await lireIndicateur(tx, planId, indId);
    const patch: Partial<PlanIndicateur> = {};
    if (v.libelle !== undefined) patch.libelle = v.libelle;
    if (v.sens !== undefined) patch.sens = v.sens;
    if (v.cible !== undefined) patch.cible = v.cible;
    if (v.valeurDepart !== undefined) patch.valeurDepart = v.valeurDepart;
    if (Object.keys(patch).length === 0) return avant;
    const [ind] = await tx
      .update(planIndicateurs)
      .set({ ...patch, updatedAt: new Date() })
      .where(eq(planIndicateurs.id, indId))
      .returning();
    await toucherPlan(tx, planId);
    await tracer(tx, planId, () => {
      const parties: string[] = [];
      if (patch.libelle !== undefined && patch.libelle !== avant.libelle)
        parties.push(`libellé « ${avant.libelle} » → « ${patch.libelle} »`);
      if (patch.sens !== undefined && patch.sens !== avant.sens)
        parties.push(`sens ${avant.sens} → ${patch.sens}`);
      if (patch.cible !== undefined && patch.cible !== avant.cible)
        parties.push(`cible ${valeurTexte(avant.cible)} → ${valeurTexte(patch.cible)}`);
      if (patch.valeurDepart !== undefined && patch.valeurDepart !== avant.valeurDepart)
        parties.push(
          `valeur de départ ${valeurTexte(avant.valeurDepart)} → ${valeurTexte(patch.valeurDepart)}`,
        );
      return parties.length ? `Indicateur « ${avant.libelle} » : ${parties.join(' ; ')}` : null;
    });
    return ind!;
  });
}

export async function supprimerIndicateur(
  db: Executor,
  instance: Instance,
  planId: string,
  indId: string,
): Promise<void> {
  verifier(instance);
  await withInstance(db, instance.id, async (tx) => {
    await exigerPlan(tx, instance, planId);
    const ind = await lireIndicateur(tx, planId, indId);
    await tx.delete(planIndicateurs).where(eq(planIndicateurs.id, indId));
    await toucherPlan(tx, planId);
    await tracer(tx, planId, () => `Indicateur supprimé : « ${ind.libelle} »`);
  });
}

// Un chiffre saisi pour la période qui contient `periode`. Il remplace le relevé de cette période et
// n'est plus jamais écrasé par le relevé automatique.
export async function saisirReleve(
  db: Executor,
  instance: Instance,
  planId: string,
  indId: string,
  valeurs: unknown,
): Promise<ReleveLigne> {
  verifier(instance);
  const v = lire(saisie, valeurs, 'Relevé invalide');
  return withInstance(db, instance.id, async (tx) => {
    await exigerPlan(tx, instance, planId);
    const ind = await lireIndicateur(tx, planId, indId);
    const periode = debutPeriode(v.periode, ind.frequence);
    await tx
      .insert(planReleves)
      .values({
        instanceId: currentInstance,
        indicateurId: indId,
        periode,
        valeur: v.valeur,
        origine: 'manuel',
      })
      .onConflictDoUpdate({
        target: [planReleves.indicateurId, planReleves.periode],
        set: { valeur: v.valeur, origine: 'manuel', updatedAt: new Date() },
      });
    await toucherPlan(tx, planId);
    await tracer(
      tx,
      planId,
      () =>
        `Relevé manuel de « ${ind.libelle} » pour la période du ${jourFr(periode)} : ${v.valeur}`,
    );
    return { periode, valeur: v.valeur, origine: 'manuel' };
  });
}

// Retire un chiffre saisi : le relevé automatique reprend la main au prochain passage.
export async function supprimerReleve(
  db: Executor,
  instance: Instance,
  planId: string,
  indId: string,
  periode: string,
): Promise<void> {
  verifier(instance);
  await withInstance(db, instance.id, async (tx) => {
    await exigerPlan(tx, instance, planId);
    const ind = await lireIndicateur(tx, planId, indId);
    const [releve] = await tx
      .select()
      .from(planReleves)
      .where(and(eq(planReleves.indicateurId, indId), eq(planReleves.periode, periode)));
    if (!releve) throw new IndicateurIntrouvable('Relevé introuvable pour cette période');
    if (releve.origine === 'auto')
      throw new PlanInvalide(
        'Un relevé automatique se recalcule tout seul : il ne se supprime pas.',
      );
    await tx.delete(planReleves).where(eq(planReleves.id, releve.id));
    await toucherPlan(tx, planId);
    await tracer(
      tx,
      planId,
      () => `Relevé manuel de « ${ind.libelle} » supprimé pour la période du ${jourFr(periode)}`,
    );
  });
}
