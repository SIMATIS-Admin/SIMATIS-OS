import {
  type AnyPgColumn,
  boolean,
  date,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { contacts, entreprises } from '../crm/schema.js';
import { instanceIsolation, metierColumns } from '../db/columns.js';
import type { Suivi } from './suivi.js';

export const NATURES_PLAN = ['commercial', 'formel'] as const;
export type NaturePlan = (typeof NATURES_PLAN)[number];
export const SOURCES_PLAN = ['diagnostic', 'atelier', 'discussions', 'autre'] as const;
export const STATUTS_PLAN = ['brouillon', 'valide', 'envoye', 'actif', 'clos'] as const;
export const CAMPS = ['simatis', 'client', 'tiers'] as const;
export const PROFILS = ['dirigeant', 'membre'] as const;
export const STATUTS_ACTION = ['a_venir', 'en_cours', 'faite', 'bloquee', 'abandonnee'] as const;
export const ROLES_RACI = ['R', 'A', 'C', 'I'] as const;
// Le premier jet demandé à Claude : en attente, puis effacé au succès ; l'échec garde son message.
export type BrouillonDemande = {
  statut: 'demandee' | 'echec';
  source: 'diagnostic' | 'notes';
  demandeLe: string;
  texte?: string;
  consigne?: string;
  erreur?: string;
};
// La conversation de modification : ce que Marc demande, ce que Claude propose, ce qui a été appliqué.
export type ChangementPropose = { operation: Record<string, unknown>; resume: string };
export type MessagePlan = {
  id: string;
  de: 'marc' | 'claude';
  texte: string;
  creeLe: string;
  changements?: ChangementPropose[];
  statut?: 'en_attente' | 'appliquee' | 'ecartee';
  appliquees?: number[];
};
export type ConversationPlan = {
  messages: MessagePlan[];
  enCours: { demandeLe: string } | null;
  erreur?: string;
};
export const TYPES_JALON = ['jalon', 'revue', 'bilan', 'decision'] as const;

// Un plan d'action : le socle d'une mission (spec du 10 décembre 2026). Le plan commercial vit dans
// l'instance de Marc, rattaché à une entreprise ; le plan formel vit dans l'instance du mandat.
// Les dates sont des jours (« YYYY-MM-DD ») : aucune heure n'a de sens dans un planning.
export const plansAction = pgTable(
  'plans_action',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ...metierColumns(),
    nature: text('nature', { enum: NATURES_PLAN }).notNull(),
    entrepriseId: uuid('entreprise_id').references(() => entreprises.id),
    titre: text('titre').notNull(),
    sourceType: text('source_type', { enum: SOURCES_PLAN }).notNull().default('autre'),
    sourceRef: text('source_ref'),
    demarrage: date('demarrage', { mode: 'string' }),
    // Tant que le démarrage est « par hypothèse », tout le plan se décale avec lui.
    demarrageConfirme: boolean('demarrage_confirme').notNull().default(false),
    statut: text('statut', { enum: STATUTS_PLAN }).notNull().default('brouillon'),
    // Le plan commercial dont ce plan formel est la copie (« prévu à l'offre », lot 4).
    originePlanId: uuid('origine_plan_id').references((): AnyPgColumn => plansAction.id, {
      onDelete: 'set null',
    }),
    brouillon: jsonb('brouillon').$type<BrouillonDemande>(),
    conversation: jsonb('conversation').$type<ConversationPlan>(),
    // Privé : ne part jamais chez le client.
    notePrivee: text('note_privee'),
  },
  (t) => [index('plans_action_instance_idx').on(t.instanceId), instanceIsolation('plans_action')],
);

// Un instantané du plan à un moment figé : « ce qui a été vendu » (plan commercial envoyé) ou une
// version validée (plan formel). Le contenu n'a jamais de note privée. La référence est la dernière.
export const planVersions = pgTable(
  'plan_versions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ...metierColumns(),
    planId: uuid('plan_id')
      .notNull()
      .references(() => plansAction.id, { onDelete: 'cascade' }),
    numero: integer('numero').notNull(),
    libelle: text('libelle'),
    contenu: jsonb('contenu').$type<Record<string, unknown>>().notNull(),
  },
  (t) => [
    index('plan_versions_instance_idx').on(t.instanceId),
    uniqueIndex('plan_versions_plan_numero_idx').on(t.planId, t.numero),
    instanceIsolation('plan_versions'),
  ],
);

