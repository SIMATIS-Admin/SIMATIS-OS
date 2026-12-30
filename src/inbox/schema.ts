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
import { contacts, entreprises, taches } from '../crm/schema.js';
import { instanceIsolation, metierColumns } from '../db/columns.js';
import { propositions } from '../propositions/schema.js';

export const TYPES_SUJET = [
  'mail_a_repondre',
  'devis',
  'diagnostic',
  'compte_rendu',
  'brouillon_non_envoye',
  'a_valider',
  'autre',
] as const;
// `site`: a request left on the public website's contact form. `test-vma`: a result of the VMA test.
// `wispr`: a meeting note read in Wispr Flow by the Inbox routine. `partenaire`: news from a partner
// OS through the agents relay. `linkedin`: a LinkedIn message notification filed in Gmail.
export const ORIGINES_SUJET = [
  'messagerie',
  'agenda',
  'cerveau',
  'os',
  'site',
  'test-vma',
  'wispr',
  'partenaire',
  'linkedin',
] as const;
// `sans_suite` : classé sans rien en faire ; jamais reporté dans le second cerveau.
export const STATUTS_SUJET = ['a_traiter', 'tache', 'traite', 'sans_suite'] as const;
// Ce qui a clos une entrée. Un message parti ne se reprend pas. `dans_mails` : l'OS l'a retirée, sa
// conversation la montre déjà dans « À répondre ».
export const ISSUES_SUJET = [
  'fait',
  'reponse',
  'livre_blanc',
  'compte_rendu',
  'dans_mails',
] as const;
export const PRIORITE_MIN = 1;
export const PRIORITE_MAX = 5;
export const PRIORITE_DEFAUT = 3;

// Source of the entries added by hand in the Inbox screen.
export const SOURCE_MANUELLE = 'manuel';

export type TypeSujet = (typeof TYPES_SUJET)[number];
export type OrigineSujet = (typeof ORIGINES_SUJET)[number];
export type StatutSujet = (typeof STATUTS_SUJET)[number];
export type IssueSujet = (typeof ISSUES_SUJET)[number];

// Inbox subject: something important to handle, dropped by a routine or by a proposal.
// `sourceId` carries the stable key given by the depositor: one subject per key, forever.
export const sujets = pgTable(
  'sujets',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ...metierColumns(),
    type: text('type', { enum: TYPES_SUJET }).notNull(),
    titre: text('titre').notNull(),
    resume: text('resume'),
    // Le message d'origine en entier (mail), quand la messagerie sait le rendre.
    contenu: text('contenu'),
    origine: text('origine', { enum: ORIGINES_SUJET }).notNull(),
    lien: text('lien'),
    echeance: timestamp('echeance', { withTimezone: true }),
    // 1 (basse) à 5 (haute) ; 3 par défaut, comme une entrée sans besoin particulier.
    priorite: integer('priorite').notNull().default(PRIORITE_DEFAUT),
    contactId: uuid('contact_id').references(() => contacts.id),
    entrepriseId: uuid('entreprise_id').references(() => entreprises.id),
    propositionId: uuid('proposition_id').references(() => propositions.id),
    statut: text('statut', { enum: STATUTS_SUJET }).notNull().default('a_traiter'),
    tacheId: uuid('tache_id').references(() => taches.id),
    traiteAt: timestamp('traite_at', { withTimezone: true }),
    traitePar: text('traite_par'),
    // When the Inbox routine reported the handling back into the second brain.
    reporteAt: timestamp('reporte_at', { withTimezone: true }),
    // Entries added by hand: when the Inbox routine noted their creation in the second brain.
    noteCerveauAt: timestamp('note_cerveau_at', { withTimezone: true }),
    // LinkedIn : quand le texte complet du message a été lu sur LinkedIn (absent = l'aperçu du mail seul).
    texteLuAt: timestamp('texte_lu_at', { withTimezone: true }),
    // LinkedIn : heure d'arrivée du mail de notification (borne de la recherche sur LinkedIn).
    recuLe: timestamp('recu_le', { withTimezone: true }),
    reponsePreparee: jsonb('reponse_preparee').$type<ReponsePreparee>(),
    compteRenduPrepare: jsonb('compte_rendu_prepare').$type<CompteRenduPrepare>(),
    // Ce que la routine de tri propose pour l'entrée, ou la marque d'un choix du pilote.
    tri: jsonb('tri').$type<TriSujet>(),
    suivi: boolean('suivi').notNull().default(false),
    // Première ouverture par le pilote.
    ouvertLe: timestamp('ouvert_le', { withTimezone: true }),
    // Mise en attente : l'entrée quitte la liste jusque-là. Sans rapport avec son échéance.
    revientLe: timestamp('revient_le', { withTimezone: true }),
    // Ce que le pilote a commencé à écrire (réponse, notes), gardé au fil de la frappe.
    brouillon: text('brouillon'),
    // Réponse copiée pour partir d'ailleurs (LinkedIn) : l'OS demande si elle a été envoyée.
    reponseCopieeLe: timestamp('reponse_copiee_le', { withTimezone: true }),
    // Entrées rangées d'un même geste, remises ensemble.
    lot: uuid('lot'),
    issue: text('issue', { enum: ISSUES_SUJET }),
  },
  (t) => [
    index('sujets_instance_statut_idx').on(t.instanceId, t.statut),
    uniqueIndex('sujets_source_idx').on(t.instanceId, t.source, t.sourceId),
    instanceIsolation('sujets'),
  ],
);

