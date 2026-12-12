import { and, eq, max } from 'drizzle-orm';
import type { z } from 'zod';
import { contacts } from '../crm/schema.js';
import type { Executor, Tx } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { refSuivante } from './refs.js';
import {
  acteurCreation,
  acteurPatch,
  actionCreation,
  actionPatch,
  chantierCreation,
  chantierPatch,
  jalonCreation,
  jalonPatch,
  phaseCreation,
  phasePatch,
  responsabiliteCreation,
  responsabilitePatch,
  type GenreElement,
} from './saisie.js';
import {
  planActeurs,
  planActions,
  planChantiers,
  planJalons,
  planPhases,
  planResponsabilites,
  plansAction,
} from './schema.js';
import { estFige, MESSAGE_FIGE } from './cycle.js';
import {
  decrireAjout,
  decrireModification,
  decrireSuppression,
  nomElement,
  tracer,
} from './trace.js';
import { exigerPagesRetirees } from './partage-garde.js';
import { PlanIntrouvable, PlanInvalide, toucherPlan, verifier } from './service.js';

export class ElementIntrouvable extends Error {
  constructor() {
    super('Élément introuvable dans ce plan');
  }
}

type Valeurs = Record<string, unknown>;
// `raison` : pourquoi on change (la demande de Marc à Claude), gardée avec l'entrée d'historique.
type Options = { raison?: string | null | undefined };

// Les six tables ont toutes `id` et `updated_at` : la modification et la suppression sont les mêmes.
// Ce qui change d'un genre à l'autre (règles, appartenance au plan) est traité genre par genre.
const TABLES = {
  phases: planPhases,
  acteurs: planActeurs,
  chantiers: planChantiers,
  actions: planActions,
  responsabilites: planResponsabilites,
  jalons: planJalons,
} as const satisfies Record<GenreElement, unknown>;
type TableCommune = typeof planActions;
const tableDe = (genre: GenreElement) => TABLES[genre] as unknown as TableCommune;

function lire<S extends z.ZodType>(schema: S, valeurs: unknown): z.output<S> {
  const resultat = schema.safeParse(valeurs);
  if (!resultat.success)
    throw new PlanInvalide(resultat.error.issues[0]?.message ?? 'Valeur invalide');
  return resultat.data;
}

const exigerOrdreDates = (debut?: string | null, fin?: string | null) => {
  // Les dates sont des « AAAA-MM-JJ » : l'ordre des textes est l'ordre des jours.
  if (debut && fin && fin < debut) throw new PlanInvalide('La fin précède le début');
};

async function exigerPlan(tx: Tx, instance: Instance, planId: string): Promise<void> {
  const [plan] = await tx
    .select({ id: plansAction.id, nature: plansAction.nature, statut: plansAction.statut })
    .from(plansAction)
    .where(and(eq(plansAction.id, planId), eq(plansAction.instanceId, instance.id)));
  if (!plan) throw new PlanIntrouvable();
  // Toute écriture d'élément passe par ici : un plan commercial envoyé est figé.
  if (estFige(plan)) throw new PlanInvalide(MESSAGE_FIGE);
}

async function exigerChantier(tx: Tx, planId: string, id: string) {
  const [c] = await tx
    .select()
    .from(planChantiers)
    .where(and(eq(planChantiers.id, id), eq(planChantiers.planId, planId)));
  if (!c) throw new PlanInvalide("Ce chantier n'appartient pas à ce plan");
  return c;
}

async function exigerAction(tx: Tx, planId: string, id: string) {
  const [a] = await tx
    .select()
    .from(planActions)
    .where(and(eq(planActions.id, id), eq(planActions.planId, planId)));
  if (!a) throw new PlanInvalide("Cette action n'appartient pas à ce plan");
  return a;
}

async function exigerActeur(tx: Tx, planId: string, id: string) {
  const [a] = await tx
    .select()
    .from(planActeurs)
    .where(and(eq(planActeurs.id, id), eq(planActeurs.planId, planId)));
  if (!a) throw new PlanInvalide("Cet acteur n'appartient pas à ce plan");
  return a;
}

async function exigerContact(tx: Tx, id: string) {
  const [c] = await tx
    .select({ id: contacts.id })
    .from(contacts)
    .where(and(eq(contacts.instanceId, currentInstance), eq(contacts.id, id)));
  if (!c) throw new PlanInvalide('Contact introuvable dans cet espace');
}

