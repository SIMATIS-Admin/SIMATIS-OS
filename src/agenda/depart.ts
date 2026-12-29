import { and, desc, eq } from 'drizzle-orm';
import type { CibleRdv } from '../conversion/liens-rdv.js';
import { contactEmails, contacts } from '../crm/schema.js';
import type { Tx } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { boiteDe } from '../messages/boite.js';
import { estVisible } from '../messages/copie.js';
import { confirmeesDe } from '../messages/rdv-confirme.js';
import { destinataires, objetDe } from '../messages/redaction.js';
import { mailMessages } from '../messages/schema.js';
import { liensDuClient } from './gestes.js';
import type { Personne } from './types.js';

// Ce que la fenêtre d'invitation sait déjà quand on l'ouvre depuis un mail ou une fiche.
export type Depart = {
  invites: Personne[];
  // L'heure donnée dans le dernier mail, tant qu'aucun rendez-vous n'y répond.
  confirme: string | null;
  // Le mail auquel l'invitation répond.
  reponse: { messageId: string; objet: string } | null;
  // Une fiche où aucun mail ne peut partir : rien d'autre ne lui rattacherait le rendez-vous.
  fiche: { nom: string; liens: Partial<Record<CibleRdv, string>> } | null;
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
    fiche: null,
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
  if (adresse)
    return { ...depart, invites: [{ adresse: adresse.email, nom: fiche.nom }], fiche: null };
  const liens = Object.fromEntries(await liensDuClient(tx, {}, [id]));
  return { ...depart, invites: [], fiche: { nom: fiche.nom, liens } };
}
