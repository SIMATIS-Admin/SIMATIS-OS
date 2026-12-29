import { and, eq, gte, inArray, isNull, lt } from 'drizzle-orm';
import { AGENDAS } from '../agenda/acces.js';
import { zoned } from '../connecteurs/google/creneaux.js';
import { MESSAGERIES } from '../connecteurs/messagerie.js';
import { connexions } from '../connexions/schema.js';
import { contacts, entreprises, opportunites, taches } from '../crm/schema.js';
import type { Tx } from '../db.js';
import { currentInstance } from '../db/columns.js';
import type { Instance } from '../instances/schema.js';
import { decaler } from '../pilotage/realisees.js';
import { lotDeRelances } from './lot-relances.js';
import { paramsOf, ROUTINES } from './params.js';
import type { Routine } from './schema.js';

const FUSEAU = 'Europe/Paris';
export type Connexion = 'messagerie' | 'agenda';
export const FOURNISSEURS: Record<Connexion, string[]> = {
  messagerie: MESSAGERIES,
  agenda: AGENDAS,
};

// Ce que l'espace n'a pas branché. Une connexion en erreur n'en fait pas partie : c'est une panne,
// que la routine doit signaler.
export async function connexionsAbsentes(tx: Tx, instance: Instance): Promise<Connexion[]> {
  const rows = await tx
    .select({ kind: connexions.kind, fournisseur: connexions.fournisseur, etat: connexions.etat })
    .from(connexions)
    .where(eq(connexions.instanceId, currentInstance));
  return (['messagerie', 'agenda'] as const).filter((kind) => {
    const c = rows.find((x) => x.kind === kind);
    if (!c || c.etat === 'non_configuree') return true;
    if (c.fournisseur === 'fake') return instance.type !== 'prospect';
    return !FOURNISSEURS[kind].includes(c.fournisseur);
  });
}

// Tâches ouvertes échues ou du jour (Paris), pour ces canaux et ce retard au plus.
export async function tachesDeRelance(
  tx: Tx,
  {
    canaux,
    retardMaxJours,
    jour,
  }: { canaux: ('email' | 'appel' | 'tache')[]; retardMaxJours: number; jour: string },
) {
  return tx
    .select({
      id: taches.id,
      titre: taches.titre,
      canal: taches.canal,
      echeance: taches.echeance,
      prepare: taches.prepare,
      contactId: taches.contactId,
      contact: contacts.nom,
      email: contacts.email,
      entreprise: entreprises.nom,
      opportunite: opportunites.titre,
    })
    .from(taches)
    .leftJoin(
      contacts,
      and(eq(contacts.id, taches.contactId), eq(contacts.instanceId, currentInstance)),
    )
    .leftJoin(
      entreprises,
      and(eq(entreprises.id, contacts.entrepriseId), eq(entreprises.instanceId, currentInstance)),
    )
    .leftJoin(
      opportunites,
      and(eq(opportunites.id, taches.opportuniteId), eq(opportunites.instanceId, currentInstance)),
    )
    .where(
      and(
        eq(taches.instanceId, currentInstance),
        isNull(taches.faitAt),
        inArray(taches.canal, canaux),
        lt(taches.echeance, zoned(decaler(jour, 1), '00:00', FUSEAU)),
        gte(taches.echeance, zoned(decaler(jour, -retardMaxJours), '00:00', FUSEAU)),
      ),
    )
    .orderBy(taches.echeance)
    .limit(200);
}

// Le nettoyage regarde aussi loin que l'outil le permet.
const RETARD_NETTOYAGE = 90;

// Une routine à l'heure fixe a-t-elle de quoi travailler ? Chaque règle reprend la première étape de
// sa skill : là où Claude s'arrêterait aussitôt, on ne le lance pas. Une skill choisie pour un seul
// espace peut chercher ailleurs : elle est toujours lancée.
export async function prealable(
  tx: Tx,
  routine: Routine,
  instance: Instance,
  jour: string,
): Promise<{ cause: 'rien' | 'connexion'; texte: string } | null> {
  if (routine.skill !== ROUTINES.find((r) => r.cle === routine.cle)?.skill) return null;
  if (routine.cle === 'quotidienne') {
    const { canaux, retard: retardMaxJours, aRelire } = paramsOf('quotidienne', routine.params);
    if (
      canaux.includes('appel') &&
      (await tachesDeRelance(tx, { canaux: ['appel'], retardMaxJours, jour })).length
    )
      return null;
    const { personnes, enAttente } = canaux.includes('email')
      ? await lotDeRelances(tx, { max: aRelire, retardMaxJours, jour })
      : { personnes: [], enAttente: 0 };
    if (!personnes.length)
      return {
        cause: 'rien',
        texte: enAttente
          ? `${enAttente} relance${enAttente > 1 ? 's attendent' : ' attend'} votre relecture.`
          : 'Aucune relance à faire.',
      };
    return (await connexionsAbsentes(tx, instance)).includes('messagerie')
      ? {
          cause: 'connexion',
          texte: 'Messagerie non branchée : aucune relance ne peut être rédigée.',
        }
      : null;
  }
  if (routine.cle === 'nettoyage') {
    const dues = await tachesDeRelance(tx, {
      canaux: ['email'],
      retardMaxJours: RETARD_NETTOYAGE,
      jour,
    });
    if (!dues.length) return { cause: 'rien', texte: 'Aucune relance par mail à vérifier.' };
    return (await connexionsAbsentes(tx, instance)).includes('messagerie')
      ? {
          cause: 'connexion',
          texte: 'Messagerie non branchée : les envois ne peuvent pas être vérifiés.',
        }
      : null;
  }
  if (routine.cle === 'hebdo') {
    const [affaire] = await tx
      .select({ id: opportunites.id })
      .from(opportunites)
      .where(eq(opportunites.instanceId, currentInstance))
      .limit(1);
    return affaire ? null : { cause: 'rien', texte: 'Aucune affaire dans cet espace.' };
  }
  return null;
}
