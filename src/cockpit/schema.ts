import { date, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { instanceIsolation, metierColumns } from '../db/columns.js';
import type { CleSeance, Programme } from './programme.js';

// Une ligne par jour et par instance : l'espace choisi par le pilote, le programme calculé et les
// séances déjà faites. Le jour est celui de Paris, en AAAA-MM-JJ.
export const cockpitJours = pgTable(
  'cockpit_jours',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ...metierColumns(),
    jour: date('jour').notNull(),
    // Slug forcé par le sélecteur ; `mon-activite` force Mon activité.
    mandatChoisi: text('mandat_choisi'),
    programme: jsonb('programme').$type<Programme>(),
    seancesFaites: jsonb('seances_faites').$type<CleSeance[]>().notNull().default([]),
    genereAt: timestamp('genere_at', { withTimezone: true }),
  },
  (t) => [
    uniqueIndex('cockpit_jours_jour_idx').on(t.instanceId, t.jour),
    instanceIsolation('cockpit_jours'),
  ],
);
