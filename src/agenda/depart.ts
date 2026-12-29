import { and, desc, eq } from 'drizzle-orm';
import { contactEmails, contacts } from '../crm/schema.js';
import type { Tx } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { boiteDe } from '../messages/boite.js';
import { estVisible } from '../messages/copie.js';
import { confirmeesDe } from '../messages/rdv-confirme.js';
import { destinataires, objetDe } from '../messages/redaction.js';
import { mailMessages } from '../messages/schema.js';
import type { Personne } from './types.js';

// Ce que la fenêtre d'invitation sait déjà quand on l'ouvre depuis un mail ou une fiche.
export type Depart = {
  invites: Personne[];
  // L'heure donnée dans le dernier mail, tant qu'aucun rendez-vous n'y répond.
  confirme: string | null;
  // Le mail auquel l'invitation répond.
  reponse: { messageId: string; objet: string } | null;
  // Le nom d'une fiche où aucun mail ne peut partir.
  sansAdresse?: string;
};

export async function departDuFil(tx: Tx, id: string, maintenant: Date): Promise<Depart | null> {
  const boite = await boiteDe(tx);
  if (!boite) return null;
  const mails = await tx
    .select()
    .from(mailMessages)
    .where(and(eq(mailMessages.instanceId, currentInstance), eq(mailMessages.conversationId, id)))
    .orderBy(desc(mailMessages.recuLe), desc(mailMessages.createdAt));
  const dernier = mails.find((m) => estVisible(m) && !m.emplacements.includes('brouillons'));
  if (!dernier) return null;
  const c = (await confirmeesDe(tx, [id], maintenant)).get(id);
  return {
    invites: destinataires('repondre', dernier, boite).a,
    confirme: c && !c.evenement ? c.debut.toISOString() : null,
    reponse: { messageId: dernier.id, objet: objetDe('repondre', dernier.objet) },
  };
}

export async function departDuContact(tx: Tx, id: string): Promise<Depart | null> {
  const [fiche] = await tx
    .select({ nom: contacts.nom })
    .from(contacts)
    .where(and(eq(contacts.instanceId, currentInstance), eq(contacts.id, id)));
  if (!fiche) return null;
  const [adresse] = await tx
    .select({ email: contactEmails.email })
    .from(contactEmails)
    .where(and(eq(contactEmails.instanceId, currentInstance), eq(contactEmails.contactId, id)))
    .orderBy(desc(contactEmails.principal), contactEmails.createdAt)
    .limit(1);
  const depart = { confirme: null, reponse: null };
  return adresse
    ? { ...depart, invites: [{ adresse: adresse.email, nom: fiche.nom }] }
    : { ...depart, invites: [], sansAdresse: fiche.nom };
}
