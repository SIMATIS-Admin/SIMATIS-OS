import { and, eq, inArray, isNull, like, ne } from 'drizzle-orm';
import { taches } from '../crm/schema.js';
import type { Executor } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { prospectionBrouillons, prospectionCampagnes } from './schema.js';

const PREFIXE = 'Relance à froid (MAIL), touche ';
export const titreRelanceFroide = (touche: number, contactNom: string) =>
  `${PREFIXE}${touche} : ${contactNom}`;

const parTitre = <T>(lignes: T[], titre: (l: T) => string) => {
  const m = new Map<string, T[]>();
  for (const l of lignes) m.set(titre(l), [...(m.get(titre(l)) ?? []), l]);
  return m;
};

// Un contact à froid n'est pas dans le CRM : sa tâche de relance ne le connaît que par son titre.
// Chaque mail rédigé pour la même touche la rejoint, pour que l'une mène à l'autre et que l'envoi la
// ferme. Un nom porté par deux tâches ou deux mails n'est pas relié. Rend le nombre de liens posés.
export async function relierTachesFroides(tx: Executor): Promise<number> {
  const ouvertes = await tx
    .select({ id: taches.id, titre: taches.titre })
    .from(taches)
    .where(
      and(
        eq(taches.instanceId, currentInstance),
        isNull(taches.faitAt),
        like(taches.titre, `${PREFIXE}%`),
      ),
    );
  if (ouvertes.length === 0) return 0;
  const mails = await tx
    .select({
      id: prospectionBrouillons.id,
      tacheId: prospectionBrouillons.tacheId,
      touche: prospectionBrouillons.touche,
      contactNom: prospectionBrouillons.contactNom,
    })
    .from(prospectionBrouillons)
    .innerJoin(prospectionCampagnes, eq(prospectionCampagnes.id, prospectionBrouillons.campagneId))
    .where(
      and(
        eq(prospectionBrouillons.instanceId, currentInstance),
        eq(prospectionCampagnes.mode, 'froid'),
        ne(prospectionCampagnes.statut, 'terminee'),
        inArray(prospectionBrouillons.etat, ['a_rediger', 'pret', 'a_verifier']),
      ),
    );
  const mailsDe = parTitre(mails, (m) => titreRelanceFroide(m.touche, m.contactNom));
  let liens = 0;
  for (const [titre, memes] of parTitre(ouvertes, (t) => t.titre)) {
    const [tache, autreTache] = memes;
    const [mail, autreMail] = mailsDe.get(titre) ?? [];
    if (!tache || autreTache || !mail || autreMail || mail.tacheId) continue;
    await tx
      .update(prospectionBrouillons)
      .set({ tacheId: tache.id })
      .where(eq(prospectionBrouillons.id, mail.id));
    liens += 1;
  }
  return liens;
}
