import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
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
import { contacts, entreprises } from '../crm/schema.js';
import { instanceIsolation, metierColumns } from '../db/columns.js';
import { sujets } from '../inbox/schema.js';
import { prospectionSignatures } from '../prospection/schema.js';
import type { Adresse, Emplacement, UsageDossier } from './types.js';

const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => 'bytea' });
const tsvector = customType<{ data: string }>({ dataType: () => 'tsvector' });
const date = (nom: string) => timestamp(nom, { withTimezone: true });

// Copie en lecture seule d'une boîte mail. Tout l'écran Mails lit ces tables, jamais le fournisseur.
// `gardes` : absents chez Infomaniak, gardés dans l'OS. `ranges` : à remettre là-bas comme ici.
export type BilanBascule = { retrouves: number; gardes: number; ranges: number; le: string };

export const mailBoites = pgTable(
  'mail_boites',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ...metierColumns(),
    adresse: text('adresse').notNull(),
    alias: text('alias').array().notNull().default([]),
    fournisseur: text('fournisseur', { enum: ['gmail', 'infomaniak'] })
      .notNull()
      .default('gmail'),
    // Nombre de mails annoncé par le fournisseur, pour montrer l'avancement.
    total: integer('total').notNull().default(0),
    // Jusqu'où les changements ont été suivis, et où en est la première copie.
    repere: text('repere'),
    curseur: text('curseur'),
    aLire: text('a_lire').array().notNull().default([]),
    // Messages impossibles à lire ou à ranger, réessayés de temps en temps.
    misDeCote: text('mis_de_cote').array().notNull().default([]),
    reessayerAt: date('reessayer_at'),
    // Ce qui a été lu dans la minute en cours, pour tenir la limite de Google.
    lotAt: date('lot_at'),
    lotTaille: integer('lot_taille').notNull().default(0),
    copieDebutAt: date('copie_debut_at'),
    copieFinieAt: date('copie_finie_at'),
    libellesAt: date('libelles_at'),
    releveAt: date('releve_at'),
    echecs: integer('echecs').notNull().default(0),
    prochainEssaiAt: date('prochain_essai_at'),
    erreur: text('erreur'),
    aReconnecter: boolean('a_reconnecter').notNull().default(false),
    // Passée chez Infomaniak, et ses mails pas encore tous retrouvés là-bas.
    basculeAt: date('bascule_at'),
    basculeBilan: jsonb('bascule_bilan').$type<BilanBascule>(),
  },
  (t) => [
    // Une seule boîte par espace tant que la copie ne lit que celle de Google.
    uniqueIndex('mail_boites_instance_idx').on(t.instanceId),
    instanceIsolation('mail_boites'),
  ],
);
export type Boite = typeof mailBoites.$inferSelect;

const boiteId = () =>
  uuid('boite_id')
    .notNull()
    .references(() => mailBoites.id, { onDelete: 'cascade' });

export const mailConversations = pgTable(
  'mail_conversations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ...metierColumns(),
    boiteId: boiteId(),
    cleFil: text('cle_fil').notNull(),
    // Résumé recalculé à chaque changement d'un message.
    objet: text('objet'),
    extrait: text('extrait').notNull().default(''),
    interlocuteurs: jsonb('interlocuteurs').$type<Adresse[]>().notNull().default([]),
    dernierAt: date('dernier_at').notNull(),
    nbMessages: integer('nb_messages').notNull().default(0),
    nonLus: integer('non_lus').notNull().default(0),
    enBoite: boolean('en_boite').notNull().default(false),
    suivi: boolean('suivi').notNull().default(false),
    envoye: boolean('envoye').notNull().default(false),
    brouillon: boolean('brouillon').notNull().default(false),
    spam: boolean('spam').notNull().default(false),
    corbeille: boolean('corbeille').notNull().default(false),
    pieces: boolean('pieces').notNull().default(false),
    moi: boolean('moi').notNull().default(false),
    dernierDeMoi: boolean('dernier_de_moi').notNull().default(false),
    attendReponse: boolean('attend_reponse').notNull().default(false),
    // Choix du pilote, que la copie ne touche jamais.
    sansReponseAt: date('sans_reponse_at'),
    // Mise en attente jusqu'à cette date, au vu du dernier mail connu alors : un plus récent la ramène.
    attenteAt: date('attente_at'),
    attenteJusqua: date('attente_jusqua'),
    // La routine a préparé une réponse à cette date : jetée, elle ne revient pas avant un nouveau mail.
    reponsePrepareeAt: date('reponse_preparee_at'),
    // Une routine l'a signalée au pilote : elle reste à répondre, même après trente jours.
    signaleeAt: date('signalee_at'),
    contactId: uuid('contact_id').references(() => contacts.id),
  },
  (t) => [
    uniqueIndex('mail_conversations_fil_idx').on(t.boiteId, t.cleFil),
    index('mail_conversations_boite_idx').on(t.instanceId, t.enBoite, t.dernierAt),
    index('mail_conversations_date_idx').on(t.instanceId, t.dernierAt),
    index('mail_conversations_contact_idx').on(t.contactId),
    index('mail_conversations_attente_idx').on(t.instanceId, t.attenteJusqua),
    instanceIsolation('mail_conversations'),
  ],
);

