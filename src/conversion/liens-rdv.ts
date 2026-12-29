import { and, eq, inArray } from 'drizzle-orm';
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

export type Ref = { id: string; nom: string };

// What a meeting is linked to by hand, by meeting id.
export async function liensDe(tx: Tx, rdvIds: string[]) {
  const vide = {
    contacts: new Map<string, Ref[]>(),
    entreprises: new Map<string, Ref[]>(),
    affaires: new Map<string, Ref[]>(),
  };
  if (rdvIds.length === 0) return vide;
  const ranger = (m: Map<string, Ref[]>, rdv: string, ref: Ref) =>
    m.set(rdv, [...(m.get(rdv) ?? []), ref]);
  for (const l of await tx
    .select({ rdv: rdvContacts.rendezVousId, id: contacts.id, nom: contacts.nom })
    .from(rdvContacts)
    .innerJoin(contacts, eq(contacts.id, rdvContacts.contactId))
    .where(
      and(eq(rdvContacts.instanceId, currentInstance), inArray(rdvContacts.rendezVousId, rdvIds)),
    )
    .orderBy(rdvContacts.createdAt))
    ranger(vide.contacts, l.rdv, { id: l.id, nom: l.nom });
  for (const l of await tx
    .select({ rdv: rdvEntreprises.rendezVousId, id: entreprises.id, nom: entreprises.nom })
    .from(rdvEntreprises)
    .innerJoin(entreprises, eq(entreprises.id, rdvEntreprises.entrepriseId))
    .where(
      and(
        eq(rdvEntreprises.instanceId, currentInstance),
        inArray(rdvEntreprises.rendezVousId, rdvIds),
      ),
    )
    .orderBy(rdvEntreprises.createdAt))
    ranger(vide.entreprises, l.rdv, { id: l.id, nom: l.nom });
  for (const l of await tx
    .select({ rdv: rdvAffaires.rendezVousId, id: opportunites.id, nom: opportunites.titre })
    .from(rdvAffaires)
    .innerJoin(opportunites, eq(opportunites.id, rdvAffaires.opportuniteId))
    .where(
      and(eq(rdvAffaires.instanceId, currentInstance), inArray(rdvAffaires.rendezVousId, rdvIds)),
    )
    .orderBy(rdvAffaires.createdAt))
    ranger(vide.affaires, l.rdv, { id: l.id, nom: l.nom });
  return vide;
}
