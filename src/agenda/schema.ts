import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { instanceIsolation, metierColumns } from '../db/columns.js';
import { mailMessages } from '../messages/schema.js';
import type { Invite } from './types.js';

const date = (nom: string) => timestamp(nom, { withTimezone: true });

// Copie des agendas. L'OS lit ces tables, jamais le fournisseur.
export const agendas = pgTable(
  'agendas',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ...metierColumns(),
    // relie : celui de quelqu'un d'autre. os : il n'existe que dans l'OS.
    sorte: text('sorte', { enum: ['moi', 'relie', 'os'] }).notNull(),
    fournisseur: text('fournisseur', { enum: ['google', 'infomaniak', 'lien', 'os'] }).notNull(),
    cle: text('cle').notNull(),
    nom: text('nom').notNull(),
    nomChoisi: text('nom_choisi'),
    couleur: text('couleur'),
    couleurChoisie: text('couleur_choisie'),
    // Visible à l'écran ; compte dans les rendez-vous et les heures prises.
    affiche: boolean('affiche').notNull().default(true),
    suivi: boolean('suivi').notNull().default(false),
    droits: text('droits', { enum: ['modification', 'lecture', 'occupe'] }).notNull(),
    principal: boolean('principal').notNull().default(false),
    genre: text('genre', { enum: ['simple', 'salle', 'feries'] })
      .notNull()
      .default('simple'),
    lien: text('lien'),
    // Jusqu'où les changements ont été suivis, et pour quel jour les séries ont été dépliées.
    repere: text('repere'),
    deplieLe: text('deplie_le'),
    releveLe: date('releve_le'),
    // Revenu vide alors qu'il ne l'était pas : la copie attend un second avis.
    videLe: date('vide_le'),
    erreur: text('erreur'),
    supprimeLe: date('supprime_le'),
  },
  (t) => [
    uniqueIndex('agendas_cle_idx').on(t.instanceId, t.fournisseur, t.cle),
    instanceIsolation('agendas'),
  ],
);
export type Agenda = typeof agendas.$inferSelect;

const agendaId = () =>
  uuid('agenda_id')
    .notNull()
    .references(() => agendas.id, { onDelete: 'cascade' });

// Le fichier de chaque événement, pour le déplier et le modifier sans rien perdre de ce qu'il porte.
export const agendaObjets = pgTable(
  'agenda_objets',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ...metierColumns(),
    agendaId: agendaId(),
    cle: text('cle').notNull(),
    version: text('version').notNull(),
    ics: text('ics').notNull(),
  },
  (t) => [
    uniqueIndex('agenda_objets_cle_idx').on(t.agendaId, t.cle),
    instanceIsolation('agenda_objets'),
  ],
);

// Une ligne par date.
export const agendaEvenements = pgTable(
  'agenda_evenements',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ...metierColumns(),
    agendaId: agendaId(),
    // Ce que le reste de l'OS retient d'un rendez-vous (`rendez_vous.event_id`). Ne change jamais.
    eventId: text('event_id').notNull(),
    cle: text('cle').notNull(),
    uid: text('uid').notNull(),
    occurrence: text('occurrence').notNull().default(''),
    titre: text('titre').notNull().default(''),
    description: text('description'),
    lieu: text('lieu'),
    debut: date('debut').notNull(),
    fin: date('fin').notNull(),
    journee: boolean('journee').notNull().default(false),
    occupe: boolean('occupe').notNull().default(true),
    organisateur: text('organisateur'),
    invites: jsonb('invites').$type<Invite[]>().notNull().default([]),
    maReponse: text('ma_reponse', { enum: ['oui', 'non', 'peut_etre', 'attente'] }),
    lienVisio: text('lien_visio'),
    lien: text('lien'),
    couleur: text('couleur'),
    regle: text('regle'),
    rappelMin: integer('rappel_min'),
    idOs: text('id_os'),
    version: text('version').notNull(),
    supprimeLe: date('supprime_le'),
  },
  (t) => [
    uniqueIndex('agenda_evenements_occurrence_idx').on(t.agendaId, t.uid, t.occurrence),
    index('agenda_evenements_debut_idx').on(t.instanceId, t.debut),
    index('agenda_evenements_event_idx').on(t.instanceId, t.eventId),
    index('agenda_evenements_uid_idx').on(t.instanceId, t.uid),
    instanceIsolation('agenda_evenements'),
  ],
);
export type LigneEvenement = typeof agendaEvenements.$inferSelect;

// Les fichiers d'invitation reçus par mail, lus une fois chacun. Une réponse d'invité n'existe qu'ici :
// l'agenda, lui, ne la connaît pas.
export const agendaInvitations = pgTable(
  'agenda_invitations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ...metierColumns(),
    // Vide quand la copie des mails a été effacée.
    messageId: uuid('message_id').references(() => mailMessages.id, { onDelete: 'set null' }),
    // Vide : le fichier ne disait rien d'utile.
    methode: text('methode', { enum: ['REQUEST', 'REPLY', 'CANCEL'] }),
    uid: text('uid').notNull().default(''),
    occurrence: text('occurrence').notNull().default(''),
    debut: date('debut'),
    // Une invitation : le fichier tel que reçu.
    ics: text('ics'),
    // Ce que Marc y a répondu : après un refus, l'agenda n'en garde rien.
    maReponse: text('ma_reponse', { enum: ['oui', 'peut_etre', 'non'] }),
    // Une réponse : qui, quoi, quand.
    adresse: text('adresse'),
    reponse: text('reponse', { enum: ['oui', 'non', 'peut_etre', 'attente'] }),
    le: date('le').notNull(),
  },
  (t) => [
    uniqueIndex('agenda_invitations_message_idx').on(t.messageId),
    index('agenda_invitations_uid_idx').on(t.instanceId, t.uid),
    instanceIsolation('agenda_invitations'),
  ],
);
