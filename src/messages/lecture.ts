import {
  and,
  asc,
  desc,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  not,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import { contactEmails, entreprises } from '../crm/schema.js';
import type { Tx } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { claudeDe, type ClaudeVue } from './claude.js';
import { chercher, estVisible } from './copie.js';
import { contactDe, type ContactConversation } from './fiche.js';
import { lienGmail } from './gmail.js';
import { confirmees, confirmeesDe, vueConfirmee, type RdvConfirme } from './rdv-confirme.js';
import { compterRedactions, redactionsDe, type RedactionVue } from './redaction.js';
import {
  mailBoites,
  mailConversations,
  mailLibelles,
  mailMessageLibelles,
  mailMessages,
  mailPieces,
} from './schema.js';
import { listerSections, type Section } from './sections.js';
import { IMAGES_AFFICHABLES, type Adresse } from './types.js';

export type VueMails =
  | 'boite'
  | 'suivis'
  | 'attente'
  | 'envoyes'
  | 'brouillons'
  | 'tous'
  | 'spam'
  | 'corbeille'
  | `l:${string}`;
export type FiltreMails = 'tous' | 'nonlus' | 'pj';
export type LigneMail = {
  id: string;
  objet: string | null;
  extrait: string;
  interlocuteurs: Adresse[];
  dernierDeMoi: boolean;
  moi: boolean;
  dernierLe: string;
  nbMessages: number;
  nonLu: boolean;
  suivi: boolean;
  enBoite: boolean;
  spam: boolean;
  corbeille: boolean;
  // Date de retour d'une conversation mise en attente. Passée : elle est revenue.
  attente: string | null;
  // De quand date le brouillon qu'elle contient.
  brouillonLe: string | null;
  // L'heure qu'un client a confirmée, tant que le rendez-vous n'est pas dans l'agenda.
  aCreer: string | null;
  pieces: boolean;
  libelles: string[];
};
export type PageMails = {
  revenues: LigneMail[];
  aRepondre: LigneMail[];
  lignes: LigneMail[];
  suite: string | null;
};
export type DemandePage = {
  vue: VueMails;
  filtre: FiltreMails;
  q?: string | undefined;
  suite?: string | undefined;
};
export type Colonne = {
  nonLus: number;
  suivis: number;
  attente: number;
  // Ceux de la boîte et ceux de l'OS.
  brouillons: number;
  sections: Section[];
  libelles: {
    id: string;
    nom: string;
    fond: string | null;
    encre: string | null;
    entreprise: { id: string; nom: string } | null;
    sectionId: string | null;
    nonLus: number;
    conversations: number;
  }[];
};
export type MessageVue = {
  id: string;
  de: Adresse | null;
  a: Adresse[];
  cc: Adresse[];
  recuLe: string;
  deMoi: boolean;
  brouillon: boolean;
  extrait: string;
  texte: string | null;
  html: string | null;
  tronque: boolean;
  pieces: { id: string; nom: string; type: string; taille: number; integree: boolean }[];
};
export type ConversationVue = {
  ligne: LigneMail;
  messages: MessageVue[];
  attendReponse: boolean;
  confirme: RdvConfirme | null;
  // Vers Gmail, tant que la boîte y est.
  lien: string | null;
  contact: ContactConversation;
  // Ses derniers échanges, hors celui-ci.
  autres: LigneMail[];
  // Écrits dans l'OS : en cours, en train de partir, ou partis et pas encore dans la copie.
  redactions: RedactionVue[];
  // Le dernier échange avec Claude à son sujet.
  claude: ClaudeVue | null;
};

export const PAR_PAGE = 50;
const MAX_ATTENTE = 500;
const JOURS_A_REPONDRE = 30;
const JOUR = 86_400_000;

const deLInstance = eq(mailConversations.instanceId, currentInstance);
const visible = and(eq(mailConversations.spam, false), eq(mailConversations.corbeille, false))!;

const enAttente = (maintenant: Date): SQL =>
  sql`coalesce(${mailConversations.attenteJusqua} > ${maintenant.toISOString()}::timestamptz, false)`;
const revenue = (maintenant: Date): SQL =>
  sql`coalesce(${mailConversations.attenteJusqua} <= ${maintenant.toISOString()}::timestamptz, false)`;
// Une conversation revenue y est, même archivée ou seulement envoyée : c'est ce que le pilote a demandé.
const dansLaBoite = (maintenant: Date): SQL =>
  and(
    visible,
    not(enAttente(maintenant)),
    or(eq(mailConversations.enBoite, true), revenue(maintenant)),
  )!;

// Le dernier mot vient d'une personne qui s'adresse au pilote, il y a peu ou signalé par une routine,
// et le pilote n'a pas dit qu'il n'y avait rien à répondre depuis.
export const attend = (maintenant: Date): SQL =>
  and(
    dansLaBoite(maintenant),
    eq(mailConversations.attendReponse, true),
    or(
      gte(mailConversations.dernierAt, new Date(maintenant.getTime() - JOURS_A_REPONDRE * JOUR)),
      isNotNull(mailConversations.signaleeAt),
    ),
    or(
      isNull(mailConversations.sansReponseAt),
      lt(mailConversations.sansReponseAt, mailConversations.dernierAt),
    ),
  )!;

// Le pilote a dit, depuis le dernier mail, qu'il n'y répondrait pas, ou pas tout de suite.
export const decidee = (maintenant: Date): SQL =>
  or(gte(mailConversations.sansReponseAt, mailConversations.dernierAt), enAttente(maintenant))!;

function dansLaVue(vue: VueMails, maintenant: Date): SQL {
  switch (vue) {
    case 'boite':
      return dansLaBoite(maintenant);
    case 'attente':
      return and(visible, enAttente(maintenant))!;
    case 'suivis':
      return and(visible, eq(mailConversations.suivi, true))!;
    case 'envoyes':
      return and(visible, eq(mailConversations.envoye, true))!;
    case 'brouillons':
      return and(visible, eq(mailConversations.brouillon, true))!;
    case 'tous':
      return visible;
    case 'spam':
      return eq(mailConversations.spam, true);
    case 'corbeille':
      return eq(mailConversations.corbeille, true);
    default:
      return and(
        visible,
        sql`${mailConversations.id} in (
          select m.conversation_id from mail_message_libelles x
          join mail_messages m on m.id = x.message_id
          where x.libelle_id = ${vue.slice(2)}::uuid)`,
      )!;
  }
}

const colonnesLigne = {
  id: mailConversations.id,
  objet: mailConversations.objet,
  extrait: mailConversations.extrait,
  interlocuteurs: mailConversations.interlocuteurs,
  dernierDeMoi: mailConversations.dernierDeMoi,
  moi: mailConversations.moi,
  dernierAt: mailConversations.dernierAt,
  nbMessages: mailConversations.nbMessages,
  nonLus: mailConversations.nonLus,
  suivi: mailConversations.suivi,
  enBoite: mailConversations.enBoite,
  spam: mailConversations.spam,
  corbeille: mailConversations.corbeille,
  attente: mailConversations.attenteJusqua,
  pieces: mailConversations.pieces,
  // Noms écrits en clair : dans une requête à une table, drizzle retire celui de la table.
  brouillonAt: sql<string | Date | null>`case when ${mailConversations.brouillon} then (
    select max(m.recu_le) from mail_messages m
    where m.conversation_id = mail_conversations.id
      and 'brouillons' = any(m.emplacements) and not 'corbeille' = any(m.emplacements)) end`,
};

async function lireLignes(
  tx: Tx,
  condition: SQL,
  maintenant: Date,
  limite?: number,
  ordre: SQL = desc(mailConversations.dernierAt),
): Promise<LigneMail[]> {
  const requete = tx
    .select({ ...colonnesLigne, aRepondre: sql<boolean>`(${attend(maintenant)})` })
    .from(mailConversations)
    .where(and(deLInstance, condition))
    .orderBy(ordre, desc(mailConversations.id));
  const lignes = await (limite === undefined ? requete : requete.limit(limite));
  if (lignes.length === 0) return [];
  const portes = await tx
    .selectDistinct({
      conversationId: mailMessages.conversationId,
      libelleId: mailMessageLibelles.libelleId,
      nom: mailLibelles.nom,
    })
    .from(mailMessages)
    .innerJoin(mailMessageLibelles, eq(mailMessageLibelles.messageId, mailMessages.id))
    .innerJoin(mailLibelles, eq(mailLibelles.id, mailMessageLibelles.libelleId))
    .where(
      and(
        eq(mailMessages.instanceId, currentInstance),
        inArray(
          mailMessages.conversationId,
          lignes.map((l) => l.id),
        ),
      ),
    );
  portes.sort((a, b) => a.nom.localeCompare(b.nom, 'fr'));
  const confirmees = await confirmeesDe(
    tx,
    lignes.filter((l) => l.aRepondre).map((l) => l.id),
    maintenant,
  );
  const aCreer = (id: string) => {
    const c = confirmees.get(id);
    return c && !c.evenement ? c.debut.toISOString() : null;
  };
  return lignes.map(({ dernierAt, nonLus, attente, aRepondre, brouillonAt, ...l }) => ({
    ...l,
    brouillonLe: brouillonAt && new Date(brouillonAt).toISOString(),
    aCreer: aRepondre ? aCreer(l.id) : null,
    dernierLe: dernierAt.toISOString(),
    attente: attente?.toISOString() ?? null,
    nonLu: nonLus > 0,
    libelles: portes.filter((p) => p.conversationId === l.id).map((p) => p.libelleId),
  }));
}

// La page suivante part de la dernière ligne lue, pas d'un numéro : un mail qui arrive entre deux
// pages ne décale rien.
export const ecrireSuite = (l: LigneMail) =>
  Buffer.from(`${l.dernierLe}|${l.id}`).toString('base64url');
function lireSuite(suite: string | undefined): SQL | undefined {
  if (!suite) return undefined;
  const [date = '', id = ''] = Buffer.from(suite, 'base64url').toString().split('|');
  if (Number.isNaN(Date.parse(date)) || !/^[\da-f-]{36}$/.test(id)) return undefined;
  return sql`(${mailConversations.dernierAt}, ${mailConversations.id}) < (${date}::timestamptz, ${id}::uuid)`;
}

export async function pageMails(
  tx: Tx,
  o: DemandePage,
  maintenant = new Date(),
): Promise<PageMails> {
  const q = o.q?.trim();
  const deuxParties = o.vue === 'boite' && o.filtre === 'tous' && !q;
  const conditions: SQL[] = [];
  if (q) {
    const trouvees = await chercher(tx, q);
    if (trouvees.length === 0) return { revenues: [], aRepondre: [], lignes: [], suite: null };
    conditions.push(visible, inArray(mailConversations.id, trouvees));
  } else conditions.push(dansLaVue(o.vue, maintenant));
  if (o.filtre === 'nonlus') conditions.push(sql`${mailConversations.nonLus} > 0`);
  if (o.filtre === 'pj') conditions.push(eq(mailConversations.pieces, true));
  if (deuxParties) conditions.push(not(attend(maintenant)), not(revenue(maintenant)));
  const depuis = lireSuite(o.suite);
  if (depuis) conditions.push(depuis);

  // Les prochaines à revenir d'abord : elles sont peu nombreuses, sans page suivante.
  if (o.vue === 'attente' && !q)
    return {
      revenues: [],
      aRepondre: [],
      lignes: await lireLignes(
        tx,
        and(...conditions)!,
        maintenant,
        MAX_ATTENTE,
        asc(mailConversations.attenteJusqua),
      ),
      suite: null,
    };

  const lignes = await lireLignes(tx, and(...conditions)!, maintenant, PAR_PAGE + 1);
  const montrees = lignes.slice(0, PAR_PAGE);
  const devant = deuxParties && !depuis;
  return {
    revenues: devant
      ? await lireLignes(
          tx,
          and(visible, revenue(maintenant))!,
          maintenant,
          undefined,
          desc(mailConversations.attenteJusqua),
        )
      : [],
    aRepondre: devant
      ? await lireLignes(tx, and(attend(maintenant), not(revenue(maintenant)))!, maintenant)
      : [],
    lignes: montrees,
    suite: lignes.length > PAR_PAGE ? ecrireSuite(montrees.at(-1)!) : null,
  };
}

export async function colonne(tx: Tx, maintenant = new Date()): Promise<Colonne> {
  const [compte] = await tx
    .select({
      nonLus: sql<number>`count(*) filter (where ${dansLaBoite(maintenant)} and ${mailConversations.nonLus} > 0)::int`,
      attente: sql<number>`count(*) filter (where ${enAttente(maintenant)})::int`,
      suivis: sql<number>`count(*) filter (where ${mailConversations.suivi})::int`,
      brouillons: sql<number>`count(*) filter (where ${mailConversations.brouillon})::int`,
    })
    .from(mailConversations)
    .where(and(deLInstance, visible));
  const libelles = await tx
    .select({
      id: mailLibelles.id,
      nom: mailLibelles.nom,
      fond: mailLibelles.fond,
      encre: mailLibelles.encre,
      entrepriseId: entreprises.id,
      entreprise: entreprises.nom,
      sectionId: mailLibelles.sectionId,
    })
    .from(mailLibelles)
    .leftJoin(entreprises, eq(entreprises.id, mailLibelles.entrepriseId))
    .where(eq(mailLibelles.instanceId, currentInstance));
  const comptes = await tx
    .select({
      libelleId: mailMessageLibelles.libelleId,
      conversations: sql<number>`count(distinct ${mailConversations.id})::int`,
      nonLus: sql<number>`(count(distinct ${mailConversations.id}) filter (where ${mailConversations.nonLus} > 0))::int`,
    })
    .from(mailConversations)
    .innerJoin(mailMessages, eq(mailMessages.conversationId, mailConversations.id))
    .innerJoin(mailMessageLibelles, eq(mailMessageLibelles.messageId, mailMessages.id))
    .where(and(deLInstance, visible))
    .groupBy(mailMessageLibelles.libelleId);
  const parLibelle = new Map(comptes.map((l) => [l.libelleId, l]));
  const sections = await listerSections(tx);
  const autres = sections.find((s) => s.role === 'autres')?.id ?? null;
  return {
    nonLus: compte?.nonLus ?? 0,
    suivis: compte?.suivis ?? 0,
    attente: compte?.attente ?? 0,
    brouillons: (compte?.brouillons ?? 0) + (await compterRedactions(tx)),
    sections,
    libelles: libelles
      .map(({ entrepriseId, entreprise, sectionId, ...l }) => ({
        ...l,
        sectionId: sectionId ?? autres,
        entreprise: entrepriseId && entreprise ? { id: entrepriseId, nom: entreprise } : null,
        nonLus: parLibelle.get(l.id)?.nonLus ?? 0,
        conversations: parLibelle.get(l.id)?.conversations ?? 0,
      }))
      .sort((a, b) => a.nom.localeCompare(b.nom, 'fr')),
  };
}

export async function conversationDuFil(tx: Tx, cleFil: string): Promise<string | null> {
  const [c] = await tx
    .select({ id: mailConversations.id })
    .from(mailConversations)
    .where(
      and(eq(mailConversations.instanceId, currentInstance), eq(mailConversations.cleFil, cleFil)),
    );
  return c?.id ?? null;
}

export async function conversation(
  tx: Tx,
  id: string,
  maintenant = new Date(),
): Promise<ConversationVue | null> {
  const [ligne] = await lireLignes(tx, eq(mailConversations.id, id), maintenant);
  if (!ligne) return null;
  const [boite] = await tx
    .select({
      adresse: mailBoites.adresse,
      alias: mailBoites.alias,
      fournisseur: mailBoites.fournisseur,
      cleFil: mailConversations.cleFil,
      choisi: mailConversations.contactId,
      attendReponse: sql<boolean>`(${attend(maintenant)})`,
      sansReponseAt: mailConversations.sansReponseAt,
    })
    .from(mailConversations)
    .innerJoin(mailBoites, eq(mailBoites.id, mailConversations.boiteId))
    .where(and(deLInstance, eq(mailConversations.id, id)));
  if (!boite) return null;
  const tous = await tx
    .select({
      id: mailMessages.id,
      de: mailMessages.de,
      a: mailMessages.a,
      cc: mailMessages.cc,
      recuLe: mailMessages.recuLe,
      extrait: mailMessages.extrait,
      texte: mailMessages.texte,
      html: mailMessages.html,
      tronque: mailMessages.tronque,
      automatique: mailMessages.automatique,
      emplacements: mailMessages.emplacements,
    })
    .from(mailMessages)
    .where(and(eq(mailMessages.instanceId, currentInstance), eq(mailMessages.conversationId, id)))
    .orderBy(asc(mailMessages.recuLe), asc(mailMessages.createdAt));
  const visibles = tous.filter(estVisible);
  const messages = visibles.length > 0 ? visibles : tous;
  const pieces = await tx
    .select()
    .from(mailPieces)
    .where(
      and(
        eq(mailPieces.instanceId, currentInstance),
        inArray(
          mailPieces.messageId,
          messages.map((m) => m.id),
        ),
      ),
    )
    .orderBy(asc(mailPieces.nom));
  const miennes = new Set([boite.adresse, ...boite.alias].map((a) => a.toLowerCase()));
  const vus = messages.map((m) => ({
    ...m,
    deMoi:
      m.emplacements.includes('envoyes') ||
      m.emplacements.includes('brouillons') ||
      (m.de !== null && miennes.has(m.de.adresse)),
  }));
  const contact = await contactDe(tx, {
    choisi: boite.choisi,
    messages: vus,
    estMoi: (adresse) => miennes.has(adresse),
  });
  const redactions = await redactionsDe(tx, id);
  const ecrits = vus.filter((m) => !m.emplacements.includes('brouillons'));
  const confirmee = (await confirmees(tx, new Map([[id, ecrits]]), maintenant)).get(id);
  // Marc a répondu autre chose, ou dit qu'il n'y avait rien à répondre.
  const close =
    ecrits.at(-1)?.deMoi === true ||
    (boite.sansReponseAt !== null && boite.sansReponseAt >= new Date(ligne.dernierLe));
  const confirme = confirmee
    ? await vueConfirmee(tx, confirmee, {
        close,
        partis: [
          ...ecrits
            .filter((m) => m.deMoi && m.recuLe >= confirmee.message.recuLe)
            .map((m) => `${m.texte ?? ''} ${m.html ?? ''}`),
          ...redactions.filter((r) => r.etat === 'envoye').map((r) => r.corps),
        ],
        enRoute: redactions
          .filter((r) => r.etat === 'a_envoyer' || r.etat === 'envoi')
          .map((r) => r.corps),
      })
    : null;
  return {
    ligne,
    messages: vus.map((m) => ({
      id: m.id,
      de: m.de,
      a: m.a,
      cc: m.cc,
      recuLe: m.recuLe.toISOString(),
      deMoi: m.deMoi,
      brouillon: m.emplacements.includes('brouillons'),
      extrait: m.extrait,
      texte: m.texte,
      html: m.html,
      tronque: m.tronque,
      pieces: pieces
        .filter((p) => p.messageId === m.id)
        .map((p) => ({
          id: p.id,
          nom: p.nom,
          type: p.type,
          taille: p.taille,
          integree: p.cid !== null,
        })),
    })),
    attendReponse: boite.attendReponse,
    confirme,
    lien: boite.fournisseur === 'gmail' ? lienGmail(boite.adresse, boite.cleFil) : null,
    contact,
    autres: contact.etat === 'connu' ? await autresMails(tx, id, contact.id, maintenant) : [],
    redactions,
    claude: await claudeDe(tx, id),
  };
}

const AUTRES_MAILS = 3;

// La recherche trouve vite les mails qui citent ses adresses ; on ne garde que ceux qu'il a écrits
// ou reçus. Une conversation reliée à la main suit ce choix, quelles que soient ses adresses.
async function autresMails(
  tx: Tx,
  id: string,
  contactId: string,
  maintenant: Date,
): Promise<LigneMail[]> {
  const adresses = await tx
    .select({ email: contactEmails.email })
    .from(contactEmails)
    .where(
      and(eq(contactEmails.instanceId, currentInstance), eq(contactEmails.contactId, contactId)),
    );
  const siens = [];
  for (const { email } of adresses) {
    const citent = await chercher(tx, email);
    if (citent.length === 0) continue;
    const personne = JSON.stringify([{ adresse: email }]);
    siens.push(
      and(
        isNull(mailConversations.contactId),
        inArray(mailConversations.id, citent),
        sql`exists (
          select 1 from mail_messages m
          where m.conversation_id = ${mailConversations.id}
            and (m.de->>'adresse' = ${email} or m.a @> ${personne}::jsonb))`,
      ),
    );
  }
  return lireLignes(
    tx,
    and(
      visible,
      not(eq(mailConversations.id, id)),
      or(eq(mailConversations.contactId, contactId), ...siens),
    )!,
    maintenant,
    AUTRES_MAILS,
  );
}

// « Pas de réponse à faire », jusqu'au dernier mail que le pilote a vu : celui qui arrive pendant
// qu'il décide remet la conversation devant. `null` annule. Rien ne change dans la boîte mail.
export async function sansReponse(tx: Tx, id: string, vuJusqua: Date | null): Promise<boolean> {
  const faites = await tx
    .update(mailConversations)
    .set({ sansReponseAt: vuJusqua })
    .where(and(deLInstance, eq(mailConversations.id, id)))
    .returning({ id: mailConversations.id });
  return faites.length > 0;
}

export type PieceADonner = { cleMessage: string; cle: string; nom: string; seulIci: boolean };

export async function pieceADonner(tx: Tx, id: string): Promise<PieceADonner | null> {
  const [p] = await tx
    .select({
      cleMessage: mailMessages.cle,
      cle: mailPieces.cle,
      nom: mailPieces.nom,
      seulIci: mailMessages.seulIci,
    })
    .from(mailPieces)
    .innerJoin(mailMessages, eq(mailMessages.id, mailPieces.messageId))
    .where(and(eq(mailPieces.instanceId, currentInstance), eq(mailPieces.id, id)));
  return p ?? null;
}

const MAX_IMAGES = 5_000_000;

export async function imagesIntegrees(
  tx: Tx,
  messageId: string,
): Promise<{ cleMessage: string; images: { cle: string; cid: string; type: string }[] } | null> {
  const [message] = await tx
    .select({ cle: mailMessages.cle })
    .from(mailMessages)
    .where(and(eq(mailMessages.instanceId, currentInstance), eq(mailMessages.id, messageId)));
  if (!message) return null;
  const pieces = await tx
    .select({
      cle: mailPieces.cle,
      cid: mailPieces.cid,
      type: mailPieces.type,
      taille: mailPieces.taille,
    })
    .from(mailPieces)
    .where(and(eq(mailPieces.instanceId, currentInstance), eq(mailPieces.messageId, messageId)))
    .orderBy(asc(mailPieces.cle));
  let total = 0;
  return {
    cleMessage: message.cle,
    images: pieces.flatMap(({ cle, cid, type, taille }) => {
      if (cid === null || !IMAGES_AFFICHABLES.includes(type) || total + taille > MAX_IMAGES)
        return [];
      total += taille;
      return [{ cle, cid, type }];
    }),
  };
}

const NOMS_MAX = 3;

// Pour le Cockpit : combien de conversations attendent une réponse, et de qui, la plus récente
// d'abord.
export async function mailsARepondre(
  tx: Tx,
  maintenant: Date,
): Promise<{ n: number; noms: string[] }> {
  const lignes = await tx
    .select({ interlocuteurs: mailConversations.interlocuteurs })
    .from(mailConversations)
    .where(and(deLInstance, attend(maintenant)))
    .orderBy(desc(mailConversations.dernierAt), desc(mailConversations.id));
  const noms = lignes.flatMap(({ interlocuteurs: [premier] }) =>
    premier ? [premier.nom || premier.adresse] : [],
  );
  return { n: lignes.length, noms: [...new Set(noms)].slice(0, NOMS_MAX) };
}