function exigerProfil(camp: string, profil: string | null | undefined) {
  if (profil && camp !== 'client')
    throw new PlanInvalide('Un profil (dirigeant, membre) ne concerne que les acteurs du client');
}

const prochainOrdre = async (
  tx: Tx,
  table: typeof planChantiers | typeof planActions | typeof planPhases,
  planId: string,
) => {
  const [m] = await tx
    .select({ m: max(table.ordre) })
    .from(table)
    .where(eq(table.planId, planId));
  return (m?.m ?? -1) + 1;
};

export async function ajouterElement(
  db: Executor,
  instance: Instance,
  planId: string,
  genre: GenreElement,
  valeurs: unknown,
  options: Options = {},
): Promise<{ id: string }> {
  verifier(instance);
  return withInstance(db, instance.id, async (tx) => {
    await exigerPlan(tx, instance, planId);
    const base = { instanceId: instance.id };
    let ligne: { id: string }[];
    switch (genre) {
      case 'phases': {
        const v = lire(phaseCreation, valeurs);
        exigerOrdreDates(v.debut, v.fin);
        ligne = await tx
          .insert(planPhases)
          .values({
            ...base,
            ...v,
            planId,
            ordre: v.ordre ?? (await prochainOrdre(tx, planPhases, planId)),
          })
          .returning({ id: planPhases.id });
        break;
      }
      case 'acteurs': {
        const v = lire(acteurCreation, valeurs);
        exigerProfil(v.camp, v.profil);
        if (v.contactId) await exigerContact(tx, v.contactId);
        ligne = await tx
          .insert(planActeurs)
          .values({ ...base, ...v, planId })
          .returning({ id: planActeurs.id });
        break;
      }
      case 'chantiers': {
        const v = lire(chantierCreation, valeurs);
        const [m] = await tx
          .select({ m: max(planChantiers.numero) })
          .from(planChantiers)
          .where(eq(planChantiers.planId, planId));
        ligne = await tx
          .insert(planChantiers)
          .values({
            ...base,
            ...v,
            planId,
            numero: v.numero ?? (m?.m ?? 0) + 1,
            ordre: v.ordre ?? (await prochainOrdre(tx, planChantiers, planId)),
          })
          .returning({ id: planChantiers.id });
        break;
      }
      case 'actions': {
        const v = lire(actionCreation, valeurs);
        exigerOrdreDates(v.debut, v.fin);
        let chantierId: string;
        let racine: string;
        if (v.parentId) {
          const parent = await exigerAction(tx, planId, v.parentId);
          if (parent.parentId)
            throw new PlanInvalide('Une sous-action ne peut pas avoir de sous-action');
          chantierId = parent.chantierId;
          racine = parent.ref;
        } else {
          if (!v.chantierId) throw new PlanInvalide('Chantier requis');
          const chantier = await exigerChantier(tx, planId, v.chantierId);
          chantierId = chantier.id;
          racine = String(chantier.numero);
        }
        const refs = (
          await tx
            .select({ ref: planActions.ref })
            .from(planActions)
            .where(eq(planActions.planId, planId))
        ).map((r) => r.ref);
        ligne = await tx
          .insert(planActions)
          .values({
            ...base,
            ...v,
            planId,
            chantierId,
            parentId: v.parentId ?? null,
            ref: v.ref ?? refSuivante(racine, refs),
            ordre: v.ordre ?? (await prochainOrdre(tx, planActions, planId)),
          })
          .returning({ id: planActions.id });
        break;
      }
      case 'responsabilites': {
        const v = lire(responsabiliteCreation, valeurs);
        exigerOrdreDates(v.du, v.au);
        await exigerAction(tx, planId, v.actionId);
        await exigerActeur(tx, planId, v.acteurId);
        ligne = await tx
          .insert(planResponsabilites)
          .values({ ...base, ...v })
          .returning({ id: planResponsabilites.id });
        break;
      }
      case 'jalons': {
        const v = lire(jalonCreation, valeurs);
        if (v.actionId) await exigerAction(tx, planId, v.actionId);
        ligne = await tx
          .insert(planJalons)
          .values({ ...base, ...v, planId })
          .returning({ id: planJalons.id });
        break;
      }
    }
    const id = ligne[0]!.id;
    await tracer(
      tx,
      planId,
      async () => {
        const cree = await trouver(tx, planId, genre, id);
        return cree ? decrireAjout(genre, await nomElement(tx, genre, cree)) : null;
      },
      options,
    );
    await toucherPlan(tx, planId);
    return { id };
  });
}

