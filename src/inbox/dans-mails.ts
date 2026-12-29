import { and, eq, isNull, like, ne, sql } from 'drizzle-orm';
import { connexions } from '../connexions/schema.js';
import type { Tx } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { logEvent } from '../journal/service.js';
import { attend } from '../messages/lecture.js';
import { copieUtilisable } from '../messages/messagerie.js';
import { enReponse } from '../messages/redaction.js';
import { mailConversations, mailRedactions } from '../messages/schema.js';
import { occurrenceDuFil } from '../prospection/reponses.js';
import { sujets } from './schema.js';
import { clos } from './service.js';

// Un mail que Mails montre dans « À répondre » n'a pas besoin d'une entrée d'Inbox : la réponse
// préparée l'attend dans sa conversation. Au moindre doute, l'entrée se crée comme avant : un mail à
// répondre est toujours quelque part.

type Conversation = typeof mailConversations.$inferSelect;

// La boîte branchée, si l'espace en a une copie à jour : Marc y voit ses mails et ses brouillons.
export async function boiteLisible(tx: Tx, maintenant = new Date()) {
  const boite = await copieUtilisable(tx, maintenant);
  if (!boite) return null;
  const [branchee] = await tx
    .select({ fournisseur: connexions.fournisseur })
    .from(connexions)
    .where(and(eq(connexions.instanceId, currentInstance), eq(connexions.kind, 'messagerie')));
  return branchee?.fournisseur === boite.fournisseur ? boite : null;
}

// La conversation de cette clé, si l'espace a une copie à jour et si elle attend une réponse.
export async function conversationARepondre(
  tx: Tx,
  cle: string,
  maintenant = new Date(),
): Promise<Conversation | null> {
  const fil = /^gmail:(.+)$/.exec(cle)?.[1];
  if (!fil) return null;
  if (!(await boiteLisible(tx, maintenant))) return null;
  const [conversation] = await tx
    .select()
    .from(mailConversations)
    .where(
      and(
        eq(mailConversations.instanceId, currentInstance),
        eq(mailConversations.cleFil, fil),
        attend(maintenant),
      ),
    );
  // On répond à une campagne depuis la Prospection, donc depuis son entrée.
  if (!conversation || (await occurrenceDuFil(tx, fil))) return null;
  return conversation;
}

// « cree » : à la routine de préparer la réponse. « existant » : elle l'est déjà, ou Marc s'en est
// occupé depuis le dernier mail reçu. Null : l'entrée d'Inbox garde son rôle.
export async function deposerMail(tx: Tx, cle: string): Promise<'cree' | 'existant' | null> {
  const c = await conversationARepondre(tx, cle);
  if (!c) return null;
  const [entree] = await tx
    .select({ statut: sujets.statut, issue: sujets.issue, traiteAt: sujets.traiteAt })
    .from(sujets)
    .where(
      and(
        eq(sujets.instanceId, currentInstance),
        eq(sujets.source, 'routine'),
        eq(sujets.sourceId, cle),
      ),
    );
  if (entree?.statut === 'a_traiter') return null;
  const depuis = (d: Date | null | undefined) => !!d && d >= c.dernierAt;
  const reglee = entree?.issue !== 'dans_mails' && depuis(entree?.traiteAt);
  if (reglee || depuis(c.reponsePrepareeAt)) return 'existant';
  const commencees = await tx
    .select({ claudeAt: mailRedactions.claudeAt })
    .from(mailRedactions)
    .where(
      and(
        eq(mailRedactions.instanceId, currentInstance),
        eq(mailRedactions.conversationId, c.id),
        enReponse,
        ne(mailRedactions.etat, 'envoye'),
      ),
    );
  return commencees.some((r) => !r.claudeAt || depuis(r.claudeAt)) ? 'existant' : 'cree';
}

// Les entrées ouvertes avant cette règle, ou avant que la copie des mails soit prête. Seules celles
// auxquelles Marc n'a pas touché partent : leur réponse préparée reste dans la conversation.
export async function rejoindreMails(tx: Tx, maintenant = new Date()): Promise<number> {
  if (!(await copieUtilisable(tx, maintenant))) return 0;
  const ouvertes = await tx
    .select()
    .from(sujets)
    .where(
      and(
        eq(sujets.instanceId, currentInstance),
        eq(sujets.statut, 'a_traiter'),
        eq(sujets.type, 'mail_a_repondre'),
        eq(sujets.origine, 'messagerie'),
        eq(sujets.source, 'routine'),
        like(sujets.sourceId, 'gmail:%'),
        eq(sujets.suivi, false),
        isNull(sujets.revientLe),
        isNull(sujets.reponseCopieeLe),
        sql`coalesce(btrim(${sujets.brouillon}), '') = ''`,
        // Une décision de Marc, ou une autre suite proposée par Claude, se lit dans l'entrée.
        sql`(${sujets.tri} is null or (${sujets.tri}->>'etat' = 'propose'
          and ${sujets.tri}->>'decision' in ('repondre', 'a_voir')))`,
      ),
    );
  let parties = 0;
  for (const s of ouvertes) {
    const c = await conversationARepondre(tx, s.sourceId!, maintenant);
    if (!c) continue;
    if (s.reponsePreparee) {
      const [reponse] = await tx
        .select({ id: mailRedactions.id })
        .from(mailRedactions)
        .where(
          and(
            eq(mailRedactions.instanceId, currentInstance),
            eq(mailRedactions.conversationId, c.id),
            enReponse,
            ne(mailRedactions.etat, 'envoye'),
          ),
        )
        .limit(1);
      if (!reponse) continue;
      await tx
        .update(mailConversations)
        .set({ reponsePrepareeAt: new Date(s.reponsePreparee.prepareeLe) })
        .where(
          and(eq(mailConversations.instanceId, currentInstance), eq(mailConversations.id, c.id)),
        );
    }
    // Une réponse suit le sort de son entrée : détachée, elle lui survit.
    await tx
      .update(mailRedactions)
      .set({ sujetId: null })
      .where(and(eq(mailRedactions.instanceId, currentInstance), eq(mailRedactions.sujetId, s.id)));
    await tx
      .update(sujets)
      .set({ statut: 'sans_suite', issue: 'dans_mails', ...clos('os') })
      .where(and(eq(sujets.instanceId, currentInstance), eq(sujets.id, s.id)));
    await logEvent(tx, {
      acteur: 'os',
      action: 'Entrée de l’Inbox à traiter dans Mails',
      details: { sujet: s.id },
    });
    parties += 1;
  }
  return parties;
}
