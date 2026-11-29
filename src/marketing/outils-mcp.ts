import { and, desc, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { entreprises } from '../crm/schema.js';
import { currentInstance } from '../db/columns.js';
import { registerTool, type ToolCtx } from '../mcp/tools.js';
import { jourDe } from '../pilotage/realisees.js';
import { getExecution } from '../routines/service.js';
import { marketingActif } from './actif.js';
import {
  contenuPlanSchema,
  joursAPreparer,
  propositionSchema,
  themeDuJour,
  type PropositionPublication,
} from './contenu.js';
import { marketingDemandes, marketingPublications } from './schema.js';
import { deposerBrouillon, plans, poserPlan } from './service.js';

const executionId = z.uuid().describe("Identifiant de l'exécution de routine en cours");
const REPLI = 'Thème de remplacement : aucun thème prévu ce jour-là';
const RECENTES = 20;

// Ce que ce passage doit faire. Une demande du pilote restée en attente (passage échoué) ne
// détourne pas le passage planifié, qui prépare toujours la semaine suivante.
async function passage({ instance, tx }: ToolCtx, id: string) {
  if (!marketingActif(instance)) throw new Error('Pas de marketing dans cette instance');
  const execution = await getExecution(tx, id);
  if (execution.routine !== 'marketing' || execution.statut !== 'en_cours')
    throw new Error("Cette exécution n'est pas une préparation de publications en cours");
  const [demande] =
    execution.demandePar === 'planification'
      ? []
      : await tx
          .select()
          .from(marketingDemandes)
          .where(eq(marketingDemandes.instanceId, currentInstance));
  const { actif } = await plans(tx);
  return {
    plan: actif,
    mode: !actif || demande?.plan ? ('plan' as const) : ('semaine' as const),
    jours: joursAPreparer(jourDe(new Date()), demande?.semaine ?? null),
  };
}

const pris = async (tx: ToolCtx['tx'], jours: string[]) =>
  jours.length === 0
    ? new Set<string>()
    : new Set(
        (
          await tx
            .select({ jour: marketingPublications.jour })
            .from(marketingPublications)
            .where(
              and(
                eq(marketingPublications.instanceId, currentInstance),
                inArray(marketingPublications.jour, jours),
              ),
            )
        ).map((r) => r.jour),
      );

const finirDemande = (tx: ToolCtx['tx']) =>
  tx.delete(marketingDemandes).where(eq(marketingDemandes.instanceId, currentInstance));

// Une publication ne doit pas nommer un client : tout nom d'entreprise de la base est signalé.
function nomsCites(p: PropositionPublication, noms: string[]): string[] {
  const v = p.visuel;
  const tout = [p.texte, v?.titre, v?.sousTitre, ...(v?.pages ?? [])].filter(Boolean).join('\n');
  return noms.filter((nom) => {
    const motif = nom.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return (
      nom.trim().length >= 4 &&
      new RegExp(`(?<![\\p{L}\\p{N}])${motif}(?![\\p{L}\\p{N}])`, 'iu').test(tout)
    );
  });
}

registerTool({
  name: 'marketing_contexte',
  description:
    'Ce que la routine Publications doit faire : proposer un plan, ou préparer les jours libres.',
  input: z.object({ executionId }),
  scope: 'instance',
  handler: async (ctx, input) => {
    const p = await passage(ctx, input.executionId);
    const deja = await pris(ctx.tx, p.jours);
    const recentes = await ctx.tx
      .select({
        jour: marketingPublications.jour,
        theme: marketingPublications.theme,
        texte: marketingPublications.texte,
      })
      .from(marketingPublications)
      .where(eq(marketingPublications.instanceId, currentInstance))
      .orderBy(desc(marketingPublications.jour))
      .limit(RECENTES);
    return {
      mode: p.mode,
      plan: p.plan,
      jours:
        p.mode === 'plan'
          ? []
          : p.jours
              .filter((j) => !deja.has(j))
              .map((jour) => {
                const t = themeDuJour(p.plan?.themes ?? [], jour);
                return { jour, theme: t?.theme ?? null, repli: t?.repli ?? false };
              }),
      recentes,
    };
  },
});

registerTool({
  name: 'marketing_deposer_plan',
  description:
    'Dépose un plan. Sans plan actif, il est appliqué (à relire) et la semaine reste à préparer ; sinon il reste un brouillon que le pilote adopte ou écarte.',
  input: z.object({ executionId, plan: contenuPlanSchema }),
  scope: 'instance',
  handler: async (ctx, input) => {
    const p = await passage(ctx, input.executionId);
    if (!p.plan) {
      await poserPlan(ctx.tx, 'actif', input.plan, true);
      // La semaine demandée reste à préparer dans ce même passage.
      await ctx.tx
        .update(marketingDemandes)
        .set({ plan: false })
        .where(eq(marketingDemandes.instanceId, currentInstance));
      return { depose: 'actif', suite: 'Rappelle marketing_contexte et prépare la semaine.' };
    }
    await deposerBrouillon(ctx.tx, input.plan);
    await finirDemande(ctx.tx);
    return { depose: 'brouillon' };
  },
});

registerTool({
  name: 'marketing_deposer_publications',
  description: 'Dépose les publications préparées, une par jour libre. Rien n’est remplacé.',
  input: z.object({ executionId, publications: z.array(propositionSchema).min(1).max(5) }),
  scope: 'instance',
  handler: async (ctx, input) => {
    const p = await passage(ctx, input.executionId);
    if (!p.plan) throw new Error('Aucun plan actif : proposez d’abord un plan');
    const noms = (
      await ctx.tx
        .select({ nom: entreprises.nom })
        .from(entreprises)
        .where(eq(entreprises.instanceId, currentInstance))
    ).map((r) => r.nom);
    const deposees: string[] = [];
    const ignorees: { jour: string; raison: string }[] = [];
    for (const proposition of input.publications) {
      const { jour } = proposition;
      if (!p.jours.includes(jour)) {
        ignorees.push({ jour, raison: 'Jour hors de la préparation demandée' });
        continue;
      }
      const alertes = [
        ...proposition.aVerifier,
        ...(themeDuJour(p.plan.themes, jour)?.repli ? [REPLI] : []),
        ...nomsCites(proposition, noms).map((n) => `Cite un nom présent dans votre base : ${n}`),
      ];
      const [posee] = await ctx.tx
        .insert(marketingPublications)
        .values({
          ...proposition,
          instanceId: currentInstance,
          aVerifier: alertes,
          origine: 'claude',
        })
        .onConflictDoNothing()
        .returning({ jour: marketingPublications.jour });
      if (posee) deposees.push(jour);
      else ignorees.push({ jour, raison: 'Une publication existe déjà ce jour-là' });
    }
    await finirDemande(ctx.tx);
    return { deposees, ignorees };
  },
});
