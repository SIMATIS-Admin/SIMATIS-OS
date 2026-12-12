import { and, eq, inArray, type SQL } from 'drizzle-orm';
import type { Tx } from '../db.js';
import { planAccesExternes } from './schema.js';
import { PlanInvalide } from './service.js';

// Supprimer un plan ou une personne ferait disparaître l'accès de l'OS sans retirer la page du site :
// elle y resterait en ligne jusqu'à son expiration. On exige d'abord de la retirer (Révoquer).
export async function exigerPagesRetirees(
  tx: Tx,
  cible: { planId: string } | { acteurId: string },
): Promise<void> {
  const filtre: SQL =
    'planId' in cible
      ? eq(planAccesExternes.planId, cible.planId)
      : eq(planAccesExternes.acteurId, cible.acteurId);
  const [enLigne] = await tx
    .select({ id: planAccesExternes.id })
    .from(planAccesExternes)
    .where(and(filtre, inArray(planAccesExternes.etat, ['publie'])))
    .limit(1);
  if (enLigne) {
    throw new PlanInvalide(
      'Ce plan est encore partagé avec le client (page du site ou copie dans le CRM du client) : révoquez d’abord ses accès (onglet Partage).',
    );
  }
}
