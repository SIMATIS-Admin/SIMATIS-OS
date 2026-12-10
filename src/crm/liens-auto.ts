import { and, desc, eq, isNull, or, sql } from 'drizzle-orm';
import type { Tx } from '../db.js';
import { currentInstance } from '../db/columns.js';
import {
  activites,
  affaireContacts,
  affaireEntreprises,
  contactEchangesMail,
  contactEntreprises,
  contacts,
  opportunites,
} from './schema.js';

// Les liens que l'OS pose seul quand une fiche en rejoint une autre (affaire sur une entreprise,
// tâche sur un contact…). Ces fonctions ne font que lire : l'appelant écrit, et ne remplace jamais
// un lien que le pilote a donné.

export type LiensTache = {
  contactId: string | null;
  entrepriseId: string | null;
  opportuniteId: string | null;
};

// Le contact d'une entreprise avec qui l'échange est le plus récent (activité ou mail) ; à défaut
// d'échange, le dernier créé. Les liens de l'entreprise se lisent dans la colonne du contact et
// dans la table des liens, qui ne se recouvrent pas toujours.
export async function contactParDefaut(tx: Tx, entrepriseId: string): Promise<string | null> {
  const dernierEchange = sql`greatest(
    (select max(${activites.at}) from ${activites}
      where ${activites.contactId} = ${contacts.id} and ${activites.instanceId} = ${currentInstance}),
    (select max(greatest(${contactEchangesMail.dernierEnvoi}, ${contactEchangesMail.dernierRecu}))
      from ${contactEchangesMail}
      where ${contactEchangesMail.contactId} = ${contacts.id}
        and ${contactEchangesMail.instanceId} = ${currentInstance})
  )`;
  const [row] = await tx
    .select({ id: contacts.id })
    .from(contacts)
    .where(
      and(
        eq(contacts.instanceId, currentInstance),
        or(
          eq(contacts.entrepriseId, entrepriseId),
          sql`${contacts.id} in (select ${contactEntreprises.contactId} from ${contactEntreprises}
            where ${contactEntreprises.entrepriseId} = ${entrepriseId}
              and ${contactEntreprises.instanceId} = ${currentInstance})`,
        ),
      ),
    )
    .orderBy(sql`${dernierEchange} desc nulls last`, desc(contacts.createdAt))
    .limit(1);
  return row?.id ?? null;
}

// L'affaire non close la plus récente du contact ; à défaut, celle de l'entreprise.
export async function affaireOuverte(
  tx: Tx,
  liens: { contactId?: string | null; entrepriseId?: string | null },
): Promise<string | null> {
  const recherche = async (lien: ReturnType<typeof or>) => {
    const [row] = await tx
      .select({ id: opportunites.id })
      .from(opportunites)
      .where(and(eq(opportunites.instanceId, currentInstance), isNull(opportunites.clos), lien))
      .orderBy(desc(opportunites.createdAt))
      .limit(1);
    return row?.id ?? null;
  };
  if (liens.contactId) {
    const duContact = await recherche(
      or(
        eq(opportunites.contactId, liens.contactId),
        sql`${opportunites.id} in (select ${affaireContacts.opportuniteId} from ${affaireContacts}
          where ${affaireContacts.contactId} = ${liens.contactId}
            and ${affaireContacts.instanceId} = ${currentInstance})`,
      ),
    );
    if (duContact) return duContact;
  }
  if (liens.entrepriseId) {
    return recherche(
      or(
        eq(opportunites.entrepriseId, liens.entrepriseId),
        sql`${opportunites.id} in (select ${affaireEntreprises.opportuniteId} from ${affaireEntreprises}
          where ${affaireEntreprises.entrepriseId} = ${liens.entrepriseId}
            and ${affaireEntreprises.instanceId} = ${currentInstance})`,
      ),
    );
  }
  return null;
}

// Complète les liens vides d'une tâche à partir de ceux qui sont donnés, en une seule passe : un
// contact amène son entreprise puis une affaire, une affaire amène son contact et son entreprise,
// une entreprise amène une affaire (jamais un contact).
export async function completerLiensTache(tx: Tx, liens: Partial<LiensTache>): Promise<LiensTache> {
  let contactId = liens.contactId ?? null;
  let entrepriseId = liens.entrepriseId ?? null;
  let opportuniteId = liens.opportuniteId ?? null;
  if (opportuniteId && (!contactId || !entrepriseId)) {
    const [opp] = await tx
      .select({ contactId: opportunites.contactId, entrepriseId: opportunites.entrepriseId })
      .from(opportunites)
      .where(and(eq(opportunites.instanceId, currentInstance), eq(opportunites.id, opportuniteId)));
    contactId ??= opp?.contactId ?? null;
    entrepriseId ??= opp?.entrepriseId ?? null;
  }
  if (contactId && !entrepriseId) {
    const [contact] = await tx
      .select({ entrepriseId: contacts.entrepriseId })
      .from(contacts)
      .where(and(eq(contacts.instanceId, currentInstance), eq(contacts.id, contactId)));
    entrepriseId = contact?.entrepriseId ?? null;
  }
  if (!opportuniteId && (contactId || entrepriseId)) {
    opportuniteId = await affaireOuverte(tx, { contactId, entrepriseId });
  }
  return { contactId, entrepriseId, opportuniteId };
}