export const mailMessages = pgTable(
  'mail_messages',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ...metierColumns(),
    boiteId: boiteId(),
    conversationId: uuid('conversation_id')
      .notNull()
      .references(() => mailConversations.id, { onDelete: 'cascade' }),
    cle: text('cle').notNull(),
    messageId: text('message_id'),
    enReponseA: text('en_reponse_a'),
    references: text('refs').array().notNull().default([]),
    // Premier mail cité : retrouve la conversation quand le fournisseur n'en a pas.
    racine: text('racine'),
    de: jsonb('de').$type<Adresse>(),
    a: jsonb('a').$type<Adresse[]>().notNull().default([]),
    cc: jsonb('cc').$type<Adresse[]>().notNull().default([]),
    // Adresse où l'expéditeur demande qu'on lui réponde, si ce n'est pas la sienne.
    repondreA: jsonb('repondre_a').$type<Adresse[]>().notNull().default([]),
    objet: text('objet'),
    recuLe: date('recu_le').notNull(),
    extrait: text('extrait').notNull().default(''),
    texte: text('texte'),
    html: text('html'),
    tronque: boolean('tronque').notNull().default(false),
    automatique: boolean('automatique').notNull().default(false),
    lu: boolean('lu').notNull().default(true),
    suivi: boolean('suivi').notNull().default(false),
    emplacements: text('emplacements').array().$type<Emplacement[]>().notNull().default([]),
    // Dernière lecture chez le fournisseur : repère les messages qui n'y sont plus.
    vuAt: date('vu_at').notNull(),
    // Classé dans l'OS et pas encore chez le fournisseur : tant qu'elle est posée, l'OS a raison.
    aPousserAt: date('a_pousser_at'),
    // Le geste a changé sa place ou ses libellés. Sinon le téléphone a raison sur l'endroit où il est.
    aDeplacer: boolean('a_deplacer').notNull().default(false),
    // Le fournisseur ne l'a pas : copié du précédent, il n'existe plus qu'ici et ne se retire jamais.
    seulIci: boolean('seul_ici').notNull().default(false),
    // Le mail entier est gardé sur le serveur de l'OS.
    originalAt: date('original_at'),
    recherche: text('recherche').notNull().default(''),
    indexRecherche: tsvector('index_recherche').generatedAlwaysAs(
      sql`to_tsvector('simple', recherche)`,
    ),
  },
  (t) => [
    uniqueIndex('mail_messages_cle_idx').on(t.boiteId, t.cle),
    index('mail_messages_conversation_idx').on(t.conversationId, t.recuLe),
    index('mail_messages_message_id_idx').on(t.messageId),
    index('mail_messages_racine_idx').on(t.racine),
    index('mail_messages_en_reponse_idx').on(t.enReponseA),
    index('mail_messages_a_pousser_idx').on(t.boiteId, t.aPousserAt),
    index('mail_messages_recherche_idx').using('gin', t.indexRecherche),
    instanceIsolation('mail_messages'),
  ],
);

const messageId = () =>
  uuid('message_id')
    .notNull()
    .references(() => mailMessages.id, { onDelete: 'cascade' });

export const mailPieces = pgTable(
  'mail_pieces',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ...metierColumns(),
    messageId: messageId(),
    cle: text('cle').notNull(),
    nom: text('nom').notNull(),
    type: text('type').notNull(),
    taille: integer('taille').notNull().default(0),
    cid: text('cid'),
  },
  (t) => [index('mail_pieces_message_idx').on(t.messageId), instanceIsolation('mail_pieces')],
);

// Les groupes de la colonne, propres à l'OS : le fournisseur n'en sait rien. `role` : ce que l'OS y
// range de lui-même. « autres » recueille ce qui n'est nulle part, et ne se supprime pas.
export const mailSections = pgTable(
  'mail_sections',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ...metierColumns(),
    boiteId: boiteId(),
    nom: text('nom').notNull(),
    ordre: integer('ordre').notNull(),
    pliee: boolean('pliee').notNull().default(false),
    role: text('role', { enum: ['clients', 'autres', 'archives'] }),
  },
  (t) => [
    uniqueIndex('mail_sections_role_idx').on(t.boiteId, t.role),
    instanceIsolation('mail_sections'),
  ],
);

