import { and, desc, gte, sql } from 'drizzle-orm';
import type { NotificationMail } from '../connecteurs/google/google.js';
import type { Tx } from '../db.js';
import { LIBELLE_LINKEDIN } from '../inbox/linkedin.js';
import { duMail, enMessage, lireMails, visible } from './messagerie.js';
import { mailLibelles, mailMessageLibelles, mailMessages } from './schema.js';

// Le filtre de Gmail qui pose le libellé ne suit pas chez un autre fournisseur : l'expéditeur suffit.
const EXPEDITEUR = 'messaging-digest-noreply@linkedin.com';

// Les notifications de messages LinkedIn, lues dans la copie des mails.
export async function notificationsLinkedin(tx: Tx, jours: number): Promise<NotificationMail[]> {
  const libelle = sql`exists (
    select 1 from ${mailMessageLibelles}
    join ${mailLibelles} on ${mailLibelles.id} = ${mailMessageLibelles.libelleId}
    where ${mailMessageLibelles.messageId} = ${mailMessages.id}
      and lower(${mailLibelles.nom}) = ${LIBELLE_LINKEDIN.toLowerCase()})`;
  const lignes = await lireMails(tx)
    .where(
      and(
        duMail,
        visible,
        gte(mailMessages.recuLe, new Date(Date.now() - jours * 86_400_000)),
        sql`(lower(${mailMessages.de}->>'adresse') = ${EXPEDITEUR} or ${libelle})`,
      ),
    )
    .orderBy(desc(mailMessages.recuLe));
  return lignes.map((l) => {
    const { id, de, objet, date, extrait } = enMessage(l, false);
    return { messageId: id, threadId: l.threadId, de, objet, date, extrait };
  });
}
