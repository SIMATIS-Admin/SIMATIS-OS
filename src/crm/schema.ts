import { sql } from 'drizzle-orm';
import {
  boolean,
  date,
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

export const entreprises = pgTable(
  'entreprises',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ...metierColumns(),
    nom: text('nom').notNull(),
    secteur: text('secteur'),
    ville: text('ville'),
    taille: integer('taille'),
    domaine: text('domaine'),
    // The legal identity of the company, confirmed from the State directory in the living base.
    // Local to the OS (never sent to a CRM, never overwritten by a sync): it links this company
    // to the one of the base.
    siren: text('siren'),
  },
  (t) => [
    index('entreprises_instance_idx').on(t.instanceId),
    index('entreprises_siren_idx').on(t.instanceId, t.siren),
    // A copied record is identified by its source: syncs update it instead of duplicating it.
    uniqueIndex('entreprises_source_idx').on(t.instanceId, t.source, t.sourceId),
    instanceIsolation('entreprises'),
  ],
);

export const contacts = pgTable(
  'contacts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ...metierColumns(),
    entrepriseId: uuid('entreprise_id').references(() => entreprises.id),
    // Le nom complet reste la valeur lue partout ; un déclencheur le recompose à partir du prénom et
    // du nom de famille, et vide ceux-ci quand le nom complet change seul.
    nom: text('nom').notNull(),
    prenom: text('prenom'),
    nomFamille: text('nom_famille'),
    fonction: text('fonction'),
    email: text('email'),
    telephone: text('telephone'),
    role: text('role'),
  },
  (t) => [
    index('contacts_instance_idx').on(t.instanceId),
    uniqueIndex('contacts_source_idx').on(t.instanceId, t.source, t.sourceId),
    instanceIsolation('contacts'),
  ],
);

export type Qualification = {
  besoin: number;
  decideur: number;
  budget: number;
  timing: number;
  engagement: number;
};

export const opportunites = pgTable(
  'opportunites',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ...metierColumns(),
    entrepriseId: uuid('entreprise_id').references(() => entreprises.id),
    contactId: uuid('contact_id').references(() => contacts.id),
    titre: text('titre').notNull(),
    etape: text('etape').notNull(),
    // Recurring deal: `montant` is then per month, over `dureeEngagementMois`. OS-only, HubSpot
    // knows nothing of it and the sync leaves it alone.
    modeFacturation: text('mode_facturation', { enum: ['spot', 'recurrent'] })
      .notNull()
      .default('spot'),
    dureeEngagementMois: integer('duree_engagement_mois').notNull().default(12),
    taciteReconduction: boolean('tacite_reconduction').notNull().default(true),
    // Hand-set win probability for this deal only (0-100); null = the stage's standard one. OS-only
    // like the billing terms: never sent to HubSpot.
    probabiliteManuelle: integer('probabilite_manuelle'),
    // Estimated signing date, hand-set; OS-only like the probability. Falls back on `echeance` (the
    // HubSpot close date) when empty. Drives the pipe's cash projection in Gestion.
    signatureEstimee: date('signature_estimee'),
    // Start of a won recurring deal: past `dureeEngagementMois` after it, the deal leaves the signed
    // revenue. Set when the deal is won, hand-editable, OS-only; null = never ends.
    debutEngagement: date('debut_engagement'),
    montant: integer('montant'),
    echeance: date('echeance'),
    clos: text('clos', { enum: ['gagne', 'perdu'] }),
    motif: text('motif'),
    proprietaire: text('proprietaire'),
    // Where the deal came from (fair, network…); `source` is the tool the record was copied from.
    origine: text('origine'),
    // Manual placement inside the Radar (0-3). Null keeps the automatic placement derived from
    // outreach attempts and replies. OS-only: this is never written back to the CRM.
    radarEtapeManuelle: integer('radar_etape_manuelle'),
    // Manual channel shown in the Radar. Null keeps the channel inferred from the latest activity.
    radarCanalManuel: text('radar_canal_manuel', {
      enum: ['Téléphone', 'LinkedIn', 'E-mail', 'À préciser', 'SalesNav'],
    }),
    // First observed entry into each Radar step (0-3), used for conversion-time indicators.
    radarEtapesDates: jsonb('radar_etapes_dates')
      .$type<Record<string, string>>()
      .notNull()
      .default({}),
    qualification: jsonb('qualification').$type<Qualification>(),
    potentiel: text('potentiel'),
    faisabilite: text('faisabilite'),
    prochaineEtape: text('prochaine_etape'),
    // HubSpot « last activity date », then each activity marked done in the OS.
    derniereActivite: timestamp('derniere_activite', { withTimezone: true }),
    // Date each stage was entered (HubSpot hs_date_entered_<stage>, or moves made in the OS).
    etapesDates: jsonb('etapes_dates').$type<Record<string, string>>().notNull().default({}),
  },
  (t) => [
    index('opportunites_instance_idx').on(t.instanceId),
    uniqueIndex('opportunites_source_idx').on(t.instanceId, t.source, t.sourceId),
    instanceIsolation('opportunites'),
  ],
);

