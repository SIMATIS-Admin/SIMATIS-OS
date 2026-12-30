import { and, asc, eq, inArray, isNotNull, isNull, ne, sql } from 'drizzle-orm';
import type { Tx } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { sujets } from '../inbox/schema.js';
import { clos } from '../inbox/service.js';
import type { Instance } from '../instances/schema.js';
import { logEvent } from '../journal/service.js';
import { echapper } from './citation.js';
import { texteDuMail } from './composer.js';
import { contactDe } from './fiche.js';
import { boiteDe } from './passage.js';
import { creerRedaction, enReponse } from './redaction.js';
import {
  mailConversations,
  mailDemandes,
  mailMessages,
  mailRedactions,
  type Redaction,
} from './schema.js';

// Ce que Claude écrit dans les mails. Toujours un brouillon : le pilote le relit et l'envoie.

// Passé ce délai, l'exécuteur du poste est tenu pour arrêté.
export const DELAI_CLAUDE = 15 * 60_000;
// Le lendemain, ce que Claude disait d'une conversation ne vaut plus.
const DUREE_ECHANGE = 24 * 3_600_000;
const SANS_REPONSE = 'Claude n’a pas répondu en 15 minutes. Vérifiez que votre Mac est allumé.';
const TEXTE_CHANGE =
  'Votre texte a changé pendant que Claude écrivait : il n’y a pas touché. Redemandez-lui si besoin.';
// Ce que Claude relit : les derniers mails, en entier ou presque.
const MAILS_LUS = 8;
const MAIL_MAX = 8000;
const BROUILLON_MAX = 20_000;

const enHtml = (texte: string) =>
  texte
    .replace(/\r\n?/g, '\n')
    .trim()
    .split(/\n{2,}/)
    .map((p) => `<p>${echapper(p).replace(/\n/g, '<br>')}</p>`)
    .join('');

const deLInstance = eq(mailRedactions.instanceId, currentInstance);
const intacte = and(
  deLInstance,
  isNotNull(mailRedactions.claudeAt),
  inArray(mailRedactions.etat, ['brouillon', 'echec']),
)!;

// Le mail auquel répondre : le dernier de la conversation, brouillons à part.
async function dernierMail(tx: Tx, conversationId: string): Promise<string | null> {
  const [m] = await tx
    .select({ id: mailMessages.id })
    .from(mailMessages)
    .where(
      and(
        eq(mailMessages.instanceId, currentInstance),
        eq(mailMessages.conversationId, conversationId),
        sql`not (${mailMessages.emplacements} && array['brouillons', 'corbeille', 'spam'])`,
      ),
    )
    .orderBy(sql`${mailMessages.recuLe} desc, ${mailMessages.createdAt} desc`)
    .limit(1);
  return m?.id ?? null;
}

async function ecrire(
  tx: Tx,
  id: string,
  corps: string,
  valeurs: Partial<typeof mailRedactions.$inferInsert> = {},
): Promise<void> {
  await tx
    .update(mailRedactions)
    .set({
      corps,
      claudeAt: new Date(),
      erreur: null,
      etat: 'brouillon',
      ecran: null,
      // Deux versions n'ont jamais la même date.
      updatedAt: sql`greatest(now(), ${mailRedactions.updatedAt} + interval '1 millisecond')`,
      ...valeurs,
    })
    .where(and(deLInstance, eq(mailRedactions.id, id)));
}

/* ---------- Réponses préparées par les routines ---------- */

