import { and, eq } from 'drizzle-orm';
import {
  contacts,
  entreprises,
  opportunites,
  rdvAffaires,
  rdvContacts,
  rdvEntreprises,
} from '../crm/schema.js';
import type { Tx } from '../db.js';
import { currentInstance } from '../db/columns.js';

export class LienRdvInvalide extends Error {}

const cibles = {
  contact: { table: contacts, nom: 'Contact' },
  entreprise: { table: entreprises, nom: 'Entreprise' },
  affaire: { table: opportunites, nom: 'Affaire' },
} as const;
export type CibleRdv = keyof typeof cibles;

export async function verifierCible(tx: Tx, kind: CibleRdv, id: string) {
  const { table, nom } = cibles[kind];
  const [found] = await tx
    .select({ id: table.id })
    .from(table)
    .where(and(eq(table.instanceId, currentInstance), eq(table.id, id)));
  if (!found) throw new LienRdvInvalide(`${nom} introuvable dans cette instance`);
}

export async function ajouterLien(tx: Tx, rdvId: string, kind: CibleRdv, id: string) {
  const base = { instanceId: currentInstance, rendezVousId: rdvId };
  if (kind === 'contact')
    await tx
      .insert(rdvContacts)
      .values({ ...base, contactId: id })
      .onConflictDoNothing();
  else if (kind === 'entreprise')
    await tx
      .insert(rdvEntreprises)
      .values({ ...base, entrepriseId: id })
      .onConflictDoNothing();
  else
    await tx
      .insert(rdvAffaires)
      .values({ ...base, opportuniteId: id })
      .onConflictDoNothing();
}