export const taches = pgTable(
  'taches',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ...metierColumns(),
    opportuniteId: uuid('opportunite_id').references(() => opportunites.id),
    contactId: uuid('contact_id').references(() => contacts.id),
    entrepriseId: uuid('entreprise_id').references(() => entreprises.id),
    // Person or company chosen in the OS: the HubSpot sync no longer overwrites the links.
    lienChoisi: boolean('lien_choisi').notNull().default(false),
    titre: text('titre').notNull(),
    canal: text('canal', { enum: ['email', 'appel', 'tache'] }).notNull(),
    echeance: timestamp('echeance', { withTimezone: true }),
    // Date décalée dans l'OS seul (ventilation) : la synchro du CRM ne la réécrit plus.
    echeanceChoisie: boolean('echeance_choisie').notNull().default(false),
    faitAt: timestamp('fait_at', { withTimezone: true }),
    prepare: boolean('prepare').notNull().default(false),
    notes: text('notes'),
    // Pipedrive-like activity: exact type (canal is derived from it), optional time of day,
    // duration and busy flag. HubSpot knows none of these but the CALL / EMAIL / TODO type.
    type: text('type', {
      enum: ['appel', 'email', 'tache', 'reunion', 'echeance', 'dejeuner'],
    })
      .notNull()
      .default('tache'),
    // Chosen in the OS: the HubSpot sync no longer overwrites it.
    typeChoisi: boolean('type_choisi').notNull().default(false),
    avecHeure: boolean('avec_heure').notNull().default(false),
    dureeMinutes: integer('duree_minutes'),
    occupe: boolean('occupe').notNull().default(false),
    // Tâche du découpage d'un plan d'action : elle reste dans l'OS de Marc, jamais envoyée au relais
    // ni à un CRM.
    interne: boolean('interne').notNull().default(false),
    // Action du plan que la tâche fait avancer. Pas de `.references()` ici : le schéma du plan
    // importe déjà celui du CRM. La clé étrangère (suppression de l'action = lien effacé) est dans
    // la migration, et le service du plan d'action en est le seul écrivain.
    planActionId: uuid('plan_action_id'),
    // Indicateur du plan dont le recul a donné cette tâche « Confier une mission » (cockpit, lot 3b).
    // Même raison que ci-dessus pour l'absence de `.references()` : la clé étrangère est dans la
    // migration.
    missionIndicateurId: uuid('mission_indicateur_id'),
  },
  (t) => [
    index('taches_instance_echeance_idx').on(t.instanceId, t.echeance),
    index('taches_plan_action_idx').on(t.planActionId),
    uniqueIndex('taches_source_idx').on(t.instanceId, t.source, t.sourceId),
    instanceIsolation('taches'),
  ],
);

// Many-to-many links, like HubSpot. The single-link columns (opportunites.contact_id…) stay as
// the primary link, so the pipeline, tasks and fiches keep reading them unchanged.
export const affaireContacts = pgTable(
  'affaire_contacts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ...metierColumns(),
    opportuniteId: uuid('opportunite_id')
      .notNull()
      .references(() => opportunites.id, { onDelete: 'cascade' }),
    contactId: uuid('contact_id')
      .notNull()
      .references(() => contacts.id, { onDelete: 'cascade' }),
    principal: boolean('principal').notNull().default(false),
  },
  (t) => [
    uniqueIndex('affaire_contacts_paire_idx').on(t.instanceId, t.opportuniteId, t.contactId),
    index('affaire_contacts_contact_idx').on(t.contactId),
    instanceIsolation('affaire_contacts'),
  ],
);

