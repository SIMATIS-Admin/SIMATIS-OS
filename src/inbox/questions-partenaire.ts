import { and, eq, isNull, like, or } from 'drizzle-orm';
import type { Tx } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { sujets } from './schema.js';

// Une question d'un partenaire a deux clés possibles : son fichier de l'espace partagé, ou, quand
// elle n'est passée que par le relais, l'identifiant du message.
export const PREFIXE_PARTAGE = 'partage:';
export const PREFIXE_RELAIS = 'relais:';

// Celles qui attendent encore l'agent : ni traitées, ni déjà accompagnées d'une réponse préparée.
export async function questionsEnAttente(tx: Tx) {
  const rows = await tx
    .select()
    .from(sujets)
    .where(
      and(
        eq(sujets.instanceId, currentInstance),
        eq(sujets.source, 'routine'),
        eq(sujets.type, 'mail_a_repondre'),
        eq(sujets.statut, 'a_traiter'),
        isNull(sujets.reponsePreparee),
        or(
          like(sujets.sourceId, `${PREFIXE_PARTAGE}%`),
          like(sujets.sourceId, `${PREFIXE_RELAIS}%`),
        ),
      ),
    )
    .orderBy(sujets.createdAt);
  return rows.map((s) => ({
    cle: s.sourceId ?? '',
    titre: s.titre,
    texte: s.resume ?? '',
    recueLe: s.createdAt,
  }));
}
