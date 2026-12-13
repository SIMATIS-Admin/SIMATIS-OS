import { and, asc, eq } from 'drizzle-orm';
import type { Executor, Tx } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import type { OuverturePartage } from './partage-vue.js';
import { planOuvertures, type PlanOuverture } from './schema.js';
import { chargerPlan, PlanInvalide, verifier } from './service.js';

// Les parties qu'un membre du client reçoit en plus de la sienne : Marc les ouvre une à une, au niveau
// de son choix. Rien d'ouvert par défaut. La publication suivante envoie (ou retire) ce qui a changé.
export type Cible = OuverturePartage['cible'];
export type Niveau = OuverturePartage['niveau'];

export type OuvertureVue = {
  id: string;
  acteurId: string;
  personne: string;
  cible: Cible;
  cibleId: string | null;
  libelle: string;
  niveau: Niveau;
};

export class OuvertureIntrouvable extends Error {
  constructor() {
    super('Partie ouverte introuvable dans ce plan');
  }
}

const SANS_CIBLE: Cible[] = ['indicateurs', 'avancement'];

export async function ouvrirPartie(
  db: Executor,
  instance: Instance,
  planId: string,
  valeurs: { acteurId: string; cible: Cible; cibleId?: string | null; niveau?: Niveau },
): Promise<PlanOuverture> {
  verifier(instance);
  return withInstance(db, instance.id, async (tx) => {
    const complet = await chargerPlan(tx, instance.id, planId);
    const acteur = complet.acteurs.find((a) => a.id === valeurs.acteurId);
    if (!acteur || acteur.camp !== 'client' || !acteur.profil) {
      throw new PlanInvalide(
        'Seule une personne du client, avec un profil, peut recevoir une partie.',
      );
    }
    if (acteur.profil === 'dirigeant') {
      throw new PlanInvalide('Le dirigeant voit déjà tout le plan : rien à lui ouvrir.');
    }
    const cibleId = valeurs.cibleId ?? null;
    if (SANS_CIBLE.includes(valeurs.cible)) {
      if (cibleId !== null) throw new PlanInvalide('Cette partie s’ouvre sans cible.');
    } else {
      const existe =
        valeurs.cible === 'chantier'
          ? complet.chantiers.some((c) => c.id === cibleId)
          : complet.actions.some((a) => a.id === cibleId);
      if (!existe) throw new PlanInvalide('Cette partie n’existe pas dans ce plan.');
    }
    const niveau = valeurs.niveau ?? 'detail';
    const lignes = await tx
      .select()
      .from(planOuvertures)
      .where(
        and(
          eq(planOuvertures.instanceId, currentInstance),
          eq(planOuvertures.planId, planId),
          eq(planOuvertures.acteurId, valeurs.acteurId),
          eq(planOuvertures.cible, valeurs.cible),
        ),
      );
    const deja = lignes.find((l) => l.cibleId === cibleId);
    if (deja) {
      const [maj] = await tx
        .update(planOuvertures)
        .set({ niveau, updatedAt: new Date() })
        .where(eq(planOuvertures.id, deja.id))
        .returning();
      return maj!;
    }
    const [cree] = await tx
      .insert(planOuvertures)
      .values({
        instanceId: instance.id,
        planId,
        acteurId: valeurs.acteurId,
        cible: valeurs.cible,
        cibleId,
        niveau,
      })
      .returning();
    return cree!;
  });
}

export async function fermerPartie(
  db: Executor,
  instance: Instance,
  planId: string,
  id: string,
): Promise<void> {
  verifier(instance);
  await withInstance(db, instance.id, async (tx) => {
    const supprimees = await tx
      .delete(planOuvertures)
      .where(
        and(
          eq(planOuvertures.instanceId, currentInstance),
          eq(planOuvertures.planId, planId),
          eq(planOuvertures.id, id),
        ),
      )
      .returning({ id: planOuvertures.id });
    if (supprimees.length === 0) throw new OuvertureIntrouvable();
  });
}

const LIBELLES_FIXES: Partial<Record<Cible, string>> = {
  indicateurs: 'Les indicateurs',
  avancement: 'L’avancement global',
};

export async function listerOuvertures(
  db: Executor,
  instance: Instance,
  planId: string,
): Promise<OuvertureVue[]> {
  verifier(instance);
  return withInstance(db, instance.id, async (tx) => {
    const complet = await chargerPlan(tx, instance.id, planId);
    const lignes = await tx
      .select()
      .from(planOuvertures)
      .where(and(eq(planOuvertures.instanceId, currentInstance), eq(planOuvertures.planId, planId)))
      .orderBy(asc(planOuvertures.createdAt));
    const nom = new Map(complet.acteurs.map((a) => [a.id, a.libelle]));
    const vues: OuvertureVue[] = [];
    for (const l of lignes) {
      const chantier = complet.chantiers.find((c) => c.id === l.cibleId);
      const action = complet.actions.find((a) => a.id === l.cibleId);
      const libelle =
        LIBELLES_FIXES[l.cible] ??
        (l.cible === 'chantier' && chantier
          ? `Chantier ${chantier.numero} : ${chantier.titre}`
          : l.cible === 'action' && action
            ? `${action.ref} ${action.titre}`
            : null);
      // Une cible supprimée depuis n'a plus d'effet et n'est plus proposée.
      if (libelle === null) continue;
      vues.push({
        id: l.id,
        acteurId: l.acteurId,
        personne: nom.get(l.acteurId) ?? '',
        cible: l.cible,
        cibleId: l.cibleId,
        libelle,
        niveau: l.niveau,
      });
    }
    return vues;
  });
}

// Ce que la publication d'une personne doit tenir compte : ses ouvertures, telles quelles.
export async function ouverturesDeActeur(
  tx: Tx,
  planId: string,
  acteurId: string,
): Promise<OuverturePartage[]> {
  const lignes = await tx
    .select()
    .from(planOuvertures)
    .where(
      and(
        eq(planOuvertures.instanceId, currentInstance),
        eq(planOuvertures.planId, planId),
        eq(planOuvertures.acteurId, acteurId),
      ),
    );
  return lignes.map((l) => ({ cible: l.cible, cibleId: l.cibleId, niveau: l.niveau }));
}
