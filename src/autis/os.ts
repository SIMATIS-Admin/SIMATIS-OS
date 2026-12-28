import type { Database } from '../db.js';
import { zoned } from '../connecteurs/google/creneaux.js';
import { getContact, getEntreprise, searchContacts, searchEntreprises } from '../crm/service.js';
import { createTache, TacheInvalide } from '../crm/taches.js';
import { getInstanceBySlug } from '../instances/service.js';
import { ErreurAutis, type FicheAutis } from './store.js';

/** Ce que le carnet sait faire dans l'OS : trouver une fiche et créer une tâche, rien d'autre. */
export type LienOS = {
  chercher(q: string): Promise<(FicheAutis & { detail: string })[]>;
  trouver(fiche: Pick<FicheAutis, 'type' | 'id'>): Promise<FicheAutis>;
  creerTache(tache: {
    titre: string;
    notes: string;
    echeance: string | null;
    fiche?: FicheAutis | null;
  }): Promise<string>;
};
const RESULTATS_PAR_TYPE = 6;

export function creerLienOS(db: Database, slug: string): LienOS {
  const espace = async () => {
    const instance = await getInstanceBySlug(db, slug);
    if (!instance) throw new ErreurAutis('L’espace relié au carnet est introuvable.', 503);
    return instance;
  };
  return {
    async chercher(q) {
      if (q.trim().length < 2) return [];
      const { id } = await espace();
      const [societes, personnes] = await Promise.all([
        searchEntreprises(db, id, q),
        searchContacts(db, id, q),
      ]);
      return [
        ...societes.slice(0, RESULTATS_PAR_TYPE).map((e) => ({
          type: 'entreprise' as const,
          id: e.id,
          nom: e.nom,
          detail: e.ville ?? '',
        })),
        ...personnes.slice(0, RESULTATS_PAR_TYPE).map((c) => ({
          type: 'contact' as const,
          id: c.id,
          nom: c.nom,
          detail: c.entreprise ?? '',
        })),
      ];
    },
    async trouver({ type, id }) {
      const instance = await espace();
      const fiche = await (type === 'contact' ? getContact : getEntreprise)(db, instance.id, id);
      if (!fiche) throw new ErreurAutis('Cette fiche n’existe plus dans l’OS.', 404);
      return { type, id, nom: fiche.nom };
    },
    async creerTache({ titre, notes, echeance, fiche }) {
      const instance = await espace();
      try {
        const tache = await createTache(
          db,
          instance,
          {
            titre,
            notes,
            // Midi : la tâche reste sur son jour, quel que soit le fuseau de l'appareil.
            echeance: echeance ? zoned(echeance, '12:00', 'Europe/Paris').toISOString() : null,
            ...(fiche?.type === 'contact' ? { contactId: fiche.id } : {}),
            ...(fiche?.type === 'entreprise' ? { entrepriseId: fiche.id } : {}),
          },
          // La tâche reste dans l'OS : aucune écriture vers un CRM ne part du carnet.
          { secretsDir: '', realWrites: false },
        );
        if (!('id' in tache)) throw new Error('Tâche non créée');
        return tache.id;
      } catch (e) {
        if (fiche && e instanceof TacheInvalide)
          throw new ErreurAutis(
            `La fiche « ${fiche.nom} » n’existe plus dans l’OS. Rattachez la note à une autre fiche.`,
            409,
          );
        throw e;
      }
    },
  };
}