export const mailLibelles = pgTable(
  'mail_libelles',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ...metierColumns(),
    boiteId: boiteId(),
    cle: text('cle').notNull(),
    nom: text('nom').notNull(),
    fond: text('fond'),
    encre: text('encre'),
    entrepriseId: uuid('entreprise_id').references(() => entreprises.id),
    sectionId: uuid('section_id').references(() => mailSections.id, { onDelete: 'set null' }),
    // Renommé dans l'OS, et pas encore son dossier chez le fournisseur.
    aPousserAt: date('a_pousser_at'),
  },
  (t) => [
    uniqueIndex('mail_libelles_cle_idx').on(t.boiteId, t.cle),
    instanceIsolation('mail_libelles'),
  ],
);

export const mailMessageLibelles = pgTable(
  'mail_message_libelles',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ...metierColumns(),
    messageId: messageId(),
    libelleId: uuid('libelle_id')
      .notNull()
      .references(() => mailLibelles.id, { onDelete: 'cascade' }),
  },
  (t) => [
    uniqueIndex('mail_message_libelles_paire_idx').on(t.messageId, t.libelleId),
    index('mail_message_libelles_libelle_idx').on(t.libelleId),
    instanceIsolation('mail_message_libelles'),
  ],
);

// Ce qui classe un mail à son arrivée. Au moins un critère et une action.
export const mailFiltres = pgTable(
  'mail_filtres',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ...metierColumns(),
    boiteId: boiteId(),
    // Une adresse, ou toute une société : « @acme.example ».
    de: text('de'),
    objet: text('objet'),
    libelleId: uuid('libelle_id').references(() => mailLibelles.id, { onDelete: 'cascade' }),
    horsBoite: boolean('hors_boite').notNull().default(false),
  },
  (t) => [
    index('mail_filtres_libelle_idx').on(t.libelleId),
    check('mail_filtres_critere', sql`${t.de} is not null or ${t.objet} is not null`),
    check('mail_filtres_action', sql`${t.libelleId} is not null or ${t.horsBoite}`),
    instanceIsolation('mail_filtres'),
  ],
);

// Une boîte IMAP n'a ni libellés ni conversations, seulement des dossiers. Ce que l'OS sait de chacun.
export const mailDossiers = pgTable(
  'mail_dossiers',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ...metierColumns(),
    boiteId: boiteId(),
    chemin: text('chemin').notNull(),
    nom: text('nom').notNull(),
    usage: text('usage').$type<UsageDossier>().notNull(),
    // État annoncé au dernier relevé mené à son terme : pareil, le dossier n'a pas bougé.
    etat: text('etat'),
    // Les numéros de ses mails ne valent que pour elle.
    uidValidite: text('uid_validite'),
    releveAt: date('releve_at'),
    // Son libellé a été supprimé dans l'OS. Le dossier, lui, reste : il contient encore des mails.
    oublie: boolean('oublie').notNull().default(false),
    // Supprimé ou renommé chez le fournisseur. La ligne reste : un dossier peut reprendre ce nom.
    disparu: boolean('disparu').notNull().default(false),
  },
  (t) => [
    uniqueIndex('mail_dossiers_chemin_idx').on(t.boiteId, t.chemin),
    instanceIsolation('mail_dossiers'),
  ],
);
export type Dossier = typeof mailDossiers.$inferSelect;

// Un mail dans un dossier. Le même peut être dans plusieurs.
export const mailExemplaires = pgTable(
  'mail_exemplaires',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ...metierColumns(),
    boiteId: boiteId(),
    dossierId: uuid('dossier_id')
      .notNull()
      .references(() => mailDossiers.id, { onDelete: 'cascade' }),
    // null : le serveur a renuméroté le dossier, ce mail y est à retrouver.
    uid: integer('uid'),
    cle: text('cle').notNull(),
    // Ce qui le fait reconnaître d'un fournisseur à l'autre.
    messageId: text('message_id'),
    ecritLe: date('ecrit_le'),
    lu: boolean('lu').notNull(),
    suivi: boolean('suivi').notNull(),
    recuLe: date('recu_le').notNull(),
    // Numéro du relevé qui l'a vu changer en dernier.
    version: integer('version').notNull(),
    // Sorti du dossier. La ligne reste le temps que la copie en tienne compte.
    disparu: boolean('disparu').notNull().default(false),
  },
  (t) => [
    uniqueIndex('mail_exemplaires_uid_idx').on(t.dossierId, t.uid),
    index('mail_exemplaires_cle_idx').on(t.boiteId, t.cle),
    index('mail_exemplaires_version_idx').on(t.boiteId, t.version),
    instanceIsolation('mail_exemplaires'),
  ],
);

