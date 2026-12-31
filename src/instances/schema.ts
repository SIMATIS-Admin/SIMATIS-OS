import { jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import type { ObjectifActivite } from '../cockpit/objectif.js';

export type InstanceType = 'propre' | 'mandat' | 'prospect';

export type InstanceConfig = {
  sous?: string;
  couleur?: string;
  modules?: string[];
  // Second lock for real writes to third-party tools (the first is REAL_WRITES on the server).
  ecrituresReelles?: boolean;
  // Pipeline: an open deal without any activity for this many days shows as inactive (14).
  inactiviteJours?: number;
  // Dashboard funnel settings (pilotage/funnel.ts); defaults apply when missing.
  funnel?: Record<string, number>;
  // Mandate only: in closing (qualified prospect, real data) or signed. Missing = signed.
  phase?: 'closing' | 'en_cours';
  // Site web screen (module site-web): the website's Google Analytics 4 property.
  siteWeb?: { proprieteId: string; proprieteNom: string };
  // Same screen, counted by Cloudflare instead of Google when set (its key stays in the secrets).
  siteWebCloudflare?: { compte: string; hote: string };
  // Mandate only: start of the mandate (AAAA-MM-JJ). The living base reads the mailbox from there.
  debutMandat?: string;
  // Diagnostic module: reread the last final reports / opening decks before writing a new one (default true).
  diagnostic?: {
    relireFinaux?: boolean;
    relireSupports?: boolean;
    relireRestitutions?: boolean;
  };
  // Étapes du pipeline propres à l'instance, quand elle n'a plus de CRM (reprises de HubSpot par
  // `crm:detacher`). Sans elles, le pipeline natif par défaut s'applique.
  pipeline?: {
    etapes: {
      id: string;
      label: string;
      ordre: number;
      clos: boolean;
      gagne: boolean;
      probabilite?: number | null;
    }[];
  };
  // Mandate only: its name in the calendar's « P - <client> x <SIMATIS> » titles, which mark a day
  // of presence at the client (the cockpit reads them to know the day's mandate).
  agenda?: { nom: string };
  // Own activity only: the activity objective the cockpit derives the prospecting rhythm from
  // (cockpit/objectif.ts); missing fields fall back to OBJECTIF_DEFAUT.
  objectif?: Partial<ObjectifActivite>;
  // Mandate created from (or linked to) a deal of the own activity.
  origine?: { opportuniteId: string; entrepriseId: string | null };
};

export const instances = pgTable('instances', {
  id: uuid('id').primaryKey().defaultRandom(),
  slug: text('slug').notNull().unique(),
  nom: text('nom').notNull(),
  type: text('type', { enum: ['propre', 'mandat', 'prospect'] }).notNull(),
  statut: text('statut', { enum: ['actif', 'archive'] })
    .notNull()
    .default('actif'),
  config: jsonb('config').$type<InstanceConfig>().notNull().default({}),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export type Instance = typeof instances.$inferSelect;