export const planPhases = pgTable(
  'plan_phases',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ...metierColumns(),
    planId: uuid('plan_id')
      .notNull()
      .references(() => plansAction.id, { onDelete: 'cascade' }),
    libelle: text('libelle').notNull(),
    debut: date('debut', { mode: 'string' }).notNull(),
    fin: date('fin', { mode: 'string' }).notNull(),
    ordre: integer('ordre').notNull().default(0),
  },
  (t) => [
    index('plan_phases_instance_idx').on(t.instanceId),
    index('plan_phases_plan_idx').on(t.planId),
    instanceIsolation('plan_phases'),
  ],
);

// Une personne ou un groupe qui agit dans le plan. Le profil ne concerne que le camp client
// (dirigeant : voit tout ; membre : voit sa partie, lot 6).
export const planActeurs = pgTable(
  'plan_acteurs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ...metierColumns(),
    planId: uuid('plan_id')
      .notNull()
      .references(() => plansAction.id, { onDelete: 'cascade' }),
    camp: text('camp', { enum: CAMPS }).notNull(),
    contactId: uuid('contact_id').references(() => contacts.id, { onDelete: 'set null' }),
    libelle: text('libelle').notNull(),
    domaine: text('domaine'),
    profil: text('profil', { enum: PROFILS }),
  },
  (t) => [
    index('plan_acteurs_instance_idx').on(t.instanceId),
    index('plan_acteurs_plan_idx').on(t.planId),
    instanceIsolation('plan_acteurs'),
  ],
);

export const planChantiers = pgTable(
  'plan_chantiers',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ...metierColumns(),
    planId: uuid('plan_id')
      .notNull()
      .references(() => plansAction.id, { onDelete: 'cascade' }),
    numero: integer('numero').notNull(),
    titre: text('titre').notNull(),
    priorite: text('priorite'),
    couleur: text('couleur'),
    ordre: integer('ordre').notNull().default(0),
  },
  (t) => [
    index('plan_chantiers_instance_idx').on(t.instanceId),
    index('plan_chantiers_plan_idx').on(t.planId),
    instanceIsolation('plan_chantiers'),
  ],
);

// Une action, ou une sous-action quand `parentId` est renseigné (un seul niveau, règle du service).
export const planActions = pgTable(
  'plan_actions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ...metierColumns(),
    planId: uuid('plan_id')
      .notNull()
      .references(() => plansAction.id, { onDelete: 'cascade' }),
    chantierId: uuid('chantier_id')
      .notNull()
      .references(() => planChantiers.id),
    parentId: uuid('parent_id').references((): AnyPgColumn => planActions.id, {
      onDelete: 'cascade',
    }),
    ref: text('ref').notNull(),
    titre: text('titre').notNull(),
    livrable: text('livrable'),
    debut: date('debut', { mode: 'string' }),
    fin: date('fin', { mode: 'string' }),
    // Activité continue (rituel) : une barre sans fin propre.
    continue: boolean('continue').notNull().default(false),
    // Le retard n'est jamais stocké : il se calcule (fin passée sans être faite).
    statut: text('statut', { enum: STATUTS_ACTION }).notNull().default('a_venir'),
    avancement: integer('avancement'),
    // Privé : ne part jamais chez le client.
    notePrivee: text('note_privee'),
    ordre: integer('ordre').notNull().default(0),
  },
  (t) => [
    index('plan_actions_instance_idx').on(t.instanceId),
    index('plan_actions_plan_idx').on(t.planId),
    index('plan_actions_chantier_idx').on(t.chantierId),
    instanceIsolation('plan_actions'),
  ],
);

// Qui fait quoi (RACI), éventuellement sur une période : le passage de relais d'une même action
// s'écrit comme deux responsabilités datées.
export const planResponsabilites = pgTable(
  'plan_responsabilites',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ...metierColumns(),
    actionId: uuid('action_id')
      .notNull()
      .references(() => planActions.id, { onDelete: 'cascade' }),
    acteurId: uuid('acteur_id')
      .notNull()
      .references(() => planActeurs.id, { onDelete: 'cascade' }),
    role: text('role', { enum: ROLES_RACI }).notNull(),
    du: date('du', { mode: 'string' }),
    au: date('au', { mode: 'string' }),
  },
  (t) => [
    index('plan_responsabilites_instance_idx').on(t.instanceId),
    index('plan_responsabilites_action_idx').on(t.actionId),
    instanceIsolation('plan_responsabilites'),
  ],
);

