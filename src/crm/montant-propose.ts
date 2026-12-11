import { and, eq, gt, sql, type SQL } from 'drizzle-orm';
import type { Tx } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { opportunites } from './schema.js';

export type ModeFacturation = 'spot' | 'recurrent';

// Le montant proposé à la création d'une affaire : le panier moyen (ou l'abonnement mensuel moyen)
// des affaires gagnées au même mode de facturation ; à défaut, la moyenne de toutes les affaires
// qui ont un montant. Null sans affaire : le pilote saisit alors lui-même.
export async function montantPropose(tx: Tx, mode: ModeFacturation): Promise<number | null> {
  const moyenne = async (filtre?: SQL) => {
    const [row] = await tx
      .select({ moyenne: sql<string | null>`avg(${opportunites.montant})` })
      .from(opportunites)
      .where(
        and(eq(opportunites.instanceId, currentInstance), gt(opportunites.montant, 0), filtre),
      );
    return row?.moyenne == null ? null : Math.round(Number(row.moyenne));
  };
  return (
    (await moyenne(and(eq(opportunites.clos, 'gagne'), eq(opportunites.modeFacturation, mode)))) ??
    (await moyenne())
  );
}
