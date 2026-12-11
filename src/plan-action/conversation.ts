import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Executor, Tx } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import {
  appliquerOperations,
  decrire,
  operationSchema,
  referencesInconnues,
  rendrePlanTexte,
} from './conversation-ops.js';
import { estFige, MESSAGE_FIGE } from './cycle.js';
import {
  planActions,
  planChantiers,
  plansAction,
  type ConversationPlan,
  type MessagePlan,
} from './schema.js';
import { chargerPlan, PlanIntrouvable, PlanInvalide, verifier } from './service.js';

const PAR_PASSAGE = 3;
const MAX_MESSAGES = 30;
const FIL_POUR_CLAUDE = 8;
const MAX_QUESTION = 8000;

const vide = (): ConversationPlan => ({ messages: [], enCours: null });

// La réponse de Claude : un message et, éventuellement, des changements proposés (jeu fermé).
export const reponseClaudeSchema = z.object({
  texte: z.string().trim().min(1).max(3000),
  operations: z.array(operationSchema).max(12).default([]),
});
export type ReponseClaude = z.input<typeof reponseClaudeSchema>;

const garder = (c: ConversationPlan): ConversationPlan => ({
  ...c,
  messages: c.messages.slice(-MAX_MESSAGES),
});

// Charge le plan en le verrouillant : deux clics simultanés ne se marchent pas dessus.
async function chargerVerrouille(tx: Tx, instance: Instance, planId: string) {
  const [plan] = await tx
    .select()
    .from(plansAction)
    .where(and(eq(plansAction.id, planId), eq(plansAction.instanceId, instance.id)))
    .for('update');
  if (!plan) throw new PlanIntrouvable();
  return plan;
}
const enregistrer = (tx: Tx, planId: string, c: ConversationPlan) =>
  tx
    .update(plansAction)
    .set({ conversation: garder(c) })
    .where(eq(plansAction.id, planId));

// Marc écrit un changement : il part vers Claude, qui répond au prochain passage de l'exécuteur.
export async function ajouterQuestion(
  db: Executor,
  instance: Instance,
  planId: string,
  texte: string,
): Promise<ConversationPlan> {
  verifier(instance);
  return withInstance(db, instance.id, async (tx) => {
    const plan = await chargerVerrouille(tx, instance, planId);
    if (estFige(plan)) throw new PlanInvalide(MESSAGE_FIGE);
    const question = texte.trim().slice(0, MAX_QUESTION);
    if (!question) throw new PlanInvalide('Écrivez la modification souhaitée.');
    const conversation = plan.conversation ?? vide();
    if (conversation.enCours)
      throw new PlanInvalide('Claude répond encore : patientez un instant.');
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
    if (!chantier && !action)
      throw new PlanInvalide('Le plan est vide : demandez d’abord un premier jet.');
    const message: MessagePlan = {
      id: randomUUID(),
      de: 'marc',
      texte: question,
      creeLe: new Date().toISOString(),
    };
    const suivante: ConversationPlan = {
      messages: [...conversation.messages, message],
      enCours: { demandeLe: message.creeLe },
    };
    await enregistrer(tx, planId, suivante);
    return suivante;
  });
}

// Marc renonce à attendre Claude : la demande reste dans le fil, la conversation est libre.
export async function annulerDemande(db: Executor, instance: Instance, planId: string) {
  verifier(instance);
  return withInstance(db, instance.id, async (tx) => {
    const plan = await chargerVerrouille(tx, instance, planId);
    await enregistrer(tx, planId, { ...(plan.conversation ?? vide()), enCours: null });
    return { ok: true };
  });
}

// Les demandes en attente, avec le plan en texte et le fil récent : de quoi répondre.
export async function conversationsAPreparer(tx: Tx, instanceId: string) {
  const plans = await tx
    .select()
    .from(plansAction)
    .where(
      and(
        eq(plansAction.instanceId, currentInstance),
        sql`(${plansAction.conversation}->>'enCours') is not null`,
      ),
    )
    .limit(PAR_PASSAGE);
  const out = [];
  for (const p of plans) {
    const complet = await chargerPlan(tx, instanceId, p.id);
    out.push({
      id: p.id,
      titre: p.titre,
      nature: p.nature,
      plan: rendrePlanTexte(complet),
      messages: (p.conversation?.messages ?? [])
        .slice(-FIL_POUR_CLAUDE)
        .map((m) => ({ de: m.de, texte: m.texte })),
    });
  }
  return out;
}

