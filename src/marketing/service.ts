import { and, asc, eq, gte, inArray, lte } from 'drizzle-orm';
import type { Executor, Tx } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { decaler, jourDe } from '../pilotage/realisees.js';
import { etatPublication, lundiDe, type ContenuPlan, type Visuel } from './contenu.js';
import { oublierPhoto } from './photos.js';
import { executions } from '../routines/schema.js';
import { demanderExecution } from '../routines/service.js';
import {
  marketingDemandes,
  marketingPhotos,
  marketingPlans,
  marketingPublications,
  marketingSemainesLancees,
} from './schema.js';

export class MarketingRefuse extends Error {}
export class JourPris extends MarketingRefuse {}

export async function plans(tx: Tx) {
  const rows = await tx
    .select()
    .from(marketingPlans)
    .where(eq(marketingPlans.instanceId, currentInstance));
  const de = (statut: 'actif' | 'brouillon') =>
    rows.find((r) => r.statut === statut)?.contenu ?? null;
  return {
    actif: de('actif'),
    brouillon: de('brouillon'),
    aRelire: rows.some((r) => r.statut === 'actif' && r.aRelire),
  };
}

export async function poserPlan(
  tx: Tx,
  statut: 'actif' | 'brouillon',
  contenu: ContenuPlan,
  aRelire = false,
) {
  await tx
    .insert(marketingPlans)
    .values({ instanceId: currentInstance, statut, contenu, aRelire })
    .onConflictDoUpdate({
      target: [marketingPlans.instanceId, marketingPlans.statut],
      set: { contenu, aRelire, updatedAt: new Date() },
    });
}

export const deposerBrouillon = (tx: Tx, contenu: ContenuPlan) =>
  poserPlan(tx, 'brouillon', contenu);

const supprimerPlan = (tx: Tx, statut: 'actif' | 'brouillon') =>
  tx
    .delete(marketingPlans)
    .where(and(eq(marketingPlans.instanceId, currentInstance), eq(marketingPlans.statut, statut)));

export const sauverPlan = (db: Executor, i: Instance, contenu: ContenuPlan) =>
  withInstance(db, i.id, async (tx) => {
    await poserPlan(tx, 'actif', contenu);
    return { ok: true };
  });

export const adopterBrouillon = (db: Executor, i: Instance) =>
  withInstance(db, i.id, async (tx) => {
    const { brouillon } = await plans(tx);
    if (!brouillon) throw new MarketingRefuse('Aucun brouillon à adopter');
    await poserPlan(tx, 'actif', brouillon);
    await supprimerPlan(tx, 'brouillon');
    return { ok: true };
  });

export const ecarterBrouillon = (db: Executor, i: Instance) =>
  withInstance(db, i.id, async (tx) => {
    await supprimerPlan(tx, 'brouillon');
    return { ok: true };
  });

// La demande est enregistrée avec l'exécution : un refus (routine en pause) ne laisse rien.
export const demanderPreparation = (
  db: Executor,
  i: Instance,
  demande: { semaine?: string | undefined; plan?: boolean | undefined; auto?: boolean | undefined },
  maintenant = new Date(),
) =>
  withInstance(db, i.id, async (tx) => {
    const semaine = demande.semaine ? lundiDe(demande.semaine) : null;
    if (semaine && decaler(semaine, 4) < jourDe(maintenant))
      throw new MarketingRefuse('Cette semaine est passée');
    // À l'ouverture de l'écran : seulement la semaine en cours ou la suivante, et une seule fois.
    if (demande.auto) {
      const courante = lundiDe(jourDe(maintenant));
      if (!semaine || (semaine !== courante && semaine !== decaler(courante, 7)))
        return { ok: true, lancee: false };
      const [premiere] = await tx
        .insert(marketingSemainesLancees)
        .values({ instanceId: currentInstance, semaine })
        .onConflictDoNothing()
        .returning({ id: marketingSemainesLancees.id });
      if (!premiere) return { ok: true, lancee: false };
    }
    const valeurs = { semaine, plan: demande.plan === true };
    await tx
      .insert(marketingDemandes)
      .values({ instanceId: currentInstance, ...valeurs })
      .onConflictDoUpdate({
        target: marketingDemandes.instanceId,
        set: { ...valeurs, updatedAt: new Date() },
      });
    await demanderExecution(tx, 'marketing', 'pilote');
    return { ok: true, lancee: true };
  });

