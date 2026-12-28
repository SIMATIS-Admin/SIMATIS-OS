import { and, asc, eq } from 'drizzle-orm';
import { decouperNom } from '../crm/nom-contact.js';
import { normaliserEmail } from '../crm/emails.js';
import { contactEmails, contacts, entreprises } from '../crm/schema.js';
import type { Tx } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { mailConversations } from './schema.js';
import type { Adresse } from './types.js';

export type ContactConversation =
  | { etat: 'connu'; id: string; nom: string; choisi: boolean }
  | { etat: 'plusieurs'; candidats: { id: string; nom: string; entreprise: string | null }[] }
  | {
      etat: 'inconnu';
      nom: string | null;
      adresse: string;
      // Pour préremplir sa fiche ; vides quand rien n'est sûr.
      prenom: string;
      nomFamille: string;
    }
  // Mail automatique, ou échange avec soi-même.
  | { etat: 'aucun' };

export type Echange = {
  // Contact choisi à la main.
  choisi: string | null;
  // Du plus ancien au plus récent.
  messages: { de: Adresse | null; a: Adresse[]; deMoi: boolean; automatique: boolean }[];
  estMoi: (adresse: string) => boolean;
};

function dernierExterieur({ messages, estMoi }: Echange): Adresse | null {
  for (const m of messages.toReversed()) {
    if (m.automatique) continue;
    const personne = m.deMoi ? m.a.find((p) => !estMoi(p.adresse)) : m.de;
    if (personne) return personne;
  }
  return null;
}

// Calculé à chaque lecture, jamais rangé : une adresse ajoutée à une fiche relie aussitôt ses
// anciens mails.
export async function contactDe(tx: Tx, echange: Echange): Promise<ContactConversation> {
  if (echange.choisi) {
    // Parti dans un autre espace, il n'est plus visible d'ici : retour au choix automatique.
    const [c] = await tx
      .select({ id: contacts.id, nom: contacts.nom })
      .from(contacts)
      .where(and(eq(contacts.instanceId, currentInstance), eq(contacts.id, echange.choisi)));
    if (c) return { etat: 'connu', ...c, choisi: true };
  }
  const personne = dernierExterieur(echange);
  if (!personne) return { etat: 'aucun' };
  const candidats = await tx
    .select({ id: contacts.id, nom: contacts.nom, entreprise: entreprises.nom })
    .from(contactEmails)
    .innerJoin(contacts, eq(contacts.id, contactEmails.contactId))
    .leftJoin(entreprises, eq(entreprises.id, contacts.entrepriseId))
    .where(
      and(
        eq(contactEmails.instanceId, currentInstance),
        eq(contactEmails.email, normaliserEmail(personne.adresse)),
      ),
    )
    .orderBy(asc(contacts.nom), asc(contacts.id));
  const [seul, ...autres] = candidats;
  if (!seul) {
    const separe = personne.nom ? decouperNom(personne.nom) : null;
    return {
      etat: 'inconnu',
      ...personne,
      prenom: separe?.prenom ?? '',
      nomFamille: separe?.nomFamille ?? personne.nom ?? '',
    };
  }
  if (autres.length > 0) return { etat: 'plusieurs', candidats };
  return { etat: 'connu', id: seul.id, nom: seul.nom, choisi: false };
}

// null : retour au choix automatique.
export async function choisirContact(
  tx: Tx,
  conversationId: string,
  contactId: string | null,
): Promise<boolean> {
  if (contactId !== null) {
    const connu = await tx
      .select({ id: contacts.id })
      .from(contacts)
      .where(and(eq(contacts.instanceId, currentInstance), eq(contacts.id, contactId)));
    if (connu.length === 0) return false;
  }
  const faits = await tx
    .update(mailConversations)
    .set({ contactId })
    .where(
      and(
        eq(mailConversations.instanceId, currentInstance),
        eq(mailConversations.id, conversationId),
      ),
    )
    .returning({ id: mailConversations.id });
  return faits.length > 0;
}
