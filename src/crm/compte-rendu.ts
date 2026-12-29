import { and, eq, isNotNull, isNull } from 'drizzle-orm';
import { rendezVous } from './schema.js';

type Garde = Pick<
  typeof rendezVous.$inferSelect,
  'compteRendu' | 'compteRenduOrigine' | 'compteRenduReluAt'
>;

// Rédigé par Claude et rangé d'office : personne ne l'a encore lu ni corrigé.
export const nonRelu = (r: Garde) =>
  r.compteRendu !== null && r.compteRenduOrigine === 'claude' && r.compteRenduReluAt === null;

export const estNonRelu = () =>
  and(
    isNotNull(rendezVous.compteRendu),
    eq(rendezVous.compteRenduOrigine, 'claude'),
    isNull(rendezVous.compteRenduReluAt),
  );
