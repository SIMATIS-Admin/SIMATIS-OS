import { eq } from 'drizzle-orm';
import type { Tx } from '../db.js';
import { currentInstance } from '../db/columns.js';
import type { Instance } from '../instances/schema.js';
import { mailBoites, type Boite } from './schema.js';

// À part du passage : les fiches lisent la boîte, et le passage dépend de l'Inbox, qui dépend des
// fiches. Réunis, ils se chargeraient en boucle.
export async function boiteDe(tx: Tx): Promise<Boite | null> {
  const [boite] = await tx
    .select()
    .from(mailBoites)
    .where(eq(mailBoites.instanceId, currentInstance))
    .limit(1);
  return boite ?? null;
}

// Une démonstration est fictive : elle n'a pas de vraie boîte.
export const aUneBoite = (instance: Instance): boolean => instance.type !== 'prospect';