export const planJalons = pgTable(
  'plan_jalons',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ...metierColumns(),
    planId: uuid('plan_id')
      .notNull()
      .references(() => plansAction.id, { onDelete: 'cascade' }),
    date: date('date', { mode: 'string' }).notNull(),
    libelle: text('libelle').notNull(),
    type: text('type', { enum: TYPES_JALON }).notNull().default('jalon'),
    // Supprimer l'action ne supprime pas le jalon : il garde sa date et perd son rattachement.
    actionId: uuid('action_id').references(() => planActions.id, { onDelete: 'set null' }),
    description: text('description'),
    // Le jour où le jalon a été coché atteint ; vide = pas encore. Un jalon passé et vide est manqué.
    atteintLe: date('atteint_le', { mode: 'string' }),
  },
  (t) => [
    index('plan_jalons_instance_idx').on(t.instanceId),
    index('plan_jalons_plan_idx').on(t.planId),
    instanceIsolation('plan_jalons'),
  ],
);

// Ce qui a changé dans un plan validé ou actif : qui, quand, quoi et pourquoi. Le résumé est écrit
// pour être lu tel quel et ne cite jamais une note privée.
export const planHistorique = pgTable(
  'plan_historique',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ...metierColumns(),
    planId: uuid('plan_id')
      .notNull()
      .references(() => plansAction.id, { onDelete: 'cascade' }),
    acteur: text('acteur').notNull().default('marc'),
    resume: text('resume').notNull(),
    raison: text('raison'),
  },
  (t) => [
    index('plan_historique_instance_idx').on(t.instanceId),
    index('plan_historique_plan_idx').on(t.planId, t.createdAt),
    instanceIsolation('plan_historique'),
  ],
);

export const STATUTS_REVUE = ['preparee', 'tenue'] as const;
// L'état du plan au moment où la revue a été préparée, et ce qui a changé depuis la revue précédente.
export type PreparationRevue = {
  suivi: Suivi;
  changements: string[];
  // Absent des revues préparées avant les indicateurs.
  indicateurs?: {
    libelle: string;
    unite: 'nombre' | 'euros' | 'pourcent';
    valeur: number | null;
    cible: number | null;
    tendance: 'hausse' | 'baisse' | 'stable' | null;
    favorable: boolean | null;
    progression: number | null;
  }[];
};

// Une revue : on la prépare (instantané lisible), on la tient (compte rendu), puis ses décisions
// s'appliquent au plan par la conversation de modification.
export const planRevues = pgTable(
  'plan_revues',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ...metierColumns(),
    planId: uuid('plan_id')
      .notNull()
      .references(() => plansAction.id, { onDelete: 'cascade' }),
    // Supprimer le jalon ne supprime pas la revue.
    jalonId: uuid('jalon_id').references(() => planJalons.id, { onDelete: 'set null' }),
    date: date('date', { mode: 'string' }).notNull(),
    statut: text('statut', { enum: STATUTS_REVUE }).notNull().default('preparee'),
    preparation: jsonb('preparation').$type<PreparationRevue>().notNull(),
    compteRendu: text('compte_rendu'),
    tenueLe: date('tenue_le', { mode: 'string' }),
  },
  (t) => [
    index('plan_revues_instance_idx').on(t.instanceId),
    index('plan_revues_plan_idx').on(t.planId, t.createdAt),
    instanceIsolation('plan_revues'),
  ],
);

// Les dates d'un contrat (ou d'un calendrier imposé) : une référence extérieure au plan. Elles ne
// bougent pas quand on décale le plan et ne font pas partie des versions figées.
export const planDatesContrat = pgTable(
  'plan_dates_contrat',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ...metierColumns(),
    planId: uuid('plan_id')
      .notNull()
      .references(() => plansAction.id, { onDelete: 'cascade' }),
    date: date('date', { mode: 'string' }).notNull(),
    libelle: text('libelle').notNull(),
    // Supprimer l'action ne supprime pas la date : elle garde son jour et perd son rattachement.
    actionId: uuid('action_id').references(() => planActions.id, { onDelete: 'set null' }),
  },
  (t) => [
    index('plan_dates_contrat_instance_idx').on(t.instanceId),
    index('plan_dates_contrat_plan_idx').on(t.planId, t.date),
    instanceIsolation('plan_dates_contrat'),
  ],
);