// Les réponses que les routines rattachent à une entrée de l'Inbox attendent dans leur conversation.
// Rejouable : ce que le pilote a écrit ou jeté n'est jamais repris, et ce qui ne sert plus s'efface.
export async function poserReponses(tx: Tx): Promise<number> {
  await tx.delete(mailRedactions).where(
    and(
      intacte,
      sql`(exists (
          select 1 from ${mailMessages} m
          where m.conversation_id = ${mailRedactions.conversationId}
            and m.emplacements @> array['envoyes'] and m.recu_le > ${mailRedactions.claudeAt})
        or exists (
          select 1 from ${sujets} s
          where s.id = ${mailRedactions.sujetId} and s.statut <> 'a_traiter'))`,
    ),
  );
  const { rows } = await tx.execute<{
    sujet: string;
    conversation: string;
    texte: string;
    le: string;
  }>(sql`
    select s.id as sujet, c.id as conversation, s.reponse_preparee->>'prepareeLe' as le,
      coalesce(nullif(btrim(s.brouillon), ''), s.reponse_preparee->>'texte') as texte
    from ${sujets} s
    join ${mailConversations} c on c.instance_id = s.instance_id
      and c.cle_fil = substr(s.source_id, 7)
    where s.instance_id = ${currentInstance} and s.statut = 'a_traiter'
      and s.type = 'mail_a_repondre' and s.origine = 'messagerie' and s.source_id like 'gmail:%'
      and jsonb_typeof(s.reponse_preparee) = 'object' and not c.spam and not c.corbeille
      and not exists (
        select 1 from ${mailMessages} m
        where m.conversation_id = c.id and m.emplacements @> array['envoyes']
          and m.recu_le > (s.reponse_preparee->>'prepareeLe')::timestamptz)
    order by s.created_at`);
  let posees = 0;
  for (const r of rows) {
    const claudeAt = new Date(r.le);
    const corps = enHtml(r.texte);
    const [deja] = await tx
      .select()
      .from(mailRedactions)
      .where(
        and(
          deLInstance,
          eq(mailRedactions.conversationId, r.conversation),
          enReponse,
          ne(mailRedactions.etat, 'envoye'),
        ),
      )
      .limit(1)
      .for('update');
    if (deja) {
      // Une réponse demandée à Claude depuis, ou reprise par le pilote, l'emporte.
      const depassee =
        deja.sujetId === r.sujet && deja.claudeAt !== null && deja.claudeAt <= claudeAt;
      if (!depassee || deja.corps === corps) continue;
      await ecrire(tx, deja.id, corps, { claudeAt });
    } else {
      const messageId = await dernierMail(tx, r.conversation);
      const posee = messageId && (await creerRedaction(tx, { mode: 'repondre', messageId }));
      if (!posee) continue;
      await ecrire(tx, posee.id, corps, { claudeAt, sujetId: r.sujet });
    }
    posees += 1;
  }
  return posees;
}

// La réponse d'une routine à un mail sans entrée d'Inbox. Faux : le pilote a commencé la sienne ou en
// demande une à Claude, une autre répond déjà au dernier mail reçu, ou il l'a jetée depuis.
export async function preparerDansMails(
  tx: Tx,
  c: Pick<typeof mailConversations.$inferSelect, 'id' | 'dernierAt' | 'reponsePrepareeAt'>,
  texte: string,
): Promise<boolean> {
  const [commencee] = await tx
    .select()
    .from(mailRedactions)
    .where(
      and(
        deLInstance,
        eq(mailRedactions.conversationId, c.id),
        enReponse,
        ne(mailRedactions.etat, 'envoye'),
      ),
    )
    .limit(1)
    .for('update');
  const jetee = !commencee && c.reponsePrepareeAt !== null && c.reponsePrepareeAt >= c.dernierAt;
  const garde =
    commencee &&
    (!commencee.claudeAt ||
      commencee.claudeAt >= c.dernierAt ||
      !['brouillon', 'echec'].includes(commencee.etat));
  const [demande] = await tx.select().from(mailDemandes).where(celleDe(c.id));
  if (jetee || garde || (demande && attendue(demande))) return false;
  const messageId = await dernierMail(tx, c.id);
  const posee = messageId && (await creerRedaction(tx, { mode: 'repondre', messageId }));
  if (!posee) return false;
  await ecrire(tx, posee.id, enHtml(texte));
  await tx
    .update(mailConversations)
    .set({ reponsePrepareeAt: new Date() })
    .where(and(eq(mailConversations.instanceId, currentInstance), eq(mailConversations.id, c.id)));
  return true;
}

// La réponse est chez son destinataire : l'entrée de l'Inbox est réglée, et garde ce qui est parti.
export async function classerSujets(tx: Tx, conversationId: string, corps: string): Promise<void> {
  const classes = await tx
    .update(sujets)
    .set({
      statut: 'traite',
      issue: 'reponse',
      brouillon: texteDuMail(corps).slice(0, BROUILLON_MAX) || null,
      ...clos(),
    })
    .where(
      and(
        eq(sujets.instanceId, currentInstance),
        eq(sujets.statut, 'a_traiter'),
        eq(sujets.type, 'mail_a_repondre'),
        eq(sujets.origine, 'messagerie'),
        sql`${sujets.sourceId} = (select 'gmail:' || ${mailConversations.cleFil}
          from ${mailConversations} where ${mailConversations.id} = ${conversationId}::uuid)`,
      ),
    )
    .returning({ id: sujets.id, titre: sujets.titre });
  for (const s of classes)
    await logEvent(tx, {
      acteur: 'pilote',
      action: `Sujet traité : ${s.titre}`,
      details: { sujet: s.id },
    });
}

