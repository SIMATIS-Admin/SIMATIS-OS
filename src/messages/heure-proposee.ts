import { and, desc, eq, gte } from 'drizzle-orm';
import { contactsParEmails } from '../crm/emails.js';
import type { Tx } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { attend } from './lecture.js';
import { copieUtilisable } from './messagerie.js';
import { confirmeesDe } from './rdv-confirme.js';
import { mailConversations } from './schema.js';

const JOURS = 30;
const CONVERSATIONS_MAX = 200;

// Mails propose déjà ce rendez-vous sur sa conversation, ou l'agenda l'a déjà : inutile qu'une
// routine le propose aussi. Une conversation où Marc a répondu sans rien créer ne propose plus rien.
export async function heureDejaProposee(
  tx: Tx,
  debut: Date,
  contactId: string | null,
  maintenant = new Date(),
): Promise<boolean> {
  if (!(await copieUtilisable(tx, maintenant))) return false;
  const recentes = await tx
    .select({ id: mailConversations.id, attend: attend(maintenant).mapWith(Boolean) })
    .from(mailConversations)
    .where(
      and(
        eq(mailConversations.instanceId, currentInstance),
        gte(mailConversations.dernierAt, new Date(maintenant.getTime() - JOURS * 86_400_000)),
      ),
    )
    .orderBy(desc(mailConversations.dernierAt))
    .limit(CONVERSATIONS_MAX);
  const ouvertes = new Set(recentes.filter((c) => c.attend).map((c) => c.id));
  const confirmees = await confirmeesDe(
    tx,
    recentes.map((c) => c.id),
    maintenant,
  );
  const memes = [...confirmees].filter(
    ([id, c]) => c.debut.getTime() === debut.getTime() && (ouvertes.has(id) || c.evenement),
  );
  if (!contactId || memes.length === 0) return memes.length > 0;
  const connus = await contactsParEmails(
    tx,
    memes.map(([, c]) => c.adresse),
  );
  // Une adresse que le CRM ne connaît pas peut être la sienne : même heure, même rendez-vous.
  return memes.some(([, c]) => (connus.get(c.adresse) ?? contactId) === contactId);
}
