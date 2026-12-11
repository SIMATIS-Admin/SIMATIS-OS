import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import type { Executor, Tx } from '../db.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { estFige, MESSAGE_FIGE } from './cycle.js';
import { jour } from './saisie.js';
import {
  CAMPS,
  planActeurs,
  planActions,
  planChantiers,
  planJalons,
  planResponsabilites,
  plansAction,
  ROLES_RACI,
  TYPES_JALON,
} from './schema.js';
import { PlanIntrouvable, PlanInvalide, toucherPlan, verifier } from './service.js';

const JOUR = 864e5;
const texte = (max: number) => z.string().trim().min(1).max(max);
const mois = z.number().int().min(1).max(60);

const actionBase = {
  titre: texte(200),
  livrable: texte(500).optional(),
  // Dates en mois à partir du démarrage du plan (M1 = le mois du démarrage), ou en dates exactes
  // (reprise de l'atelier). Les dates exactes l'emportent.
  debutMois: mois.optional(),
  dureeMois: mois.optional(),
  debut: jour.optional(),
  fin: jour.optional(),
  continue: z.boolean().optional(),
};

// Le premier jet d'un plan : ce que Claude propose, ou ce que l'export de l'atelier donne. Les bornes
// protègent le plan d'une réponse démesurée.
export const propositionPlanSchema = z.object({
  acteurs: z
    .array(z.object({ nom: texte(200), camp: z.enum(CAMPS), domaine: texte(200).optional() }))
    .max(30)
    .default([]),
  chantiers: z
    .array(
      z.object({
        titre: texte(200),
        actions: z
          .array(
            z.object({
              ...actionBase,
              responsables: z
                .array(z.object({ acteur: texte(200), role: z.enum(ROLES_RACI) }))
                .max(8)
                .optional(),
              sousActions: z.array(z.object(actionBase)).max(10).optional(),
            }),
          )
          .max(30),
      }),
    )
    .min(1)
    .max(12),
  jalons: z
    .array(
      z.object({
        libelle: texte(200),
        mois,
        type: z.enum(TYPES_JALON).optional(),
        // Le titre d'une action du plan : le jalon la suit si elle est trouvée.
        action: texte(200).optional(),
      }),
    )
    .max(40)
    .default([]),
});
export type PropositionPlan = z.input<typeof propositionPlanSchema>;

const jourDe = (ms: number) => new Date(ms).toISOString().slice(0, 10);

// Premier jour du mois `n` du plan : le mois 1 est celui du démarrage, le suivant tombe le même jour
// du mois (ramené au dernier jour quand le mois est plus court).
export function debutDuMois(demarrage: string, n: number): string {
  const [a, m, j] = demarrage.split('-').map(Number) as [number, number, number];
  const dernier = new Date(Date.UTC(a, m - 1 + (n - 1) + 1, 0)).getUTCDate();
  return jourDe(Date.UTC(a, m - 1 + (n - 1), Math.min(j, dernier)));
}
const finDuMois = (demarrage: string, n: number) =>
  jourDe(Date.parse(debutDuMois(demarrage, n + 1)) - JOUR);

type Dates = { debut: string | null; fin: string | null };
function datesDe(
  a: {
    debutMois?: number | undefined;
    dureeMois?: number | undefined;
    debut?: string | undefined;
    fin?: string | undefined;
    continue?: boolean | undefined;
  },
  demarrage: string,
): Dates {
  const debut = a.debut ?? (a.debutMois ? debutDuMois(demarrage, a.debutMois) : null);
  let fin = a.fin ?? null;
  if (!fin && !a.continue && a.debutMois)
    fin = finDuMois(demarrage, a.debutMois + (a.dureeMois ?? 1) - 1);
  if (debut && fin && fin < debut) fin = debut;
  return { debut, fin };
}

const premierDuMoisSuivant = (maintenant: Date) =>
  jourDe(Date.UTC(maintenant.getUTCFullYear(), maintenant.getUTCMonth() + 1, 1));