// L'élément, seulement s'il appartient à ce plan. Une responsabilité n'a pas de plan propre : elle
// appartient au plan de son action.
async function trouver(
  tx: Tx,
  planId: string,
  genre: GenreElement,
  id: string,
): Promise<Valeurs | undefined> {
  if (genre === 'responsabilites') {
    const [ligne] = await tx
      .select({ r: planResponsabilites })
      .from(planResponsabilites)
      .innerJoin(planActions, eq(planActions.id, planResponsabilites.actionId))
      .where(and(eq(planResponsabilites.id, id), eq(planActions.planId, planId)));
    return ligne?.r;
  }
  const table = tableDe(genre);
  const [ligne] = await tx
    .select()
    .from(table)
    .where(and(eq(table.id, id), eq(table.planId, planId)));
  return ligne;
}

export async function modifierElement(
  db: Executor,
  instance: Instance,
  planId: string,
  genre: GenreElement,
  elementId: string,
  patch: unknown,
  options: Options = {},
): Promise<{ id: string }> {
  verifier(instance);
  return withInstance(db, instance.id, async (tx) => {
    await exigerPlan(tx, instance, planId);
    const actuel = await trouver(tx, planId, genre, elementId);
    if (!actuel) throw new ElementIntrouvable();
    // Les règles se contrôlent sur la valeur après modification, pas sur le seul champ envoyé :
    // changer seulement la fin d'une phase doit comparer la nouvelle fin au début existant.
    const apres = (v: Valeurs) => ({
      ...actuel,
      ...Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined)),
    });
    let donnees: Valeurs;
    switch (genre) {
      case 'phases': {
        donnees = lire(phasePatch, patch);
        const f = apres(donnees);
        exigerOrdreDates(f.debut as string, f.fin as string);
        break;
      }
      case 'acteurs': {
        donnees = lire(acteurPatch, patch);
        const f = apres(donnees);
        exigerProfil(f.camp as string, f.profil as string | null);
        if (donnees.contactId) await exigerContact(tx, donnees.contactId as string);
        break;
      }
      case 'chantiers':
        donnees = lire(chantierPatch, patch);
        break;
      case 'actions': {
        donnees = lire(actionPatch, patch);
        const f = apres(donnees);
        exigerOrdreDates(f.debut as string | null, f.fin as string | null);
        break;
      }
      case 'responsabilites': {
        donnees = lire(responsabilitePatch, patch);
        const f = apres(donnees);
        exigerOrdreDates(f.du as string | null, f.au as string | null);
        if (donnees.acteurId) await exigerActeur(tx, planId, donnees.acteurId as string);
        break;
      }
      case 'jalons':
        donnees = lire(jalonPatch, patch);
        if (donnees.actionId) await exigerAction(tx, planId, donnees.actionId as string);
        break;
    }
    const table = tableDe(genre);
    await tx
      .update(table)
      .set({ ...donnees, updatedAt: new Date() })
      .where(eq(table.id, elementId));
    await tracer(
      tx,
      planId,
      async () => decrireModification(genre, await nomElement(tx, genre, actuel), actuel, donnees),
      options,
    );
    await toucherPlan(tx, planId);
    return { id: elementId };
  });
}

export async function supprimerElement(
  db: Executor,
  instance: Instance,
  planId: string,
  genre: GenreElement,
  elementId: string,
  options: Options = {},
): Promise<void> {
  verifier(instance);
  await withInstance(db, instance.id, async (tx) => {
    await exigerPlan(tx, instance, planId);
    const existant = await trouver(tx, planId, genre, elementId);
    if (!existant) throw new ElementIntrouvable();
    if (genre === 'acteurs') await exigerPagesRetirees(tx, { acteurId: elementId });
    if (genre === 'chantiers') {
      const [action] = await tx
        .select({ id: planActions.id })
        .from(planActions)
        .where(eq(planActions.chantierId, elementId))
        .limit(1);
      if (action) throw new PlanInvalide('Le chantier contient des actions');
    }
    const table = tableDe(genre);
    await tx.delete(table).where(eq(table.id, elementId));
    await tracer(
      tx,
      planId,
      async () => decrireSuppression(genre, await nomElement(tx, genre, existant)),
      options,
    );
    await toucherPlan(tx, planId);
  });
}