export const affaireEntreprises = pgTable(
  'affaire_entreprises',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ...metierColumns(),
    opportuniteId: uuid('opportunite_id')
      .notNull()
      .references(() => opportunites.id, { onDelete: 'cascade' }),
    entrepriseId: uuid('entreprise_id')
      .notNull()
      .references(() => entreprises.id, { onDelete: 'cascade' }),
    principal: boolean('principal').notNull().default(false),
  },
  (t) => [
    uniqueIndex('affaire_entreprises_paire_idx').on(t.instanceId, t.opportuniteId, t.entrepriseId),
    index('affaire_entreprises_entreprise_idx').on(t.entrepriseId),
    instanceIsolation('affaire_entreprises'),
  ],
);

export const contactEntreprises = pgTable(
  'contact_entreprises',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ...metierColumns(),
    contactId: uuid('contact_id')
      .notNull()
      .references(() => contacts.id, { onDelete: 'cascade' }),
    entrepriseId: uuid('entreprise_id')
      .notNull()
      .references(() => entreprises.id, { onDelete: 'cascade' }),
    principal: boolean('principal').notNull().default(false),
  },
  (t) => [
    uniqueIndex('contact_entreprises_paire_idx').on(t.instanceId, t.contactId, t.entrepriseId),
    index('contact_entreprises_entreprise_idx').on(t.entrepriseId),
    instanceIsolation('contact_entreprises'),
  ],
);

// Every address of a contact. `contacts.email` stays the primary one (HubSpot and the readers of
// that column keep working); the other addresses live in the OS only.
export const contactEmails = pgTable(
  'contact_emails',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ...metierColumns(),
    contactId: uuid('contact_id')
      .notNull()
      .references(() => contacts.id, { onDelete: 'cascade' }),
    email: text('email').notNull(),
    principal: boolean('principal').notNull().default(false),
  },
  (t) => [
    uniqueIndex('contact_emails_paire_idx').on(t.instanceId, t.contactId, t.email),
    uniqueIndex('contact_emails_principal_idx')
      .on(t.contactId)
      .where(sql`${t.principal}`),
    index('contact_emails_email_idx').on(t.instanceId, t.email),
    instanceIsolation('contact_emails'),
  ],
);

// Contact or company a Google meeting is about, chosen by the pilot when the guests' emails
// do not tell it (Google has no such notion: the link lives in the OS only).
export const rdvLiens = pgTable(
  'rdv_liens',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ...metierColumns(),
    eventId: text('event_id').notNull(),
    contactId: uuid('contact_id').references(() => contacts.id),
    entrepriseId: uuid('entreprise_id').references(() => entreprises.id),
  },
  (t) => [
    uniqueIndex('rdv_liens_event_idx').on(t.instanceId, t.eventId),
    instanceIsolation('rdv_liens'),
  ],
);

// A calendar block the pilot treats as a client meeting. Google stays the source of the block
// (event_id); the title and times are a copy so the record opens outside the agenda window.
// statut: a_trier (not decided yet), rdv (a commercial meeting), ignore (not one, never shown again).
export const rendezVous = pgTable(
  'rendez_vous',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ...metierColumns(),
    eventId: text('event_id').notNull(),
    titre: text('titre').notNull().default(''),
    debut: timestamp('debut', { withTimezone: true }),
    fin: timestamp('fin', { withTimezone: true }),
    lieu: text('lieu'),
    // Lien de la visio (Google Meet) créée depuis l'OS.
    lienVisio: text('lien_visio'),
    // Guests' emails (the pilot excluded), kept to offer creating the ones the CRM does not know.
    participants: jsonb('participants').$type<string[]>().notNull().default([]),
    statut: text('statut').notNull().default('a_trier'),
    // Qui a fixé le statut : aucun (pas encore examiné), auto (classement automatique, qui peut
    // se corriger) ou manuel (choix de Marc, jamais écrasé).
    tri: text('tri').notNull().default('aucun'),
    compteRendu: text('compte_rendu'),
    compteRenduAt: timestamp('compte_rendu_at', { withTimezone: true }),
    // Rangé d'office par Claude, il se dit non relu jusqu'à ce que Marc l'ait lu ou corrigé. Sans
    // origine : écrit avant cette règle, donc par Marc.
    compteRenduOrigine: text('compte_rendu_origine', { enum: ['pilote', 'claude'] }),
    compteRenduReluAt: timestamp('compte_rendu_relu_at', { withTimezone: true }),
    // Transcript d'un enregistrement, gardé dans le rendez-vous à la demande de Marc.
    transcript: text('transcript'),
    transcriptAt: timestamp('transcript_at', { withTimezone: true }),
    // Pris pendant la visio, pour Marc seul : ne part jamais chez le client.
    notes: text('notes'),
    // Les points à aborder déjà cochés.
    points: jsonb('points').$type<string[]>().notNull().default([]),
    // L'invitation a demandé l'accord pour l'enregistrement.
    accordDemande: boolean('accord_demande').notNull().default(false),
  },
  (t) => [
    uniqueIndex('rendez_vous_event_idx').on(t.instanceId, t.eventId),
    instanceIsolation('rendez_vous'),
  ],
);