/* ---------- Demandes du pilote ---------- */

export type ClaudeVue = {
  enCours: boolean;
  consigne: string;
  // Ce que Claude dit au pilote.
  mot: string | null;
  erreur: string | null;
  // Le texte que le sien a remplacé.
  avant: string | null;
};
export type DemandeMail = {
  instance: string;
  conversation: string;
  demandeLe: string;
  consigne: string;
  objet: string;
  personne: string | null;
  // La réponse déjà commencée, à réécrire.
  texte: string | null;
  messages: { de: string; deMoi: boolean; le: string; texte: string }[];
};
export type RenduClaude = { mot: string | null; reponse: string | null } | { erreur: string };

const celleDe = (conversationId: string) =>
  and(
    eq(mailDemandes.instanceId, currentInstance),
    eq(mailDemandes.conversationId, conversationId),
  );
const attendue = (d: { reponduAt: Date | null; demandeAt: Date }) =>
  d.reponduAt === null && Date.now() - d.demandeAt.getTime() < DELAI_CLAUDE;

export async function claudeDe(tx: Tx, conversationId: string): Promise<ClaudeVue | null> {
  const [d] = await tx.select().from(mailDemandes).where(celleDe(conversationId));
  if (!d || Date.now() - d.demandeAt.getTime() > DUREE_ECHANGE) return null;
  const enCours = attendue(d);
  return {
    enCours,
    consigne: d.consigne,
    mot: d.mot,
    erreur: d.erreur ?? (d.reponduAt === null && !enCours ? SANS_REPONSE : null),
    avant: d.avant,
  };
}

async function commencee(tx: Tx, conversationId: string): Promise<Redaction | undefined> {
  const [r] = await tx
    .select()
    .from(mailRedactions)
    .where(
      and(
        deLInstance,
        eq(mailRedactions.conversationId, conversationId),
        enReponse,
        inArray(mailRedactions.etat, ['brouillon', 'echec']),
      ),
    )
    .limit(1)
    .for('update');
  return r;
}

export async function demanderAClaude(
  tx: Tx,
  conversationId: string,
  consigne: string,
): Promise<'demandee' | 'occupe' | 'absente'> {
  const [c] = await tx
    .select({ id: mailConversations.id })
    .from(mailConversations)
    .where(
      and(
        eq(mailConversations.instanceId, currentInstance),
        eq(mailConversations.id, conversationId),
      ),
    )
    .for('update');
  if (!c || !(await dernierMail(tx, conversationId))) return 'absente';
  const [avant] = await tx.select().from(mailDemandes).where(celleDe(conversationId));
  if (avant && attendue(avant)) return 'occupe';
  const r = await commencee(tx, conversationId);
  const demande = {
    consigne,
    demandeAt: new Date(),
    redactionId: r?.id ?? null,
    versionAt: r?.updatedAt ?? null,
    reponduAt: null,
    mot: null,
    erreur: null,
    avant: null,
  };
  await tx
    .insert(mailDemandes)
    .values({ instanceId: currentInstance, conversationId, ...demande })
    .onConflictDoUpdate({ target: mailDemandes.conversationId, set: demande });
  return 'demandee';
}

// Le pilote a lu la réponse.
export async function fermerClaude(tx: Tx, conversationId: string): Promise<void> {
  await tx.delete(mailDemandes).where(celleDe(conversationId));
}

// Le pilote n'attend plus. Déjà là sans qu'il l'ait vue, la réponse reste : elle seule garde le
// texte qu'elle a remplacé.
export async function nePlusAttendre(tx: Tx, conversationId: string): Promise<ClaudeVue | null> {
  await tx.delete(mailDemandes).where(and(celleDe(conversationId), isNull(mailDemandes.reponduAt)));
  return claudeDe(tx, conversationId);
}

export async function revenirAvantClaude(tx: Tx, conversationId: string): Promise<boolean> {
  const [d] = await tx.select().from(mailDemandes).where(celleDe(conversationId)).for('update');
  const r = d?.avant ? await commencee(tx, conversationId) : undefined;
  if (!d?.avant || !r || r.id !== d.redactionId) return false;
  await ecrire(tx, r.id, d.avant, { claudeAt: null });
  await fermerClaude(tx, conversationId);
  return true;
}