export async function vueMarketing(
  db: Executor,
  i: Instance,
  semaine: string | undefined,
  maintenant = new Date(),
) {
  const aujourdhui = jourDe(maintenant);
  // Le week-end, on regarde déjà la semaine qui vient.
  const lundi = lundiDe(semaine ?? decaler(aujourdhui, 2));
  return withInstance(db, i.id, async (tx) => {
    const { actif, brouillon, aRelire } = await plans(tx);
    const rows = await tx
      .select()
      .from(marketingPublications)
      .where(
        and(
          eq(marketingPublications.instanceId, currentInstance),
          gte(marketingPublications.jour, lundi),
          lte(marketingPublications.jour, decaler(lundi, 6)),
        ),
      )
      .orderBy(asc(marketingPublications.jour));
    const [enCours] = await tx
      .select({ id: executions.id })
      .from(executions)
      .where(
        and(
          eq(executions.instanceId, currentInstance),
          eq(executions.routine, 'marketing'),
          inArray(executions.statut, ['demandee', 'en_cours']),
        ),
      )
      .limit(1);
    // Sans l'image elle-même : seulement sa version, pour son adresse.
    const photos = await tx
      .select({ id: marketingPhotos.publicationId, maj: marketingPhotos.updatedAt })
      .from(marketingPhotos)
      .where(eq(marketingPhotos.instanceId, currentInstance));
    const versions = new Map(photos.map((p) => [p.id, String(p.maj.getTime())]));
    return {
      enPreparation: !!enCours,
      aujourdhui,
      semaine: lundi,
      plan: actif,
      brouillon,
      planARelire: aRelire,
      planEchu: !!actif && actif.fin < aujourdhui,
      publications: rows.map((p) => ({
        ...p,
        etat: etatPublication(p, aujourdhui),
        photo: versions.get(p.id) ?? null,
      })),
    };
  });
}

export async function publication(tx: Tx, id: string) {
  const [row] = await tx
    .select()
    .from(marketingPublications)
    .where(
      and(eq(marketingPublications.instanceId, currentInstance), eq(marketingPublications.id, id)),
    );
  if (!row) throw new MarketingRefuse('Publication introuvable');
  return row;
}

export const modifierPublication = (
  db: Executor,
  i: Instance,
  id: string,
  change: {
    texte?: string | undefined;
    publiee?: boolean | undefined;
    validee?: boolean | undefined;
    visuel?: Visuel | undefined;
  },
) =>
  withInstance(db, i.id, async (tx) => {
    const p = await publication(tx, id);
    const texte = change.texte !== undefined && change.texte !== p.texte ? change.texte : undefined;
    if (change.validee !== undefined && p.publieeLe)
      throw new MarketingRefuse('Cette publication est déjà publiée');
    await tx
      .update(marketingPublications)
      .set({
        ...(texte === undefined ? {} : { texte, modifiee: true }),
        ...(change.visuel === undefined ? {} : { visuel: change.visuel, modifiee: true }),
        ...(change.publiee === undefined ? {} : { publieeLe: change.publiee ? new Date() : null }),
        ...(change.validee === undefined ? {} : { valideeLe: change.validee ? new Date() : null }),
        updatedAt: new Date(),
      })
      .where(eq(marketingPublications.id, id));
    return { ok: true };
  });

export const importerPublication = (
  db: Executor,
  i: Instance,
  jour: string,
  texte: string,
  remplacer: boolean,
) =>
  withInstance(db, i.id, async (tx) => {
    const [pris] = await tx
      .select()
      .from(marketingPublications)
      .where(
        and(
          eq(marketingPublications.instanceId, currentInstance),
          eq(marketingPublications.jour, jour),
        ),
      );
    if (pris?.publieeLe) throw new MarketingRefuse('Cette publication est déjà publiée');
    if (pris && !remplacer) throw new JourPris('Une publication existe déjà ce jour-là');
    // Le visuel et les sources de la proposition remplacée ne décrivent plus ce texte.
    const neuf = {
      theme: '',
      texte,
      visuel: null,
      sources: [],
      aVerifier: [],
      matiere: '',
      origine: 'importee' as const,
      modifiee: false,
      retouche: null,
      valideeLe: null,
    };
    if (pris) await oublierPhoto(tx, pris.id);
    await tx
      .insert(marketingPublications)
      .values({ instanceId: currentInstance, jour, ...neuf })
      .onConflictDoUpdate({
        target: [marketingPublications.instanceId, marketingPublications.jour],
        set: { ...neuf, updatedAt: new Date() },
      });
    return { ok: true };
  });
