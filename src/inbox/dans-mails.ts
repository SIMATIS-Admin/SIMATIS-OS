import { and, eq, ne } from 'drizzle-orm';
import { connexions } from '../connexions/schema.js';
import type { Tx } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { attend } from '../messages/lecture.js';
import { copieUtilisable } from '../messages/messagerie.js';
import { enReponse } from '../messages/redaction.js';
import { mailConversations, mailRedactions } from '../messages/schema.js';
import { occurrenceDuFil } from '../prospection/reponses.js';
import { sujets } from './schema.js';

// Un mail que Mails montre dans « À répondre » n'a pas besoin d'une entrée d'Inbox : la réponse
// préparée l'attend dans sa conversation. Au moindre doute, l'entrée se crée comme avant : un mail à
// répondre est toujours quelque part.

type Conversation = typeof mailConversations.$inferSelect;

// La conversation de cette clé, si l'espace a une copie à jour et si elle attend une réponse.
export async function conversationARepondre(
  tx: Tx,
  cle: string,
  maintenant = new Date(),
): Promise<Conversation | null> {
  const fil = /^gmail:(.+)$/.exec(cle)?.[1];
  if (!fil) return null;
  const boite = await copieUtilisable(tx, maintenant);
  if (!boite) return null;
  const [branchee] = await tx
    .select({ fournisseur: connexions.fournisseur })
    .from(connexions)
    .where(and(eq(connexions.instanceId, currentInstance), eq(connexions.kind, 'messagerie')));
  if (branchee?.fournisseur !== boite.fournisseur) return null;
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
    .select({ statut: sujets.statut, traiteAt: sujets.traiteAt })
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
  if (depuis(entree?.traiteAt) || depuis(c.reponsePrepareeAt)) return 'existant';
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