// Décision que la routine de tri propose pour une entrée ouverte. `classer` et `doublon` la rangent
// sans suite, `tache` la transforme en tâche ; `repondre` et `a_voir` la laissent au pilote.
export const DECISIONS_TRI = ['classer', 'tache', 'repondre', 'doublon', 'a_voir'] as const;
export type DecisionTri = (typeof DECISIONS_TRI)[number];

// `propose` : en attente d'acquittement. `acquitte` : appliquée par le pilote. `ecarte` : le pilote
// a décidé lui-même pour cette entrée (modifiée, remise à traiter, sortie d'un paquet) ; le tri ne la
// propose plus jamais.
export type TriSujet =
  // `avant` : la proposition que le pilote a écartée en rangeant, rendue s'il remet le rangement.
  { etat: 'ecarte'; le: string; avant?: TriPropose | null } | TriPropose;
export type TriPropose = {
  etat: 'propose' | 'acquitte';
  decision: DecisionTri;
  raison: string;
  proposeLe: string;
  // Entrée que celle-ci double (décision `doublon`).
  doublonDe: string | null;
  // Échéance proposée pour la tâche (décision `tache`).
  echeance: string | null;
};

// Réponse que la routine a rédigée pour un mail à répondre : le texte et, quand elle l'a créé, le
// brouillon de la messagerie. Rien n'est envoyé par l'OS : c'est le pilote qui valide dans sa messagerie.
export type ReponsePreparee = {
  objet: string | null;
  texte: string;
  lienBrouillon: string | null;
  prepareeLe: string;
};

// Compte rendu rédigé par la routine d'après la transcription ou le résumé de la réunion. Il remplit
// le champ de l'entrée « compte rendu » : le pilote le relit, le corrige, puis l'enregistre.
export type CompteRenduPrepare = {
  texte: string;
  prepareeLe: string;
  dossier?: DossierRdv;
  // Marc a écrit ou corrigé ce texte : il n'est pas à relire.
  deMarc?: boolean;
};

// Ce que l'OS a repéré, sans IA, autour d'une visio enregistrée : le rendez-vous de l'agenda et les
// personnes de la fiche CRM. Calculé une fois, à la préparation ; Marc le corrige avant d'acquitter.
export type DossierRdv = {
  sessionVisioId: string;
  // Rendez-vous propre à la visio (souvent « os:… », créé hors agenda).
  sourceRdvEventId: string;
  rdv: { eventId: string; titre: string; debut: string | null } | null;
  rdvCertain: boolean;
  candidats: { eventId: string; titre: string; debut: string | null }[];
  interlocuteurs: {
    contactId: string;
    nom: string;
    entreprise: string | null;
    principal: boolean;
  }[];
  // La suite déduite du compte rendu (livraison 2) : lignes que Marc coche, corrige ou écarte.
  suite?: LigneSuite[];
  // Le compte rendu est déjà sur le rendez-vous : il ne reste que la suite à valider.
  range?: true;
};

// Ce que l'exécuteur a lu dans la visio : une suite annoncée, avec son degré de certitude.
export type SuiteAnnoncee = {
  diagnostic?: { certain: boolean };
  rdv?: { titre: string; debut: string; certain: boolean };
  relance?: { titre: string; echeance: string; certain: boolean };
};

// Au plus une ligne par genre. `coche` est l'état initial de la case : seules les lignes dites
// clairement dans la visio sont cochées d'avance.
export type LigneSuite =
  | {
      genre: 'diagnostic';
      nom: string;
      coche: boolean;
      existant: { id: string; nom: string } | null;
    }
  | {
      genre: 'rdv';
      titre: string;
      debut: string;
      coche: boolean;
      dejaAgenda: { eventId: string; titre: string; debut: string | null } | null;
    }
  | { genre: 'relance'; titre: string; echeance: string; coche: boolean };

export type Sujet = typeof sujets.$inferSelect;

