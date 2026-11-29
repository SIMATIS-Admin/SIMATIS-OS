import {
  boolean,
  date,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { instanceIsolation, metierColumns } from '../db/columns.js';
import type { ContenuPlan, Retouche, Visuel } from './contenu.js';

// Plan de communication : un seul actif et au plus un brouillon proposé par Claude.
export const marketingPlans = pgTable(
  'marketing_plans',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ...metierColumns(),
    statut: text('statut', { enum: ['brouillon', 'actif'] }).notNull(),
    contenu: jsonb('contenu').$type<ContenuPlan>().notNull(),
  },
  (t) => [
    uniqueIndex('marketing_plans_statut_idx').on(t.instanceId, t.statut),
    instanceIsolation('marketing_plans'),
  ],
);

// Une publication par jour.
export const marketingPublications = pgTable(
  'marketing_publications',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ...metierColumns(),
    jour: date('jour').notNull(),
    theme: text('theme').notNull().default(''),
    texte: text('texte').notNull(),
    visuel: jsonb('visuel').$type<Visuel>(),
    sources: jsonb('sources').$type<string[]>().notNull().default([]),
    aVerifier: jsonb('a_verifier').$type<string[]>().notNull().default([]),
    matiere: text('matiere').notNull().default(''),
    origine: text('origine', { enum: ['claude', 'importee'] }).notNull(),
    modifiee: boolean('modifiee').notNull().default(false),
    publieeLe: timestamp('publiee_le', { withTimezone: true }),
    retouche: jsonb('retouche').$type<Retouche>(),
  },
  (t) => [
    uniqueIndex('marketing_publications_jour_idx').on(t.instanceId, t.jour),
    instanceIsolation('marketing_publications'),
  ],
);

// Ce que le pilote a demandé au prochain passage de la routine.
export const marketingDemandes = pgTable(
  'marketing_demandes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ...metierColumns(),
    semaine: date('semaine'),
    plan: boolean('plan').notNull().default(false),
  },
  (t) => [
    uniqueIndex('marketing_demandes_instance_idx').on(t.instanceId),
    instanceIsolation('marketing_demandes'),
  ],
);
