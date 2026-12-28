import { and, desc, eq, sql } from 'drizzle-orm';
import type { Tx } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { mailMessages } from './schema.js';

// Le nom que le pilote porte déjà dans ses mails envoyés : aucun réglage à tenir à jour.
export async function nomExpediteur(tx: Tx, adresse: string): Promise<string | null> {
  const [m] = await tx
    .select({ de: mailMessages.de })
    .from(mailMessages)
    .where(
      and(
        eq(mailMessages.instanceId, currentInstance),
        sql`${mailMessages.emplacements} @> array['envoyes']`,
        sql`${mailMessages.de}->>'adresse' = ${adresse.toLowerCase()}`,
        sql`${mailMessages.de}->>'nom' is not null`,
      ),
    )
    .orderBy(desc(mailMessages.recuLe))
    .limit(1);
  return m?.de?.nom ?? null;
}