export const rdvContacts = pgTable(
  'rdv_contacts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ...metierColumns(),
    rendezVousId: uuid('rendez_vous_id')
      .notNull()
      .references(() => rendezVous.id, { onDelete: 'cascade' }),
    contactId: uuid('contact_id')
      .notNull()
      .references(() => contacts.id, { onDelete: 'cascade' }),
  },
  (t) => [
    uniqueIndex('rdv_contacts_paire_idx').on(t.instanceId, t.rendezVousId, t.contactId),
    index('rdv_contacts_contact_idx').on(t.contactId),
    instanceIsolation('rdv_contacts'),
  ],
);

export const rdvEntreprises = pgTable(
  'rdv_entreprises',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ...metierColumns(),
    rendezVousId: uuid('rendez_vous_id')
      .notNull()
      .references(() => rendezVous.id, { onDelete: 'cascade' }),
    entrepriseId: uuid('entreprise_id')
      .notNull()
      .references(() => entreprises.id, { onDelete: 'cascade' }),
  },
  (t) => [
    uniqueIndex('rdv_entreprises_paire_idx').on(t.instanceId, t.rendezVousId, t.entrepriseId),
    index('rdv_entreprises_entreprise_idx').on(t.entrepriseId),
    instanceIsolation('rdv_entreprises'),
  ],
);

export const rdvAffaires = pgTable(
  'rdv_affaires',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ...metierColumns(),
    rendezVousId: uuid('rendez_vous_id')
      .notNull()
      .references(() => rendezVous.id, { onDelete: 'cascade' }),
    opportuniteId: uuid('opportunite_id')
      .notNull()
      .references(() => opportunites.id, { onDelete: 'cascade' }),
  },
  (t) => [
    uniqueIndex('rdv_affaires_paire_idx').on(t.instanceId, t.rendezVousId, t.opportuniteId),
    index('rdv_affaires_affaire_idx').on(t.opportuniteId),
    instanceIsolation('rdv_affaires'),
  ],
);

export const activites = pgTable(
  'activites',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ...metierColumns(),
    // History of a record (Pipedrive timeline): note, appel, email, reunion.
    type: text('type').notNull(),
    contactId: uuid('contact_id').references(() => contacts.id),
    entrepriseId: uuid('entreprise_id').references(() => entreprises.id),
    opportuniteId: uuid('opportunite_id').references(() => opportunites.id),
    titre: text('titre'),
    at: timestamp('at', { withTimezone: true }).notNull(),
    resume: text('resume'),
  },
  (t) => [
    index('activites_instance_at_idx').on(t.instanceId, t.at),
    uniqueIndex('activites_source_idx').on(t.instanceId, t.source, t.sourceId),
    instanceIsolation('activites'),
  ],
);

// What the instance's mailbox says about a contact, read in the background: how many mails were
// sent to them and received from them (automatic replies and bounces left out). Counts and dates
// only, never the content. It sorts the open deals without a meeting between the Pipeline and the
// Radar, with nothing written to the CRM.
export const contactEchangesMail = pgTable(
  'contact_echanges_mail',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ...metierColumns(),
    contactId: uuid('contact_id')
      .notNull()
      .references(() => contacts.id, { onDelete: 'cascade' }),
    envoyes: integer('envoyes').notNull().default(0),
    recus: integer('recus').notNull().default(0),
    dernierEnvoi: timestamp('dernier_envoi', { withTimezone: true }),
    dernierRecu: timestamp('dernier_recu', { withTimezone: true }),
    luLe: timestamp('lu_le', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('contact_echanges_mail_contact_idx').on(t.instanceId, t.contactId),
    instanceIsolation('contact_echanges_mail'),
  ],
);