// Meeting read in Wispr Flow, one per Wispr id. The full transcript is kept only for a critical
// meeting; unticking « critique » deletes it.
export const reunionsWispr = pgTable(
  'reunions_wispr',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ...metierColumns(),
    wisprId: text('wispr_id').notNull(),
    sujetId: uuid('sujet_id')
      .notNull()
      .references(() => sujets.id),
    titre: text('titre').notNull(),
    debutAt: timestamp('debut_at', { withTimezone: true }).notNull(),
    participants: jsonb('participants').$type<string[]>().notNull().default([]),
    resume: text('resume'),
    critique: boolean('critique').notNull().default(false),
    transcript: text('transcript'),
    transcriptAt: timestamp('transcript_at', { withTimezone: true }),
  },
  (t) => [
    uniqueIndex('reunions_wispr_wispr_idx').on(t.instanceId, t.wisprId),
    index('reunions_wispr_sujet_idx').on(t.sujetId),
    instanceIsolation('reunions_wispr'),
  ],
);

export type ReunionWispr = typeof reunionsWispr.$inferSelect;

// Entry prepared by Claude in an add conversation, shown to the pilot before it is added.
export type BrouillonSujet = {
  type: Exclude<TypeSujet, 'a_valider'>;
  titre: string;
  resume: string | null;
  echeance: string | null;
};
export type MessageEchange = { de: 'pilote' | 'claude'; texte: string; at: string };
// `attente_claude`: the runner has to pick it up; `attente_pilote`: Claude answered (or failed).
export const STATUTS_ECHANGE = [
  'attente_claude',
  'en_cours',
  'attente_pilote',
  'ajoute',
  'annule',
] as const;
export type StatutEchange = (typeof STATUTS_ECHANGE)[number];

// Add conversation: the pilot says what to add, Claude (through the runner) turns it into an entry.
export const echangesAjout = pgTable(
  'echanges_ajout',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ...metierColumns(),
    statut: text('statut', { enum: STATUTS_ECHANGE }).notNull().default('attente_claude'),
    messages: jsonb('messages').$type<MessageEchange[]>().notNull().default([]),
    brouillon: jsonb('brouillon').$type<BrouillonSujet>(),
    erreur: text('erreur'),
    // Since when Claude is expected to answer: past the delay, the request is given up.
    demandeAt: timestamp('demande_at', { withTimezone: true }).notNull().defaultNow(),
    sujetId: uuid('sujet_id').references(() => sujets.id),
  },
  (t) => [
    index('echanges_ajout_statut_idx').on(t.instanceId, t.statut),
    instanceIsolation('echanges_ajout'),
  ],
);

export type EchangeAjout = typeof echangesAjout.$inferSelect;

// Ce que l'assistant de l'Inbox peut proposer sur un lot d'entrées (jeu fermé).
export type OperationAssistant =
  | { op: 'sans_suite'; ids: string[] }
  | { op: 'a_traiter'; ids: string[] }
  | { op: 'tache'; ids: string[]; echeance: string | null }
  // L'entrée quitte la liste jusqu'à cet instant.
  | { op: 'attente'; ids: string[]; jusqua: string }
  | { op: 'priorite'; ids: string[]; priorite: number }
  | { op: 'echeance'; ids: string[]; echeance: string | null }
  // Réponse rédigée pour une entrée : rangée dans l'entrée à l'application, jamais envoyée.
  | { op: 'reponse'; ids: string[]; objet: string | null; texte: string };
export type ChangementAssistant = {
  operation: OperationAssistant;
  resume: string;
  // Les titres tels que Claude les a lus, pour que le pilote voie sur quoi porte le changement.
  titres: string[];
};
export type MessageAssistant = {
  id: string;
  de: 'marc' | 'claude';
  texte: string;
  creeLe: string;
  // Demande du pilote : nombre d'entrées du lot, ou titre de l'entrée quand elle porte sur une seule.
  portee?: number;
  entree?: string;
  // L'entrée visée : son fil ne se mêle pas à celui d'une autre entrée ni à celui des lots.
  entreeId?: string;
  changements?: ChangementAssistant[];
  statut?: 'en_attente' | 'appliquee' | 'ecartee';
  appliquees?: number[];
  bilan?: string;
  // Claude n'a pas su quoi faire de la consigne : le pilote la reprend.
  incompris?: true;
  // Par quoi commencer, d'après Claude : des entrées du lot, la première d'abord.
  ordre?: string[];
};
export type ConversationAssistant = {
  messages: MessageAssistant[];
  // Le lot de la demande en cours, dans l'ordre où Claude le lit (il désigne les entrées par rang).
  // `entree` : la demande porte sur l'entrée ouverte, lue en entier, et peut rendre une réponse rédigée.
  enCours: { demandeLe: string; ids: string[]; mode?: 'lot' | 'entree' } | null;
  erreur?: string;
};

// La conversation de l'assistant de l'Inbox : une par espace (celui d'où le pilote regarde).
export const inboxAssistant = pgTable(
  'inbox_assistant',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ...metierColumns(),
    conversation: jsonb('conversation').$type<ConversationAssistant>().notNull(),
  },
  (t) => [
    uniqueIndex('inbox_assistant_instance_idx').on(t.instanceId),
    instanceIsolation('inbox_assistant'),
  ],
);
