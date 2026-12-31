import { sql } from 'drizzle-orm';
import {
  boolean,
  index,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { instanceIsolation, metierColumns } from '../db/columns.js';

export type CleRoutine =
  | 'inbox'
  | 'quotidienne'
  | 'nettoyage'
  | 'hebdo'
  | 'evenement'
  | 'base'
  | 'linkedin'
  | 'salesnav'
  | 'marketing'
  | 'question'
  | 'objectif'
  | 'tri';
export type StatutExecution = 'demandee' | 'en_cours' | 'terminee' | 'echouee';
export type EtapeExecution = { etape: string; statut: 'en_cours' | 'fait' | 'echec'; at: string };
// Pourquoi une exécution s'est arrêtée, ou n'est pas partie. Absente quand la routine est allée au
// bout, et sur les exécutions d'avant décembre 2026.
export type CauseExecution =
  | 'mac'
  | 'interrompue'
  | 'delai'
  | 'arret'
  | 'skill'
  | 'engagement'
  | 'connexion'
  | 'rien'
  | 'pause';
export type Rapport = {
  fait: string[];
  attente: string[];
  echec: string[];
  cause?: CauseExecution;
};

// One row per routine and instance: on/off switch, settings, and the Claude skill it runs.
export const routines = pgTable(
  'routines',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ...metierColumns(),
    cle: text('cle', {
      enum: [
        'inbox',
        'quotidienne',
        'nettoyage',
        'hebdo',
        'evenement',
        'base',
        'linkedin',
        'salesnav',
        'marketing',
        'question',
        'objectif',
        'tri',
      ],
    }).notNull(),
    actif: boolean('actif').notNull().default(true),
    params: jsonb('params').$type<Record<string, unknown>>().notNull().default({}),
    skill: text('skill').notNull(),
  },
  (t) => [uniqueIndex('routines_cle_idx').on(t.instanceId, t.cle), instanceIsolation('routines')],
);

export const executions = pgTable(
  'executions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ...metierColumns(),
    routine: text('routine', {
      enum: [
        'inbox',
        'quotidienne',
        'nettoyage',
        'hebdo',
        'evenement',
        'base',
        'linkedin',
        'salesnav',
        'marketing',
        'question',
        'objectif',
        'tri',
      ],
    }).notNull(),
    statut: text('statut', { enum: ['demandee', 'en_cours', 'terminee', 'echouee'] })
      .notNull()
      .default('demandee'),
    demandePar: text('demande_par').notNull(),
    debut: timestamp('debut', { withTimezone: true }),
    fin: timestamp('fin', { withTimezone: true }),
    etapes: jsonb('etapes').$type<EtapeExecution[]>().notNull().default([]),
    rapport: jsonb('rapport').$type<Rapport>(),
  },
  (t) => [
    index('executions_instance_idx').on(t.instanceId, t.createdAt),
    // Vigilance 5: never two open runs of the same routine on one instance.
    uniqueIndex('executions_ouverte_idx')
      .on(t.instanceId, t.routine)
      .where(sql`statut in ('demandee', 'en_cours')`),
    instanceIsolation('executions'),
  ],
);

export type Routine = typeof routines.$inferSelect;
export type Execution = typeof executions.$inferSelect;

// Ce que l'exécuteur sait de Claude sur son poste. `depuis` : début de l'état actuel.
export const ETATS_CLAUDE = ['ok', 'deconnecte', 'limite', 'reseau'] as const;
export type EtatPoste = {
  claude: (typeof ETATS_CLAUDE)[number];
  depuis: string;
  // Fin de la session Claude, quand elle est connue.
  expireLe?: string | undefined;
  // Notes du second cerveau que le poste n'arrive pas à envoyer.
  notes?: EnvoiNotes | undefined;
};
// `dossier` : un autre travail y est en cours, ou il n'est pas dans l'état attendu. `suppressions` et
// `volume` : changements faits à la main que l'exécuteur ne veut pas ou ne peut pas envoyer.
export const REFUS_ENVOI = ['github', 'conflit', 'dossier', 'suppressions', 'volume'] as const;
export type EnvoiNotes = { raison: (typeof REFUS_ENVOI)[number]; nombre: number; depuis: string };

// Workstations running the routine runner: last sign of life, Claude Code version, installed skills.
// Not instance data: one runner serves every instance of the workstation.
export const postes = pgTable('postes', {
  nom: text('nom').primaryKey(),
  vuLe: timestamp('vu_le', { withTimezone: true }).notNull(),
  claude: text('claude'),
  skills: jsonb('skills').$type<string[]>().notNull().default([]),
  // Vide tant qu'un exécuteur récent ne s'est pas signalé.
  etat: jsonb('etat').$type<EtatPoste>(),
});

export type Poste = typeof postes.$inferSelect;
