import { and, eq, inArray } from 'drizzle-orm';
import type { Executor } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { perimetre } from '../instances/service.js';
import { logEvent } from '../journal/service.js';
import { sujets } from './schema.js';
import { choixDuPilote, clos, partie, rouvert } from './service.js';

export type ActionLot =
  | { action: 'sans_suite' }
  | { action: 'traite' }
  | { action: 'a_traiter' }
  | { action: 'modifier'; echeance?: Date | null; priorite?: number };
export type ResultatLot = { faits: string[]; refuses: { id: string; raison: string }[] };

export const LOT_MAX = 200;

const LIBELLES: Record<ActionLot['action'], string> = {
  sans_suite: 'classées sans suite',
  traite: 'traitées',
  a_traiter: 'remises à traiter',
  modifier: 'modifiées',
};

type Ligne = typeof sujets.$inferSelect;

// Why an entry stays out of the batch, or null when the action applies to it.
function refus(s: Ligne, action: ActionLot['action']): string | null {
  if (s.type === 'a_valider') return 'Validez ou écartez la proposition.';
  if (action === 'modifier') return null;
  if (action === 'a_traiter') {
    if (partie(s)) return 'Un message parti ne se reprend pas.';
    return s.statut === 'a_traiter' ? 'Entrée déjà à traiter.' : null;
  }
  return s.statut === 'a_traiter' ? null : 'Entrée déjà traitée.';
}

const valeurs = (a: ActionLot) => {
  const now = new Date();
  if (a.action === 'modifier')
    return {
      ...('echeance' in a ? { echeance: a.echeance } : {}),
      ...(a.priorite !== undefined ? { priorite: a.priorite } : {}),
      updatedAt: now,
      tri: choixDuPilote(),
    };
  if (a.action === 'a_traiter') return { ...rouvert(now), tri: choixDuPilote() };
  return {
    statut: a.action,
    ...clos(),
    issue: a.action === 'traite' ? ('fait' as const) : null,
  };
};

// One action on many entries. Mon activité shows entries of several instances: each one is
// changed inside its own instance, in that instance's transaction.
export async function appliquerLot(
  db: Executor,
  instance: Instance,
  ids: string[],
  action: ActionLot,
): Promise<ResultatLot> {
  const restants = new Set(ids);
  const resultat: ResultatLot = { faits: [], refuses: [] };
  for (const i of await perimetre(db, instance)) {
    if (restants.size === 0) break;
    await withInstance(db, i.id, async (tx) => {
      const lignes = await tx
        .select()
        .from(sujets)
        .where(and(eq(sujets.instanceId, currentInstance), inArray(sujets.id, [...restants])))
        .for('update');
      const faits: string[] = [];
      for (const s of lignes) {
        restants.delete(s.id);
        const raison = refus(s, action.action);
        if (raison) resultat.refuses.push({ id: s.id, raison });
        else faits.push(s.id);
      }
      if (faits.length === 0) return;
      await tx.update(sujets).set(valeurs(action)).where(inArray(sujets.id, faits));
      await logEvent(tx, {
        acteur: 'pilote',
        action: `Lot Inbox : ${faits.length} entrée(s) ${LIBELLES[action.action]}`,
        details: { sujets: faits },
      });
      resultat.faits.push(...faits);
    });
  }
  for (const id of restants) resultat.refuses.push({ id, raison: 'Entrée introuvable.' });
  return resultat;
}