export type PlanDateContrat = typeof planDatesContrat.$inferSelect;
export const MESURES_INDICATEUR = [
  'rdv',
  'opportunites_creees',
  'commandes_signees',
  'activites',
  'opportunites_chaudes',
  'pipeline',
  'avancement_plan',
  'manuelle',
] as const;
export type MesureIndicateur = (typeof MESURES_INDICATEUR)[number];
export const UNITES_INDICATEUR = ['nombre', 'euros', 'pourcent'] as const;
export const SENS_INDICATEUR = ['hausse', 'baisse'] as const;

// Ce que le plan suit : une mesure du catalogue (relevée toute seule sur le CRM de l'espace) ou une
// saisie manuelle. `cible` et `valeurDepart` sont facultatives : la courbe se lit sans.
export const planIndicateurs = pgTable(
  'plan_indicateurs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ...metierColumns(),
    planId: uuid('plan_id')
      .notNull()
      .references(() => plansAction.id, { onDelete: 'cascade' }),
    libelle: text('libelle').notNull(),
    mesure: text('mesure', { enum: MESURES_INDICATEUR }).notNull(),
    unite: text('unite', { enum: UNITES_INDICATEUR }).notNull().default('nombre'),
    frequence: text('frequence', { enum: ['semaine', 'mois', 'trimestre'] })
      .notNull()
      .default('mois'),
    // Hausse souhaitée (rendez-vous, signatures) ou baisse souhaitée (retards, délais).
    sens: text('sens', { enum: SENS_INDICATEUR }).notNull().default('hausse'),
    cible: doublePrecision('cible'),
    valeurDepart: doublePrecision('valeur_depart'),
    // Premier jour suivi : les mesures de période se rattrapent depuis ce jour.
    debut: date('debut', { mode: 'string' }).notNull(),
  },
  (t) => [
    index('plan_indicateurs_instance_idx').on(t.instanceId),
    index('plan_indicateurs_plan_idx').on(t.planId, t.createdAt),
    instanceIsolation('plan_indicateurs'),
  ],
);

// Une valeur par indicateur et par période (identifiée par son premier jour). `origine` dit si la
// valeur vient du CRM ou d'une saisie ; une saisie n'est jamais écrasée par le relevé automatique.
export const planReleves = pgTable(
  'plan_releves',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ...metierColumns(),
    indicateurId: uuid('indicateur_id')
      .notNull()
      .references(() => planIndicateurs.id, { onDelete: 'cascade' }),
    periode: date('periode', { mode: 'string' }).notNull(),
    valeur: doublePrecision('valeur').notNull(),
    origine: text('origine', { enum: ['auto', 'manuel'] }).notNull(),
  },
  (t) => [
    index('plan_releves_instance_idx').on(t.instanceId),
    uniqueIndex('plan_releves_periode_idx').on(t.indicateurId, t.periode),
    instanceIsolation('plan_releves'),
  ],
);

export type PlanIndicateur = typeof planIndicateurs.$inferSelect;
export type PlanReleve = typeof planReleves.$inferSelect;
export type PlanAction = typeof plansAction.$inferSelect;
export type PlanRevue = typeof planRevues.$inferSelect;
export type PlanHistorique = typeof planHistorique.$inferSelect;
export type PlanVersion = typeof planVersions.$inferSelect;
export type PlanPhase = typeof planPhases.$inferSelect;
export type PlanActeur = typeof planActeurs.$inferSelect;
export type PlanChantier = typeof planChantiers.$inferSelect;
export type PlanActionLigne = typeof planActions.$inferSelect;
export type PlanResponsabilite = typeof planResponsabilites.$inferSelect;
export type PlanJalon = typeof planJalons.$inferSelect;

