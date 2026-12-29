import { and, eq } from 'drizzle-orm';
import { contactEmails, contacts, entreprises } from '../crm/schema.js';
import type { Tx } from '../db.js';
import { currentInstance } from '../db/columns.js';
import type { Annuaire } from './lecture.js';

// Ceux que l'espace connaît : leurs adresses, et les domaines de leurs entreprises.
export async function lireAnnuaire(tx: Tx): Promise<Annuaire> {
  const principaux = await tx
    .select({ id: contacts.id, email: contacts.email, entrepriseId: contacts.entrepriseId })
    .from(contacts)
    .where(eq(contacts.instanceId, currentInstance));
  // A mail from a secondary address still comes from a known person.
  const secondaires = await tx
    .select({ id: contactEmails.contactId, email: contactEmails.email })
    .from(contactEmails)
    .where(and(eq(contactEmails.instanceId, currentInstance), eq(contactEmails.principal, false)));
  const entrepriseDe = new Map(principaux.map((c) => [c.id, c.entrepriseId]));
  return {
    contacts: [
      ...principaux,
      ...secondaires.map((c) => ({ ...c, entrepriseId: entrepriseDe.get(c.id) ?? null })),
    ],
    entreprises: await tx
      .select({ id: entreprises.id, domaine: entreprises.domaine })
      .from(entreprises)
      .where(eq(entreprises.instanceId, currentInstance)),
  };
}
