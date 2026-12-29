import {
  and,
  asc,
  desc,
  eq,
  gte,
  inArray,
  isNull,
  lte,
  not,
  notExists,
  or,
  sql,
} from 'drizzle-orm';
import type { Tx } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { recalculer } from '../messages/copie.js';
import { mailMessages, mailPieces, type Boite } from '../messages/schema.js';
import { SourceIndisponible, type SourceMail } from '../messages/types.js';
import { lireInvitation } from './ical.js';
import { agendaInvitations, type LigneEvenement } from './schema.js';

// Une boîte qui se copie en apporte des centaines : quelques-unes à chaque passage.
export const PAR_PASSAGE = 10;
const JOUR = 86_400_000;
// Plus vieux, un rendez-vous a eu lieu, et sa réponse ne change plus rien.
const RECENTS = 60 * JOUR;
const TAILLE_MAX = 1_000_000;

type Ecrire = <T>(fn: (tx: Tx, boite: Boite) => Promise<T>) => Promise<T>;

const aLire = (tx: Tx, boite: Boite, maintenant: Date) =>
  tx
    .selectDistinctOn([mailMessages.recuLe, mailMessages.id], {
      id: mailMessages.id,
      conversationId: mailMessages.conversationId,
      cleMessage: mailMessages.cle,
      recuLe: mailMessages.recuLe,
      cle: mailPieces.cle,
    })
    .from(mailPieces)
    .innerJoin(mailMessages, eq(mailMessages.id, mailPieces.messageId))
    .where(
      and(
        eq(mailMessages.instanceId, currentInstance),
        eq(mailMessages.boiteId, boite.id),
        eq(mailMessages.seulIci, false),
        gte(mailMessages.recuLe, new Date(maintenant.getTime() - RECENTS)),
        not(sql`${mailMessages.emplacements} && array['envoyes', 'brouillons', 'spam']`),
        or(
          sql`lower(${mailPieces.type}) in ('text/calendar', 'application/ics')`,
          sql`lower(${mailPieces.nom}) like '%.ics'`,
        ),
        lte(mailPieces.taille, TAILLE_MAX),
        notExists(
          tx
            .select({ un: sql`1` })
            .from(agendaInvitations)
            .where(eq(agendaInvitations.messageId, mailMessages.id)),
        ),
      ),
    )
    .orderBy(desc(mailMessages.recuLe), asc(mailMessages.id), asc(mailPieces.cle))
    .limit(PAR_PASSAGE);

// Lit les invitations arrivées avec les mails. Rien ici ne doit empêcher les mails de se copier.
export async function lireInvitationsRecues(
  ecrire: Ecrire,
  source: SourceMail,
  maintenant: Date,
): Promise<void> {
  const recues = await ecrire((tx, b) => aLire(tx, b, maintenant));
  for (const r of recues) {
    let ics: string | null = null;
    try {
      ics = (await source.pieces(r.cleMessage, [r.cle])).get(r.cle)?.toString('utf8') ?? null;
    } catch (erreur) {
      if (erreur instanceof SourceIndisponible) return;
    }
    const lue = ics === null ? null : lireInvitation(ics, []);
    await ecrire(async (tx, b) => {
      await tx
        .insert(agendaInvitations)
        .values({
          instanceId: currentInstance,
          messageId: r.id,
          le: lue?.reponse?.le ?? r.recuLe,
          ...(lue && {
            methode: lue.methode,
            uid: lue.uid,
            occurrence: lue.occurrence,
            debut: lue.debut,
            ics: lue.methode === 'REPLY' ? null : ics,
            adresse: lue.reponse?.adresse ?? null,
            reponse: lue.reponse?.reponse ?? null,
          }),
        })
        .onConflictDoNothing();
      // « Accepté » n'appelle pas de réponse.
      if (lue?.methode !== 'REPLY') return;
      await tx.update(mailMessages).set({ automatique: true }).where(eq(mailMessages.id, r.id));
      await recalculer(tx, b, [r.conversationId]);
    });
  }
}

type Invitable = Pick<LigneEvenement, 'uid' | 'occurrence' | 'debut' | 'invites'>;

// Les événements avec les réponses reçues par mail. Une réponse vaut pour l'horaire qu'elle cite.
export async function avecReponses<E extends Invitable>(tx: Tx, evenements: E[]): Promise<E[]> {
  const uids = [...new Set(evenements.flatMap((e) => (e.invites.length > 0 ? e.uid : [])))];
  if (uids.length === 0) return evenements;
  const i = agendaInvitations;
  const recues = await tx
    .select({
      uid: i.uid,
      occurrence: i.occurrence,
      debut: i.debut,
      adresse: i.adresse,
      reponse: i.reponse,
    })
    .from(i)
    .where(and(eq(i.instanceId, currentInstance), eq(i.methode, 'REPLY'), inArray(i.uid, uids)))
    .orderBy(desc(i.le));
  if (recues.length === 0) return evenements;
  const vaut = (r: (typeof recues)[number], e: E) =>
    r.uid === e.uid &&
    (r.occurrence === '' && e.occurrence !== ''
      ? true
      : r.occurrence === e.occurrence && (!r.debut || r.debut.getTime() === e.debut.getTime()));
  return evenements.map((e) => ({
    ...e,
    invites: e.invites.map((invite) => {
      const r = recues.find((x) => x.adresse === invite.adresse.toLowerCase() && vaut(x, e));
      return r?.reponse ? { ...invite, reponse: r.reponse } : invite;
    }),
  }));
}