// Mode dégradé (lot 7) : le lien privé d'une personne du client vers la page du plan publiée par
// SIMATIS. Seule l'empreinte du jeton est gardée ; le jeton lui-même n'est montré qu'une fois.
export const ETATS_PUBLICATION = ['jamais', 'a_blanc', 'publie'] as const;
export const CANAUX_ACCES = ['site', 'relais'] as const;
export const planAccesExternes = pgTable(
  'plan_acces_externes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ...metierColumns(),
    planId: uuid('plan_id')
      .notNull()
      .references(() => plansAction.id, { onDelete: 'cascade' }),
    acteurId: uuid('acteur_id')
      .notNull()
      .references(() => planActeurs.id, { onDelete: 'cascade' }),
    jetonHash: text('jeton_hash').notNull(),
    expireLe: timestamp('expire_le', { withTimezone: true }).notNull(),
    revoqueLe: timestamp('revoque_le', { withTimezone: true }),
    // Dernière publication (réelle) et empreinte du contenu alors envoyé : inchangé = rien à renvoyer.
    publieLe: timestamp('publie_le', { withTimezone: true }),
    contenuHash: text('contenu_hash'),
    etat: text('etat', { enum: ETATS_PUBLICATION }).notNull().default('jamais'),
    erreur: text('erreur'),
    // « site » : page privée à lien. « relais » : copie dans le CRM du client, par la connexion client.
    canal: text('canal', { enum: CANAUX_ACCES }).notNull().default('site'),
    partenaireId: uuid('partenaire_id'),
    // Identifiant de la personne dans le CRM du client (canal « relais »).
    refClient: text('ref_client'),
  },
  (t) => [
    index('plan_acces_externes_instance_idx').on(t.instanceId),
    index('plan_acces_externes_plan_idx').on(t.planId),
    uniqueIndex('plan_acces_externes_jeton_idx').on(t.jetonHash),
    instanceIsolation('plan_acces_externes'),
  ],
);

// Une partie du plan que Marc ouvre à un membre du client, en plus de la sienne (lot 6). La cible est
// un chantier ou une action (cible_id) ; les indicateurs et l'avancement global s'ouvrent d'un bloc.
export const CIBLES_OUVERTURE = ['chantier', 'action', 'indicateurs', 'avancement'] as const;
export const NIVEAUX_OUVERTURE = ['apercu', 'detail'] as const;
export const planOuvertures = pgTable(
  'plan_ouvertures',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ...metierColumns(),
    planId: uuid('plan_id')
      .notNull()
      .references(() => plansAction.id, { onDelete: 'cascade' }),
    acteurId: uuid('acteur_id')
      .notNull()
      .references(() => planActeurs.id, { onDelete: 'cascade' }),
    cible: text('cible', { enum: CIBLES_OUVERTURE }).notNull(),
    // Sans clé étrangère : un chantier ou une action supprimé laisse une ouverture sans effet.
    cibleId: uuid('cible_id'),
    niveau: text('niveau', { enum: NIVEAUX_OUVERTURE }).notNull().default('detail'),
  },
  (t) => [
    index('plan_ouvertures_instance_idx').on(t.instanceId),
    index('plan_ouvertures_plan_idx').on(t.planId),
    instanceIsolation('plan_ouvertures'),
  ],
);

// Un retour reçu du site (avancement ou proposition), gardé pour ne jamais le traiter deux fois.
export const planRetoursExternes = pgTable(
  'plan_retours_externes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ...metierColumns(),
    accesId: uuid('acces_id')
      .notNull()
      .references(() => planAccesExternes.id, { onDelete: 'cascade' }),
    idSite: text('id_site').notNull(),
    type: text('type', { enum: ['avancement', 'proposition'] }).notNull(),
    contenu: jsonb('contenu').$type<Record<string, unknown>>().notNull(),
    resultat: text('resultat', { enum: ['applique', 'en_attente', 'refuse'] }).notNull(),
    detail: text('detail'),
    propositionId: uuid('proposition_id'),
    recuLe: timestamp('recu_le', { withTimezone: true }).notNull(),
  },
  (t) => [
    index('plan_retours_externes_instance_idx').on(t.instanceId),
    uniqueIndex('plan_retours_externes_site_idx').on(t.accesId, t.idSite),
    instanceIsolation('plan_retours_externes'),
  ],
);

export type PlanAccesExterne = typeof planAccesExternes.$inferSelect;
export type PlanOuverture = typeof planOuvertures.$inferSelect;
export type PlanRetourExterne = typeof planRetoursExternes.$inferSelect;