export const MODES = ['nouveau', 'repondre', 'tous', 'transferer'] as const;
export const ETATS_REDACTION = [
  'brouillon',
  'a_envoyer',
  'envoi',
  'envoye',
  'echec',
  // Coupé pendant l'envoi : parti ou non, seul un regard dans la boîte le dira.
  'a_verifier',
] as const;

// Un mail écrit dans l'OS, du brouillon au départ. Il ne quitte l'OS que par `tournerEnvois`.
export const mailRedactions = pgTable(
  'mail_redactions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ...metierColumns(),
    boiteId: boiteId(),
    mode: text('mode', { enum: MODES }).notNull(),
    conversationId: uuid('conversation_id').references(() => mailConversations.id, {
      onDelete: 'set null',
    }),
    messageSourceId: uuid('message_source_id').references(() => mailMessages.id, {
      onDelete: 'set null',
    }),
    enReponseA: text('en_reponse_a'),
    references: text('refs').array().notNull().default([]),
    a: jsonb('a').$type<Adresse[]>().notNull().default([]),
    cc: jsonb('cc').$type<Adresse[]>().notNull().default([]),
    cci: jsonb('cci').$type<Adresse[]>().notNull().default([]),
    objet: text('objet').notNull().default(''),
    corps: text('corps').notNull().default(''),
    citation: text('citation').notNull().default(''),
    signatureId: uuid('signature_id').references(() => prospectionSignatures.id, {
      onDelete: 'set null',
    }),
    etat: text('etat', { enum: ETATS_REDACTION }).notNull().default('brouillon'),
    envoyerAt: date('envoyer_at'),
    // Choisi au premier envoi et gardé ensuite : il fait reconnaître un mail parti deux fois.
    messageId: text('message_id'),
    tentatives: integer('tentatives').notNull().default(0),
    erreur: text('erreur'),
    cleEnvoyee: text('cle_envoyee'),
    envoyeAt: date('envoye_at'),
    // Le dernier à avoir écrit : un autre écran, resté sur l'ancienne version, ne l'écrase pas.
    ecran: text('ecran'),
    // Texte écrit par Claude, que le pilote n'a pas encore retouché.
    claudeAt: date('claude_at'),
    // L'entrée de l'Inbox dont la réponse préparée a été posée ici.
    sujetId: uuid('sujet_id').references(() => sujets.id, { onDelete: 'set null' }),
  },
  (t) => [
    index('mail_redactions_etat_idx').on(t.instanceId, t.etat, t.envoyerAt),
    index('mail_redactions_conversation_idx').on(t.conversationId),
    instanceIsolation('mail_redactions'),
  ],
);
export type Redaction = typeof mailRedactions.$inferSelect;

export const mailRedactionPieces = pgTable(
  'mail_redaction_pieces',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ...metierColumns(),
    redactionId: uuid('redaction_id')
      .notNull()
      .references(() => mailRedactions.id, { onDelete: 'cascade' }),
    nom: text('nom').notNull(),
    type: text('type').notNull(),
    taille: integer('taille').notNull(),
    // Une pièce ajoutée par le pilote, ou celle d'un mail transféré, relue au moment de l'envoi. Ses
    // clés sont celles du fournisseur : la copie recrée ses propres lignes à chaque relecture.
    contenu: bytea('contenu'),
    cleMessage: text('cle_message'),
    clePiece: text('cle_piece'),
  },
  (t) => [
    index('mail_redaction_pieces_redaction_idx').on(t.redactionId),
    instanceIsolation('mail_redaction_pieces'),
  ],
);

// Ce que le pilote demande à Claude sur une conversation, et ce qu'il en a dit : le dernier échange
// seulement. Le texte rédigé, lui, est un brouillon comme un autre.
export const mailDemandes = pgTable(
  'mail_demandes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ...metierColumns(),
    conversationId: uuid('conversation_id')
      .notNull()
      .references(() => mailConversations.id, { onDelete: 'cascade' }),
    consigne: text('consigne').notNull(),
    demandeAt: date('demande_at').notNull(),
    // La réponse commencée que Claude doit réécrire, et sa version au moment de la demande.
    redactionId: uuid('redaction_id').references(() => mailRedactions.id, { onDelete: 'set null' }),
    versionAt: date('version_at'),
    reponduAt: date('repondu_at'),
    mot: text('mot'),
    erreur: text('erreur'),
    // Le texte remplacé, pour y revenir.
    avant: text('avant'),
  },
  (t) => [
    uniqueIndex('mail_demandes_conversation_idx').on(t.conversationId),
    index('mail_demandes_attente_idx').on(t.instanceId, t.reponduAt),
    instanceIsolation('mail_demandes'),
  ],
);
