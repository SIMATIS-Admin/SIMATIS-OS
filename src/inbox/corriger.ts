import { and, eq } from 'drizzle-orm';
import { contacts, entreprises } from '../crm/schema.js';
import type { Executor, Tx } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { logEvent } from '../journal/service.js';
import { poserReponses } from '../messages/claude.js';
import { sujets, type TypeSujet } from './schema.js';
import { chargerSujet, choixDuPilote, SujetRefuse, vueSujet, type SujetVue } from './service.js';

// Ce que l'entrée dit : le corriger, c'est la reprendre en main, Claude ne la propose plus.
type Fond = {
  titre?: string;
  type?: Exclude<TypeSujet, 'a_valider'>;
  contactId?: string | null;
  entrepriseId?: string | null;
  echeance?: Date | null;
};
// Ce que le pilote en a fait sans rien décider : `updatedAt` ne bouge pas, sinon le tri la relirait.
type Marques = {
  suivi?: boolean;
  ouverte?: true;
  brouillon?: string | null;
  copiee?: boolean;
};
export type Correction = Fond & Marques;

// La personne amène son entreprise, et les deux sont bien de cet espace.
export async function liens(tx: Tx, m: Fond): Promise<Pick<Fond, 'contactId' | 'entrepriseId'>> {
  const l: Pick<Fond, 'contactId' | 'entrepriseId'> = {};
  if (m.contactId) {
    const [c] = await tx
      .select({ entrepriseId: contacts.entrepriseId })
      .from(contacts)
      .where(and(eq(contacts.instanceId, currentInstance), eq(contacts.id, m.contactId)));
    if (!c) throw new SujetRefuse('Contact introuvable dans cet espace.');
    if (c.entrepriseId) l.entrepriseId = c.entrepriseId;
  }
  if (m.entrepriseId) {
    const [e] = await tx
      .select({ id: entreprises.id })
      .from(entreprises)
      .where(and(eq(entreprises.instanceId, currentInstance), eq(entreprises.id, m.entrepriseId)));
    if (!e) throw new SujetRefuse('Entreprise introuvable dans cet espace.');
  }
  if (m.contactId !== undefined) l.contactId = m.contactId;
  if (m.entrepriseId !== undefined) l.entrepriseId = m.entrepriseId;
  return l;
}

export async function corrigerSujet(
  db: Executor,
  instance: Instance,
  id: string,
  m: Correction,
): Promise<SujetVue | null> {
  const { suivi, ouverte, brouillon, copiee, ...fond } = m;
  return withInstance(db, instance.id, async (tx) => {
    const s = await chargerSujet(tx, id);
    if (!s) return null;
    const maintenant = new Date();
    const corrige = Object.keys(fond).length > 0;
    if (corrige && s.type === 'a_valider')
      throw new SujetRefuse('Validez ou écartez la proposition.');
    if (corrige && s.statut !== 'a_traiter') throw new SujetRefuse('Sujet déjà traité.');
    await tx
      .update(sujets)
      .set({
        ...(suivi !== undefined ? { suivi } : {}),
        ...(ouverte ? { ouvertLe: s.ouvertLe ?? maintenant } : {}),
        ...(brouillon !== undefined ? { brouillon: brouillon?.trim() ? brouillon : null } : {}),
        ...(copiee !== undefined ? { reponseCopieeLe: copiee ? maintenant : null } : {}),
        ...(corrige
          ? {
              ...(fond.titre !== undefined ? { titre: fond.titre.trim() } : {}),
              ...(fond.type !== undefined ? { type: fond.type } : {}),
              ...(fond.echeance !== undefined ? { echeance: fond.echeance } : {}),
              ...(await liens(tx, fond)),
              tri: choixDuPilote(),
              updatedAt: maintenant,
            }
          : {}),
      })
      .where(eq(sujets.id, id));
    if (brouillon !== undefined) await poserReponses(tx);
    if (corrige)
      await logEvent(tx, {
        acteur: 'pilote',
        action: `Sujet corrigé : ${s.titre}`,
        details: { sujet: id, champs: Object.keys(fond) },
      });
    return vueSujet(tx, instance, id);
  });
}
