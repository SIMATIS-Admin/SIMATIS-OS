import { and, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { zoned } from '../connecteurs/google/creneaux.js';
import { connexions } from '../connexions/schema.js';
import { writeVia, type ConnexionDeps } from '../connexions/service.js';
import type { Tx } from '../db.js';
import type { Instance } from '../instances/schema.js';
import { taches } from '../crm/schema.js';
import { updateTache } from '../crm/taches.js';
import { currentInstance } from '../db/columns.js';
import { registerPropositionType } from '../propositions/registry.js';
import { marquerFait } from './brief.js';

const uuid = z.uuid().nullish();

// Email draft prepared by the OS or an agent: once validated, it becomes a draft in the
// instance's mailbox (never sent). Attached to a task, the task shows "Brouillon prêt dans Gmail".
export const emailBrouillon = z.object({
  to: z.email(),
  objet: z.string().trim().min(1).max(300),
  corps: z.string().min(1).max(50_000),
  contactId: uuid,
  tacheId: uuid,
  origine: z.string().max(200).nullish(),
  controles: z.array(z.string().max(500)).max(20).nullish(),
  // Relance préparée par la routine : pourquoi relancer, et les tâches auxquelles elle répond.
  raison: z.string().trim().max(500).nullish(),
  tacheIds: z.array(z.uuid()).max(50).nullish(),
});

registerPropositionType({
  type: 'email.brouillon',
  action: 'brouillon',
  schema: emailBrouillon,
  apply: async (tx, c, ctx) => {
    const result = await writeVia(
      tx,
      ctx.instance,
      'messagerie',
      { op: 'draft.create', data: { to: c.to, subject: c.objet, html: c.corps } },
      ctx.deps,
    );
    const ids = [...(c.tacheIds ?? []), ...(c.tacheId ? [c.tacheId] : [])];
    if (ids.length && !result.simulation) {
      await tx
        .update(taches)
        .set({ prepare: true, updatedAt: new Date() })
        .where(and(eq(taches.instanceId, currentInstance), inArray(taches.id, ids)));
    }
    return result;
  },
});

// Une relance que Claude déconseille (réponse reçue, refus, absence) : la raison, et ce que
// deviennent les tâches de la personne si le pilote est d'accord.
export const relanceEcartee = z.object({
  contactId: z.uuid(),
  // Son adresse : deux fiches qui la partagent sont la même personne.
  to: z.string().max(320).nullish(),
  tacheIds: z.array(z.uuid()).min(1).max(50),
  raison: z.string().trim().min(1).max(500),
  suite: z.discriminatedUnion('action', [
    z.object({ action: z.literal('reporter'), date: z.iso.date() }),
    z.object({ action: z.literal('clore') }),
  ]),
  origine: z.string().max(200).nullish(),
});

registerPropositionType({
  type: 'relance.ecartee',
  action: 'tache',
  schema: relanceEcartee,
  apply: async (tx, c, ctx) => {
    let simulation = false;
    for (const id of c.tacheIds) {
      // Un report ne change que l'OS, comme dans le Cockpit ; une clôture suit le double verrou.
      const r =
        c.suite.action === 'reporter'
          ? await updateTache(
              tx,
              ctx.instance,
              id,
              {
                echeance: zoned(c.suite.date, '09:00', 'Europe/Paris').toISOString(),
                localSeul: true,
              },
              ctx.deps,
            )
          : await marquerFait(tx, ctx.instance, id, ctx.deps);
      if (r && 'simulation' in r && r.simulation) simulation = true;
    }
    return { simulation };
  },
});

// Follow-up task: in the instance's CRM when it has one (then its copy), otherwise in the OS.
// Shared with the quote's J+10 reminder.
export async function creerTacheSuivi(
  tx: Tx,
  ctx: { instance: Instance; deps: ConnexionDeps },
  values: {
    titre: string;
    canal: 'email' | 'appel' | 'tache';
    echeance: Date | null;
    contactId: string | null;
    opportuniteId: string | null;
  },
  detail?: string | null,
) {
  const [crm] = await tx
    .select({ fournisseur: connexions.fournisseur })
    .from(connexions)
    .where(and(eq(connexions.instanceId, currentInstance), eq(connexions.kind, 'crm')));
  if (crm?.fournisseur === 'hubspot') {
    const result = await writeVia(
      tx,
      ctx.instance,
      'crm',
      {
        op: 'task.create',
        data: { ...values, detail, echeance: values.echeance?.toISOString() ?? null },
      },
      ctx.deps,
    );
    if (result.simulation) return result;
    await tx.insert(taches).values({
      instanceId: currentInstance,
      source: 'hubspot',
      sourceId: typeof result.id === 'string' ? result.id : null,
      ...values,
    });
    return result;
  }
  const [row] = await tx
    .insert(taches)
    .values({ instanceId: currentInstance, ...values })
    .returning({ id: taches.id });
  return { simulation: false, id: row?.id };
}

export const crmTache = z.object({
  titre: z.string().trim().min(1).max(300),
  detail: z.string().max(5_000).nullish(),
  canal: z.enum(['email', 'appel', 'tache']).default('tache'),
  echeance: z.iso.datetime({ offset: true }).nullish(),
  contactId: uuid,
  opportuniteId: uuid,
  origine: z.string().max(200).nullish(),
});

registerPropositionType({
  type: 'crm.tache',
  action: 'tache',
  schema: crmTache,
  apply: (tx, c, ctx) =>
    creerTacheSuivi(
      tx,
      ctx,
      {
        titre: c.titre,
        canal: c.canal,
        echeance: c.echeance ? new Date(c.echeance) : null,
        contactId: c.contactId ?? null,
        opportuniteId: c.opportuniteId ?? null,
      },
      c.detail,
    ),
});

// Note for the second brain: always a draft that the pilot rereads there, never validated by the OS.
export const noteSecondCerveau = z.object({
  titre: z.string().trim().min(1).max(300),
  texte: z.string().min(1).max(20_000),
  destination: z.string().max(300).nullish(),
  origine: z.string().max(200).nullish(),
  // Le rendez-vous dont c'est le compte rendu : tant qu'elle attend, la note suit son texte.
  rdv: z.string().max(300).nullish(),
  contactId: uuid,
});

registerPropositionType({
  type: 'note.second_cerveau',
  action: 'cerveau',
  schema: noteSecondCerveau,
  // Nothing written here: the Inbox routine exports validated notes into the second brain's inbox.
  apply: () => Promise.resolve({ brouillon: true }),
});
