import { and, desc, eq, gte, inArray, isNull, not, sql } from 'drizzle-orm';
import type { Message } from '../connecteurs/google/google.js';
import { messagerieDe, type Messagerie } from '../connecteurs/messagerie.js';
import type { SyncCtx } from '../connexions/types.js';
import type { Tx } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { texteDuMail } from './composer.js';
import { chercher } from './copie.js';
import { boiteDe } from './passage.js';
import { mailConversations, mailMessages, mailRedactions, type Boite } from './schema.js';
import type { Adresse } from './types.js';

const HEURE = 60 * 60_000;
const JOUR = 24 * HEURE;
// Relevée chaque minute : au-delà d'une journée sans relevé, la copie ment sur les derniers mails.
const FRAICHE = 24 * HEURE;
const FILS_MAX = 100;
const BROUILLONS_MAX = 50;

type Dans = <T>(fn: (tx: Tx) => Promise<T>) => Promise<T>;

// Un nom affiché est choisi par l'expéditeur : il ne doit pas pouvoir se faire lire comme une adresse.
const ecrite = ({ nom, adresse }: Adresse): string =>
  nom && !/[<>"@,;\r\n]/.test(nom) ? `${nom} <${adresse}>` : adresse;
const ecrites = (liste: Adresse[]): string | null => liste.map(ecrite).join(', ') || null;

export const duMail = eq(mailMessages.instanceId, currentInstance);
export const visible = not(sql`${mailMessages.emplacements} && array['spam', 'corbeille']`);
const pasUnBrouillon = not(sql`${mailMessages.emplacements} @> array['brouillons']`);
// La clé sous laquelle le reste de l'OS connaît ce mail : elle ne change pas avec le fournisseur.
const cleStable = sql<string>`coalesce(${mailMessages.sourceId}, ${mailMessages.cle})`;

const colonnes = {
  id: cleStable,
  threadId: mailConversations.cleFil,
  recuLe: mailMessages.recuLe,
  de: mailMessages.de,
  a: mailMessages.a,
  cc: mailMessages.cc,
  enReponseA: mailMessages.enReponseA,
  objet: mailMessages.objet,
  extrait: mailMessages.extrait,
  texte: mailMessages.texte,
  html: mailMessages.html,
};
export const lireMails = (tx: Tx) =>
  tx
    .select(colonnes)
    .from(mailMessages)
    .innerJoin(mailConversations, eq(mailConversations.id, mailMessages.conversationId))
    .$dynamic();
type Ligne = Awaited<ReturnType<typeof lireMails>>[number];

export const enMessage = (l: Ligne, complet: boolean): Message => ({
  id: l.id,
  threadId: l.threadId,
  date: l.recuLe.toISOString(),
  de: l.de && ecrite(l.de),
  a: ecrites(l.a),
  cc: ecrites(l.cc),
  inReplyTo: l.enReponseA,
  objet: l.objet,
  extrait: l.extrait,
  ...(complet && l.texte ? { corps: l.texte } : {}),
  ...(complet && l.html ? { html: l.html } : {}),
});

// La copie des mails, lue comme n'importe quelle messagerie : le reste de l'OS ne sait pas d'où
// viennent ses mails, et rien n'y change quand la boîte change de fournisseur.
export function messagerieCopie(lire: Dans, boite: Boite, slug: string): Messagerie {
  return {
    historique: (email, { mois, complet = false, max = 25 }) =>
      lire(async (tx) => {
        const adresse = email.trim().toLowerCase();
        // La recherche dégrossit, par ses index ; l'adresse exacte se vérifie ensuite.
        const conversations = await chercher(tx, adresse);
        if (conversations.length === 0) return [];
        const depuis = new Date();
        depuis.setMonth(depuis.getMonth() - mois);
        const parmi = sql`exists (
          select 1 from jsonb_array_elements(${mailMessages.a} || ${mailMessages.cc}) x
          where lower(x->>'adresse') = ${adresse})`;
        const lignes = await lireMails(tx)
          .where(
            and(
              duMail,
              inArray(mailMessages.conversationId, conversations),
              visible,
              pasUnBrouillon,
              gte(mailMessages.recuLe, depuis),
              sql`(lower(${mailMessages.de}->>'adresse') = ${adresse} or ${parmi})`,
            ),
          )
          .orderBy(desc(mailMessages.recuLe))
          .limit(max);
        return lignes.map((l) => enMessage(l, complet));
      }),

    message: (id) =>
      lire(async (tx) => {
        const [ligne] = await lireMails(tx).where(and(duMail, eq(cleStable, id)));
        if (!ligne) throw new Error('Ce mail n’est plus dans votre boîte.');
        return enMessage(ligne, true);
      }),

    filsRecents: (jours) =>
      lire(async (tx) => {
        const lignes = await tx
          .selectDistinctOn([mailMessages.conversationId], {
            threadId: mailConversations.cleFil,
            de: mailMessages.de,
            a: mailMessages.a,
            recuLe: mailMessages.recuLe,
            objet: mailMessages.objet,
            extrait: mailMessages.extrait,
            automatique: mailMessages.automatique,
          })
          .from(mailMessages)
          .innerJoin(mailConversations, eq(mailConversations.id, mailMessages.conversationId))
          .where(
            and(
              duMail,
              eq(mailConversations.enBoite, true),
              gte(mailConversations.dernierAt, new Date(Date.now() - jours * JOUR)),
              visible,
              pasUnBrouillon,
            ),
          )
          .orderBy(mailMessages.conversationId, desc(mailMessages.recuLe));
        return lignes
          .sort((x, y) => y.recuLe.getTime() - x.recuLe.getTime())
          .slice(0, FILS_MAX)
          .map(({ recuLe, de, a, ...l }) => ({
            ...l,
            de: de && ecrite(de),
            date: recuLe.toISOString(),
            a: a.map((x) => x.adresse.toLowerCase()),
          }));
      }),

    texteFil: (cleFil) =>
      lire(async (tx) => {
        const [dernier] = await lireMails(tx)
          .where(and(duMail, eq(mailConversations.cleFil, cleFil), visible, pasUnBrouillon))
          .orderBy(desc(mailMessages.recuLe))
          .limit(1);
        if (!dernier) return null;
        return (dernier.texte ?? (dernier.html ? texteDuMail(dernier.html) : '')).trim() || null;
      }),

    brouillons: () =>
      lire(async (tx) => {
        const ici = await tx
          .select({
            id: mailRedactions.id,
            objet: mailRedactions.objet,
            a: mailRedactions.a,
            le: mailRedactions.updatedAt,
          })
          .from(mailRedactions)
          .where(
            and(
              eq(mailRedactions.instanceId, currentInstance),
              eq(mailRedactions.etat, 'brouillon'),
              // Écrit par Claude et pas encore relu : Marc n'a rien oublié.
              isNull(mailRedactions.claudeAt),
            ),
          );
        const ailleurs = await tx
          .select({
            id: cleStable,
            objet: mailMessages.objet,
            a: mailMessages.a,
            le: mailMessages.recuLe,
          })
          .from(mailMessages)
          .where(and(duMail, visible, not(pasUnBrouillon)));
        return [...ici.map((b) => ({ ...b, id: `os:${b.id}` })), ...ailleurs]
          .sort((x, y) => y.le.getTime() - x.le.getTime())
          .slice(0, BROUILLONS_MAX)
          .map((b) => ({
            draftId: b.id,
            objet: b.objet || null,
            a: ecrites(b.a),
            date: b.le.toISOString(),
          }));
      }),

    compte: () => Promise.resolve(boite.adresse),
    lienFil: (cleFil) => `#/${slug}/messages/fil/${encodeURIComponent(cleFil)}`,
  };
}

// La copie, si elle est complète et tenue à jour.
export async function copieUtilisable(tx: Tx, maintenant = new Date()): Promise<Boite | null> {
  const boite = await boiteDe(tx);
  if (!boite?.copieFinieAt || !boite.releveAt) return null;
  return maintenant.getTime() - boite.releveAt.getTime() < FRAICHE ? boite : null;
}

// Ce que l'OS lit dans la messagerie d'un espace : sa copie quand elle est bonne, la boîte sinon.
export async function messagerieDeLecture({
  lire,
  instance,
  fournisseur,
  secrets,
}: { lire: Dans; fournisseur: string } & Pick<
  SyncCtx,
  'instance' | 'secrets'
>): Promise<Messagerie> {
  const boite = await lire((tx) => copieUtilisable(tx));
  return boite?.fournisseur === fournisseur
    ? messagerieCopie(lire, boite, instance.slug)
    : messagerieDe(fournisseur, { instance, secrets });
}