// Reçoit le retour de Claude. Sans demande en cours (annulée entre-temps), il est ignoré. Une réponse
// inutilisable ou qui touche un élément absent du plan devient un échec : rien d'inapplicable n'est
// montré à Marc.
export async function poserReponse(
  tx: Tx,
  instance: Instance,
  planId: string,
  resultat: { reponse: ReponseClaude } | { erreur: string },
): Promise<boolean> {
  const plan = await chargerVerrouille(tx, instance, planId);
  const conversation = plan.conversation;
  if (!conversation?.enCours) return false;
  const echec = (erreur: string) =>
    enregistrer(tx, planId, { messages: conversation.messages, enCours: null, erreur });
  if ('erreur' in resultat) {
    await echec(resultat.erreur);
    return true;
  }
  const lu = reponseClaudeSchema.safeParse(resultat.reponse);
  if (!lu.success) {
    await echec('Claude a rendu une réponse inutilisable. Reformulez la demande.');
    return true;
  }
  const complet = await chargerPlan(tx, instance.id, planId);
  const inconnues = referencesInconnues(lu.data.operations, complet);
  if (inconnues.length > 0) {
    await echec(
      `Claude a proposé un changement sur un élément absent du plan (${inconnues.join(', ')}). Reformulez la demande.`,
    );
    return true;
  }
  const changements = lu.data.operations.map((o) => ({
    operation: o,
    resume: decrire(o, complet),
  }));
  const message: MessagePlan = {
    id: randomUUID(),
    de: 'claude',
    texte: lu.data.texte,
    creeLe: new Date().toISOString(),
    ...(changements.length > 0 ? { changements, statut: 'en_attente' as const } : {}),
  };
  await enregistrer(tx, planId, { messages: [...conversation.messages, message], enCours: null });
  return true;
}

function messageEnAttente(conversation: ConversationPlan | null, messageId: string) {
  const m = conversation?.messages.find((x) => x.id === messageId);
  if (!m) throw new PlanInvalide('Message introuvable.');
  if (m.statut !== 'en_attente') throw new PlanInvalide('Ces changements sont déjà traités.');
  return m;
}
const marquer = (c: ConversationPlan, messageId: string, patch: Partial<MessagePlan>) => ({
  ...c,
  messages: c.messages.map((m) => (m.id === messageId ? { ...m, ...patch } : m)),
});

// Marc applique les changements proposés, tous ou ceux qu'il a cochés. Tout ou rien : un échec laisse
// le plan intact et la proposition en attente.
export async function appliquerMessage(
  db: Executor,
  instance: Instance,
  planId: string,
  messageId: string,
  indices?: number[],
): Promise<{ ok: true }> {
  verifier(instance);
  return withInstance(db, instance.id, async (tx) => {
    const plan = await chargerVerrouille(tx, instance, planId);
    const conversation = plan.conversation ?? vide();
    const message = messageEnAttente(conversation, messageId);
    const changements = message.changements ?? [];
    const choisis = indices ?? changements.map((_, i) => i);
    if (choisis.length === 0) throw new PlanInvalide('Choisissez au moins un changement.');
    if (choisis.some((i) => !Number.isInteger(i) || i < 0 || i >= changements.length))
      throw new PlanInvalide('Changement inconnu.');
    const ordonnes = [...new Set(choisis)].sort((a, b) => a - b);
    // La raison : la dernière demande de Marc avant cette proposition.
    const rang = conversation.messages.findIndex((m) => m.id === messageId);
    const demande = conversation.messages
      .slice(0, rang)
      .reverse()
      .find((m) => m.de === 'marc');
    await appliquerOperations(
      tx,
      instance,
      planId,
      ordonnes.map((i) => operationSchema.parse(changements[i]!.operation)),
      demande?.texte,
    );
    await enregistrer(
      tx,
      planId,
      marquer(conversation, messageId, { statut: 'appliquee', appliquees: ordonnes }),
    );
    return { ok: true } as const;
  });
}

export async function ecarterMessage(
  db: Executor,
  instance: Instance,
  planId: string,
  messageId: string,
): Promise<{ ok: true }> {
  verifier(instance);
  return withInstance(db, instance.id, async (tx) => {
    const plan = await chargerVerrouille(tx, instance, planId);
    const conversation = plan.conversation ?? vide();
    messageEnAttente(conversation, messageId);
    await enregistrer(tx, planId, marquer(conversation, messageId, { statut: 'ecartee' }));
    return { ok: true } as const;
  });
}
