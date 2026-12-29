import { and, asc, eq, inArray, isNull, like, ne } from 'drizzle-orm';
import { taches } from '../crm/schema.js';
import type { Executor } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { prospectionBrouillons, prospectionCampagnes } from './schema.js';

const PREFIXE = 'Relance à froid (MAIL), touche ';
export const titreRelanceFroide = (touche: number, contactNom: string) =>
  `${PREFIXE}${touche} : ${contactNom}`;
export const estRelanceFroide = (titre: string) => titre.startsWith(PREFIXE);

const parTitre = <T>(lignes: T[], titre: (l: T) => string) => {
  const m = new Map<string, T[]>();
  for (const l of lignes) m.set(titre(l), [...(m.get(titre(l)) ?? []), l]);
  return m;
};

// Finaliser une campagne garde ses mails verrouillés pendant tous les envois. Un passage régulier qui
// les modifierait en même temps pourrait faire annuler la finalisation, donc renvoyer des mails déjà
// partis : il prend d'abord la campagne, et laisse pour la fois suivante celle qui est occupée.
export async function verrouillerCampagnes(tx: Executor, ids: string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const libres = await tx
    .select({ id: prospectionCampagnes.id })
    .from(prospectionCampagnes)
    .where(
      and(
        eq(prospectionCampagnes.instanceId, currentInstance),
        inArray(prospectionCampagnes.id, ids),
        ne(prospectionCampagnes.statut, 'terminee'),
      ),
    )
    .orderBy(asc(prospectionCampagnes.id))
    .for('update', { skipLocked: true });
  return new Set(libres.map((c) => c.id));
}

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
      campagneId: prospectionBrouillons.campagneId,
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
  const paires = [...parTitre(ouvertes, (t) => t.titre)].flatMap(([titre, memes]) => {
    const [tache, autreTache] = memes;
    const [mail, autreMail] = mailsDe.get(titre) ?? [];
    return !tache || autreTache || !mail || autreMail || mail.tacheId ? [] : [{ tache, mail }];
  });
  const libres = await verrouillerCampagnes(
    tx,
    paires.map((p) => p.mail.campagneId),
  );
  let liens = 0;
  for (const { tache, mail } of paires) {
    if (!libres.has(mail.campagneId)) continue;
    const r = await tx
      .update(prospectionBrouillons)
      .set({ tacheId: tache.id })
      .where(
        and(
          eq(prospectionBrouillons.id, mail.id),
          isNull(prospectionBrouillons.tacheId),
          inArray(prospectionBrouillons.etat, ['a_rediger', 'pret', 'a_verifier']),
        ),
      )
      .returning({ id: prospectionBrouillons.id });
    liens += r.length;
  }
  return liens;
}
