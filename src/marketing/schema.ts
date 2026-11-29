import {
  boolean,
  date,
  index,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { contacts, opportunites } from '../crm/schema.js';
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
    // Premier plan appliqué sans accord préalable : le pilote est invité à le relire.
    aRelire: boolean('a_relire').notNull().default(false),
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
    // Repère du pilote : « relue, bonne à publier ». Elle ne déclenche aucun envoi.
    valideeLe: timestamp('validee_le', { withTimezone: true }),
  },
  (t) => [
    uniqueIndex('marketing_publications_jour_idx').on(t.instanceId, t.jour),
    instanceIsolation('marketing_publications'),
  ],
);

// Photo du pilote pour une publication : en base, jamais dans le dépôt.
export const marketingPhotos = pgTable(
  'marketing_photos',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ...metierColumns(),
    publicationId: uuid('publication_id')
      .notNull()
      .references(() => marketingPublications.id, { onDelete: 'cascade' }),
    typeMime: text('type_mime').notNull(),
    image: text('image').notNull(),
  },
  (t) => [
    uniqueIndex('marketing_photos_publication_idx').on(t.instanceId, t.publicationId),
    instanceIsolation('marketing_photos'),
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

// Semaines dont la préparation est déjà partie seule : l'écran ne la relance jamais.
export const marketingSemainesLancees = pgTable(
  'marketing_semaines_lancees',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ...metierColumns(),
    semaine: date('semaine').notNull(),
  },
  (t) => [
    uniqueIndex('marketing_semaines_lancees_idx').on(t.instanceId, t.semaine),
    instanceIsolation('marketing_semaines_lancees'),
  ],
);

// Une réaction notée par le pilote : qui, à quelle publication, et la suite au Radar.
export const marketingReactions = pgTable(
  'marketing_reactions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ...metierColumns(),
    publicationId: uuid('publication_id')
      .notNull()
      .references(() => marketingPublications.id, { onDelete: 'cascade' }),
    reagiLe: date('reagi_le').notNull(),
    type: text('type', { enum: ['aime', 'commentaire', 'message', 'autre'] }).notNull(),
    prenom: text('prenom').notNull().default(''),
    nom: text('nom').notNull(),
    fonction: text('fonction').notNull().default(''),
    entreprise: text('entreprise').notNull().default(''),
    lienLinkedin: text('lien_linkedin').notNull().default(''),
    note: text('note').notNull().default(''),
    contactId: uuid('contact_id').references(() => contacts.id, { onDelete: 'set null' }),
    opportuniteId: uuid('opportunite_id').references(() => opportunites.id, {
      onDelete: 'set null',
    }),
  },
  (t) => [
    index('marketing_reactions_instance_idx').on(t.instanceId),
    instanceIsolation('marketing_reactions'),
  ],
);