// Écrit le premier jet dans un plan vide, en une seule transaction : rien n'est laissé à moitié.
export async function remplirPlanTx(
  tx: Tx,
  instance: Instance,
  planId: string,
  entree: PropositionPlan,
  maintenant = new Date(),
): Promise<void> {
  const proposition = propositionPlanSchema.parse(entree);
  const [plan] = await tx
    .select()
    .from(plansAction)
    .where(and(eq(plansAction.id, planId), eq(plansAction.instanceId, instance.id)));
  if (!plan) throw new PlanIntrouvable();
  if (estFige(plan)) throw new PlanInvalide(MESSAGE_FIGE);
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
  if (chantier || action) throw new PlanInvalide('Le plan contient déjà du travail.');

  const demarrage = plan.demarrage ?? premierDuMoisSuivant(maintenant);
  if (!plan.demarrage)
    await tx
      .update(plansAction)
      .set({ demarrage, demarrageConfirme: false })
      .where(eq(plansAction.id, planId));

  const base = { instanceId: instance.id, planId };
  const acteurs = new Map<string, string>();
  for (const a of proposition.acteurs) {
    if (acteurs.has(a.nom)) continue;
    const [ligne] = await tx
      .insert(planActeurs)
      .values({ ...base, camp: a.camp, libelle: a.nom, domaine: a.domaine ?? null })
      .returning({ id: planActeurs.id });
    acteurs.set(a.nom, ligne!.id);
  }

  const actions = new Map<string, string>();
  let numero = 0;
  for (const c of proposition.chantiers) {
    numero += 1;
    const [ch] = await tx
      .insert(planChantiers)
      .values({ ...base, numero, titre: c.titre, ordre: numero })
      .returning({ id: planChantiers.id });
    let rang = 0;
    for (const a of c.actions) {
      rang += 1;
      const ref = `${numero}.${rang}`;
      const [ligne] = await tx
        .insert(planActions)
        .values({
          ...base,
          chantierId: ch!.id,
          ref,
          titre: a.titre,
          livrable: a.livrable ?? null,
          continue: a.continue ?? false,
          ordre: rang,
          ...datesDe(a, demarrage),
        })
        .returning({ id: planActions.id });
      if (!actions.has(a.titre)) actions.set(a.titre, ligne!.id);
      for (const r of a.responsables ?? []) {
        const acteurId = acteurs.get(r.acteur);
        if (acteurId)
          await tx
            .insert(planResponsabilites)
            .values({ instanceId: instance.id, actionId: ligne!.id, acteurId, role: r.role });
      }
      let sousRang = 0;
      for (const s of a.sousActions ?? []) {
        sousRang += 1;
        await tx.insert(planActions).values({
          ...base,
          chantierId: ch!.id,
          parentId: ligne!.id,
          ref: `${ref}.${sousRang}`,
          titre: s.titre,
          livrable: s.livrable ?? null,
          continue: s.continue ?? false,
          ordre: sousRang,
          ...datesDe(s, demarrage),
        });
      }
    }
  }

  for (const j of proposition.jalons)
    await tx.insert(planJalons).values({
      ...base,
      date: debutDuMois(demarrage, j.mois),
      libelle: j.libelle,
      type: j.type ?? 'jalon',
      actionId: j.action ? (actions.get(j.action) ?? null) : null,
    });
  await toucherPlan(tx, planId);
}

export async function remplirPlan(
  db: Executor,
  instance: Instance,
  planId: string,
  proposition: PropositionPlan,
  maintenant = new Date(),
): Promise<void> {
  verifier(instance);
  await withInstance(db, instance.id, (tx) =>
    remplirPlanTx(tx, instance, planId, proposition, maintenant),
  );
}

const exportAtelier = z.object({
  schema: z.literal('simatis-os/plan-action-brouillon'),
  taches: z
    .array(
      z.object({
        titre: texte(200),
        echeance: jour.optional(),
        bloc: z.string().trim().max(200).optional(),
        responsable: z.string().trim().max(200).optional(),
        indicateur: z.string().trim().max(500).optional(),
      }),
    )
    .max(300),
});

// Un responsable qui évoque le client ou son dirigeant est du camp client ; les autres, de SIMATIS.
const campDe = (nom: string) =>
  /client|dirigeant|direction|g[ée]rant/i.test(nom) ? 'client' : 'simatis';

// L'export « plan d'action brouillon » de l'atelier stratégique, repris tel quel : un chantier par
// bloc, une action par tâche dont l'échéance donne la fin.
export function propositionDepuisAtelier(json: unknown): z.input<typeof propositionPlanSchema> {
  const lu = exportAtelier.safeParse(json);
  if (!lu.success)
    throw new PlanInvalide("Ce fichier n'est pas un export de l'atelier stratégique.");
  if (lu.data.taches.length === 0) throw new PlanInvalide('Aucune tâche dans cet export.');
  const acteurs = new Map<string, { nom: string; camp: (typeof CAMPS)[number] }>();
  const blocs = new Map<string, z.input<typeof propositionPlanSchema>['chantiers'][number]>();
  for (const t of lu.data.taches) {
    const bloc = t.bloc || 'Actions';
    if (!blocs.has(bloc)) blocs.set(bloc, { titre: bloc, actions: [] });
    const responsable = t.responsable || '';
    if (responsable && !acteurs.has(responsable))
      acteurs.set(responsable, { nom: responsable, camp: campDe(responsable) });
    blocs.get(bloc)!.actions.push({
      titre: t.titre,
      ...(t.echeance ? { fin: t.echeance } : {}),
      ...(t.indicateur ? { livrable: `Indicateur : ${t.indicateur}` } : {}),
      ...(responsable ? { responsables: [{ acteur: responsable, role: 'R' as const }] } : {}),
    });
  }
  return { acteurs: [...acteurs.values()], chantiers: [...blocs.values()], jalons: [] };
}

export async function importerAtelier(
  db: Executor,
  instance: Instance,
  planId: string,
  json: unknown,
): Promise<void> {
  return remplirPlan(db, instance, planId, propositionDepuisAtelier(json));
}
