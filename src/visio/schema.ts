import {
  boolean,
  customType,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { rendezVous } from '../crm/schema.js';
import { instanceIsolation, metierColumns } from '../db/columns.js';

const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType: () => 'bytea',
});

export const STATUTS_ENREGISTREMENT = ['en_cours', 'clos', 'transcrit', 'erreur'] as const;
export type StatutEnregistrement = (typeof STATUTS_ENREGISTREMENT)[number];
export const COMMANDES_AUTIS = ['pause', 'reprendre', 'arreter'] as const;
export type CommandeAutis = (typeof COMMANDES_AUTIS)[number];
export const PISTES = ['moi', 'autres'] as const;
export type Piste = (typeof PISTES)[number];

// Une session d'enregistrement d'une visio, rattachée à son rendez-vous.
export const enregistrementsVisio = pgTable(
  'enregistrements_visio',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ...metierColumns(),
    rendezVousId: uuid('rendez_vous_id')
      .notNull()
      .references(() => rendezVous.id, { onDelete: 'cascade' }),
    statut: text('statut', { enum: STATUTS_ENREGISTREMENT }).notNull().default('en_cours'),
    debutAt: timestamp('debut_at', { withTimezone: true }).notNull().defaultNow(),
    finAt: timestamp('fin_at', { withTimezone: true }),
    // Dernier signe de vie de la capture : une session muette trop longtemps est close d'office.
    dernierMorceauAt: timestamp('dernier_morceau_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    transcript: text('transcript'),
    transcriptBrut: text('transcript_brut'),
    relecture: jsonb('relecture').$type<{
      etat: 'attente' | 'en_cours' | 'corrige' | 'echec' | 'manuelle';
    }>(),
    // Résumé rédigé par Claude à partir du transcript, à relire par Marc.
    resume: text('resume'),
    resumeAt: timestamp('resume_at', { withTimezone: true }),
    // Ce que ce résumé a donné au compte rendu du rendez-vous : redemandé, il prend sa place.
    texteRange: text('texte_range'),
    // Marc l'a vu : il quitte les enregistrements à revoir du cockpit pour l'archive.
    vuAt: timestamp('vu_at', { withTimezone: true }),
    // Ce qu'Autis dit de lui pendant qu'il enregistre, et ce que l'OS lui demande. Un ancien Autis ne
    // donne jamais signe : il ne se pilote pas d'ici.
    signeAt: timestamp('signe_at', { withTimezone: true }),
    enPause: boolean('en_pause').notNull().default(false),
    secondes: integer('secondes'),
    commande: text('commande', { enum: COMMANDES_AUTIS }),
  },
  (t) => [
    index('enregistrements_visio_rdv_idx').on(t.rendezVousId),
    instanceIsolation('enregistrements_visio'),
  ],
);

// Un fichier audio autonome d'environ 30 s d'une piste. Le son est supprimé une fois transcrit.
export const morceauxVisio = pgTable(
  'morceaux_visio',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ...metierColumns(),
    enregistrementId: uuid('enregistrement_id')
      .notNull()
      .references(() => enregistrementsVisio.id, { onDelete: 'cascade' }),
    piste: text('piste', { enum: PISTES }).notNull(),
    rang: integer('rang').notNull(),
    debutMs: integer('debut_ms').notNull().default(0),
    mime: text('mime').notNull().default('audio/webm'),
    audio: bytea('audio'),
    texte: text('texte'),
  },
  (t) => [
    uniqueIndex('morceaux_visio_piste_rang_idx').on(t.enregistrementId, t.piste, t.rang),
    instanceIsolation('morceaux_visio'),
  ],
);

export type EnregistrementVisio = typeof enregistrementsVisio.$inferSelect;
export type MorceauVisio = typeof morceauxVisio.$inferSelect;
