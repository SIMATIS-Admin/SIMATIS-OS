import { date, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { instanceIsolation, metierColumns } from '../db/columns.js';
import type { CleSeance, Programme } from './programme.js';
import type { Candidat } from './selection.js';
import type { PropositionSemaine } from './semaine.js';

// La carte que le pilote a commencée : une seule à la fois. `id` est celui du candidat.
export type CarteEnCours = { id: Candidat['id']; depuis: string };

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
    // Heure à laquelle chaque séance a été cochée (la colonne « Fait » les classe avec le reste).
    seancesFaitesAt: jsonb('seances_faites_at')
      .$type<Partial<Record<CleSeance, string>>>()
      .notNull()
      .default({}),
    enCours: jsonb('en_cours').$type<CarteEnCours>(),
    genereAt: timestamp('genere_at', { withTimezone: true }),
  },
  (t) => [
    uniqueIndex('cockpit_jours_jour_idx').on(t.instanceId, t.jour),
    instanceIsolation('cockpit_jours'),
  ],
);

// Une ligne par semaine (identifiée par son lundi) et par instance : la proposition du vendredi,
// puis la semaine validée par le pilote. Une fois validée, elle ne se recalcule plus.
export const cockpitSemaines = pgTable(
  'cockpit_semaines',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ...metierColumns(),
    lundi: date('lundi').notNull(),
    proposition: jsonb('proposition').$type<PropositionSemaine>().notNull(),
    valideeLe: timestamp('validee_le', { withTimezone: true }),
  },
  (t) => [
    uniqueIndex('cockpit_semaines_lundi_idx').on(t.instanceId, t.lundi),
    instanceIsolation('cockpit_semaines'),
  ],
);