// Côté exécuteur : ce que Claude doit lire pour chaque demande en attente.
export async function demandesAClaude(tx: Tx, instance: Instance): Promise<DemandeMail[]> {
  const boite = await boiteDe(tx);
  if (!boite) return [];
  const attente = await tx
    .select({
      d: mailDemandes,
      objet: mailConversations.objet,
      choisi: mailConversations.contactId,
    })
    .from(mailDemandes)
    .innerJoin(mailConversations, eq(mailConversations.id, mailDemandes.conversationId))
    .where(and(eq(mailDemandes.instanceId, currentInstance), isNull(mailDemandes.reponduAt)))
    .orderBy(asc(mailDemandes.demandeAt));
  const miennes = new Set([boite.adresse, ...boite.alias].map((a) => a.toLowerCase()));
  const demandes: DemandeMail[] = [];
  for (const { d, objet, choisi } of attente) {
    if (!attendue(d)) continue;
    const lus = await tx
      .select()
      .from(mailMessages)
      .where(
        and(
          eq(mailMessages.instanceId, currentInstance),
          eq(mailMessages.conversationId, d.conversationId),
          sql`not (${mailMessages.emplacements} && array['brouillons', 'corbeille', 'spam'])`,
        ),
      )
      .orderBy(asc(mailMessages.recuLe), asc(mailMessages.createdAt));
    const messages = lus.map((m) => ({
      ...m,
      deMoi:
        m.emplacements.includes('envoyes') ||
        (m.de !== null && miennes.has(m.de.adresse.toLowerCase())),
    }));
    const contact = await contactDe(tx, { choisi, messages, estMoi: (a) => miennes.has(a) });
    const auteur = messages.filter((m) => !m.deMoi && m.de).at(-1)?.de;
    const nom = contact.etat === 'connu' ? contact.nom : auteur?.nom;
    const r = await commencee(tx, d.conversationId);
    demandes.push({
      instance: instance.slug,
      conversation: d.conversationId,
      demandeLe: d.demandeAt.toISOString(),
      consigne: d.consigne,
      objet: objet ?? '',
      personne: auteur ? (nom ? `${nom} <${auteur.adresse}>` : auteur.adresse) : (nom ?? null),
      texte: (r && texteDuMail(r.corps)) || null,
      messages: messages.slice(-MAILS_LUS).map((m) => ({
        de: m.de?.nom ?? m.de?.adresse ?? 'Inconnu',
        deMoi: m.deMoi,
        le: m.recuLe.toISOString(),
        texte: (m.texte ?? texteDuMail(m.html ?? '')).slice(0, MAIL_MAX),
      })),
    });
  }
  return demandes;
}

// Le retour de Claude. Faux : la demande a été abandonnée, ou une autre l'a remplacée.
export async function recevoirDeClaude(
  tx: Tx,
  conversationId: string,
  demandeLe: string,
  rendu: RenduClaude,
): Promise<boolean> {
  const [d] = await tx.select().from(mailDemandes).where(celleDe(conversationId)).for('update');
  if (!d || d.reponduAt || d.demandeAt.toISOString() !== demandeLe) return false;
  const finir = async (valeurs: Partial<typeof mailDemandes.$inferInsert>) => {
    await tx
      .update(mailDemandes)
      .set({ reponduAt: new Date(), ...valeurs })
      .where(celleDe(conversationId));
    return true;
  };
  if ('erreur' in rendu) return finir({ erreur: rendu.erreur });
  const { mot, reponse } = rendu;
  if (!reponse?.trim()) return finir({ mot });
  const r = await commencee(tx, conversationId);
  const changee = r
    ? r.id !== d.redactionId || r.updatedAt.getTime() !== d.versionAt?.getTime()
    : d.redactionId !== null;
  if (changee) return finir({ erreur: TEXTE_CHANGE });
  const corps = enHtml(reponse);
  if (r) {
    await ecrire(tx, r.id, corps);
    return finir({ mot, avant: texteDuMail(r.corps) ? r.corps : null });
  }
  const messageId = await dernierMail(tx, conversationId);
  const posee = messageId && (await creerRedaction(tx, { mode: 'repondre', messageId }));
  if (!posee) return finir({ erreur: 'Ce mail n’est plus dans votre boîte.' });
  await ecrire(tx, posee.id, corps);
  return finir({ mot, redactionId: posee.id });
}
