import { MOTIF_EMAIL_GENERIQUE } from '../base-vivante/nettoyage.js';
import { and, eq, inArray, isNull, ne, or, sql } from 'drizzle-orm';
import { rdvObtenu } from '../base-vivante/rdv-obtenu.js';
import { baseVivante } from '../base-vivante/schema.js';
import type { Executor } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { logEvent } from '../journal/service.js';
import { delaisCourants } from './sequence.js';
import { CampagneInvalide, MAX_TACHES_CAMPAGNE, verifierReglage } from './campagnes.js';
import {
  prospectionBrouillons,
  prospectionCampagnes,
  prospectionSuiviFroid,
  type ReglageCampagne,
} from './schema.js';
import { relierTachesFroides } from './taches-froides.js';

const LIGNES_MAX = 20_000;

const normaliser = (s: string) =>
  s
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();

export type ContactFroid = {
  id: string;
  nom: string;
  entreprise: string;
  fonction: string | null;
  // Numéro de la touche que recevrait ce contact (1 : premier mail).
  touche: number;
};

// Qui peut recevoir un mail à froid : prospectable, joignable, sans opposition ni exclusion, qui n'a
// pas répondu, et soit jamais contacté (nulle part : ni dans l'OS, ni dans le CRM d'un mandat),
// soit en cours de séquence dans l'OS (délai écoulé, plafond de touches non atteint, pas épuisé).
const eligibles = (maintenant: Date, delais: number[]) =>
  and(
    eq(baseVivante.instanceId, currentInstance),
    eq(baseVivante.zone, 'prospectable'),
    sql`${baseVivante.email} is not null and ${baseVivante.email} <> ''`,
    eq(baseVivante.emailInvalide, false),
    sql`trim(${baseVivante.email}) !~* ${MOTIF_EMAIL_GENERIQUE}`,
    eq(baseVivante.opposition, false),
    isNull(baseVivante.exclusion),
    ne(baseVivante.statutProspection, 'a_repondu'),
    // Un rendez-vous obtenu met fin à la séquence.
    sql`not ${rdvObtenu}`,
    or(
      and(isNull(prospectionSuiviFroid.id), eq(baseVivante.statutProspection, 'jamais_contacte')),
      and(
        eq(prospectionSuiviFroid.statut, 'actif'),
        sql`${prospectionSuiviFroid.touches} < ${prospectionSuiviFroid.touchesMax}`,
        or(
          isNull(prospectionSuiviFroid.derniereLe),
          // Le délai dépend de la touche déjà reçue (J+4, J+9, J+15…) : le dernier vaut ensuite.
          sql`${prospectionSuiviFroid.derniereLe} <= ${maintenant}::timestamptz - (case ${prospectionSuiviFroid.touches} ${sql.join(
            delais.map((d, i) => sql`when ${i + 1}::int then ${d}::int`),
            sql` `,
          )} else ${delais[delais.length - 1] ?? 4}::int end) * interval '1 day'`,
        ),
      ),
    ),
  );

const colonnes = {
  id: baseVivante.id,
  prenom: baseVivante.prenom,
  nom: baseVivante.nom,
  entreprise: baseVivante.entreprise,
  fonction: baseVivante.fonction,
  email: baseVivante.email,
  domaine: baseVivante.domaine,
  touches: prospectionSuiviFroid.touches,
};
const joindre = (tx: Executor) =>
  tx
    .select(colonnes)
    .from(baseVivante)
    .leftJoin(
      prospectionSuiviFroid,
      and(
        eq(prospectionSuiviFroid.baseId, baseVivante.id),
        eq(prospectionSuiviFroid.instanceId, currentInstance),
      ),
    );

const nomComplet = (c: { prenom: string | null; nom: string }) =>
  [c.prenom, c.nom].filter(Boolean).join(' ').trim();

const melanger = <T>(l: T[]) => {
  const a = [...l];
  for (let i = a.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j] as T, a[i] as T];
  }
  return a;
};

export async function echantillonFroid(
  tx: Executor,
  { nombre, filtre }: { nombre: number; filtre?: string },
  maintenant = new Date(),
): Promise<ContactFroid[]> {
  const lignes = await joindre(tx)
    .where(eligibles(maintenant, await delaisCourants(tx)))
    .limit(LIGNES_MAX);
  const f = filtre ? normaliser(filtre.trim()) : '';
  const retenus = f
    ? lignes.filter((c) =>
        normaliser(
          [c.entreprise, c.prenom, c.nom, c.fonction, c.domaine].filter(Boolean).join(' '),
        ).includes(f),
      )
    : lignes;
  return melanger(retenus)
    .slice(0, Math.max(0, nombre))
    .map((c) => ({
      id: c.id,
      nom: nomComplet(c),
      entreprise: c.entreprise,
      fonction: c.fonction,
      touche: (c.touches ?? 0) + 1,
    }));
}

export async function destinataireFroidToujoursEligible(
  tx: Executor,
  brouillon: { baseId: string; contactEmail: string; touche: number },
): Promise<boolean> {
  const [fiche] = await joindre(tx).where(
    and(eq(baseVivante.id, brouillon.baseId), eligibles(new Date(), await delaisCourants(tx))),
  );
  return (
    !!fiche &&
    fiche.email === brouillon.contactEmail &&
    (fiche.touches ?? 0) + 1 === brouillon.touche
  );
}

export async function creerCampagneFroid(
  tx: Executor,
  input: { baseIds: string[]; reglage: ReglageCampagne },
  maintenant = new Date(),
): Promise<{ campagneId: string; refusees: { baseId: string; raison: string }[] }> {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtext('prospection-froid:' || ${currentInstance}::text))`,
  );
  const ids = [...new Set(input.baseIds)];
  if (ids.length === 0) throw new CampagneInvalide('Choisissez au moins un contact.');
  if (ids.length > MAX_TACHES_CAMPAGNE) {
    throw new CampagneInvalide(`Une campagne compte ${MAX_TACHES_CAMPAGNE} contacts au maximum.`);
  }
  await verifierReglage(tx, input.reglage);
  const eligiblesDuLot = await joindre(tx).where(
    and(inArray(baseVivante.id, ids), eligibles(maintenant, await delaisCourants(tx))),
  );
  const enAttente = await tx
    .select({ baseId: prospectionBrouillons.baseId })
    .from(prospectionBrouillons)
    .innerJoin(prospectionCampagnes, eq(prospectionCampagnes.id, prospectionBrouillons.campagneId))
    .where(
      and(
        eq(prospectionBrouillons.instanceId, currentInstance),
        ne(prospectionCampagnes.statut, 'terminee'),
        // Parti avec un premier lot : la suite de la campagne ne retient plus ce contact.
        ne(prospectionBrouillons.etat, 'cree'),
      ),
    );
  const reserves = new Set(enAttente.map((b) => b.baseId));
  const valides = eligiblesDuLot.filter((f) => !reserves.has(f.id));
  const ok = new Set(valides.map((v) => v.id));
  const refusees = ids
    .filter((id) => !ok.has(id))
    .map((baseId) => ({
      baseId,
      raison: "Ce contact n'est plus disponible pour la prospection à froid.",
    }));
  if (valides.length === 0) {
    throw new CampagneInvalide('Aucun contact disponible pour la prospection à froid.');
  }
  const [campagne] = await tx
    .insert(prospectionCampagnes)
    .values({ instanceId: currentInstance, mode: 'froid', reglage: input.reglage })
    .returning({ id: prospectionCampagnes.id });
  if (!campagne) throw new Error('Campagne non créée');
  await tx.insert(prospectionBrouillons).values(
    valides.map((v) => ({
      instanceId: currentInstance,
      campagneId: campagne.id,
      baseId: v.id,
      contactNom: nomComplet(v),
      contactEmail: v.email ?? '',
      societe: v.entreprise,
      touche: (v.touches ?? 0) + 1,
    })),
  );
  await relierTachesFroides(tx);
  return { campagneId: campagne.id, refusees };
}

export type ContactAConfirmer = {
  id: string;
  nom: string;
  entreprise: string;
  touches: number;
  touchesMax: number;
  derniereLe: Date | null;
};

const auPlafond = () =>
  and(
    eq(prospectionSuiviFroid.instanceId, currentInstance),
    eq(prospectionSuiviFroid.statut, 'actif'),
    sql`${prospectionSuiviFroid.touches} >= ${prospectionSuiviFroid.touchesMax}`,
  );

// Contacts qui ont reçu toutes leurs touches sans répondre : Marc décide s'ils sont épuisés.
export async function contactsAConfirmer(tx: Executor): Promise<ContactAConfirmer[]> {
  const rows = await tx
    .select({
      id: baseVivante.id,
      prenom: baseVivante.prenom,
      nom: baseVivante.nom,
      entreprise: baseVivante.entreprise,
      touches: prospectionSuiviFroid.touches,
      touchesMax: prospectionSuiviFroid.touchesMax,
      derniereLe: prospectionSuiviFroid.derniereLe,
    })
    .from(prospectionSuiviFroid)
    .innerJoin(baseVivante, eq(baseVivante.id, prospectionSuiviFroid.baseId))
    .where(and(auPlafond(), ne(baseVivante.statutProspection, 'a_repondu')));
  return rows.map((r) => ({
    id: r.id,
    nom: nomComplet(r),
    entreprise: r.entreprise,
    touches: r.touches,
    touchesMax: r.touchesMax,
    derniereLe: r.derniereLe,
  }));
}

// Jamais automatique : seul un contact au plafond, désigné par Marc, devient épuisé.
export async function confirmerEpuises(tx: Executor, baseIds: string[]): Promise<number> {
  if (baseIds.length === 0) return 0;
  const rows = await tx
    .update(prospectionSuiviFroid)
    .set({ statut: 'epuise', updatedAt: new Date() })
    .where(and(auPlafond(), inArray(prospectionSuiviFroid.baseId, baseIds)))
    .returning({ id: prospectionSuiviFroid.id });
  if (rows.length > 0) {
    await logEvent(tx, {
      acteur: 'pilote',
      action: `${rows.length} contact${rows.length > 1 ? 's' : ''} de prospection marqué${rows.length > 1 ? 's' : ''} épuisé${rows.length > 1 ? 's' : ''}`,
      niveau: 'L2',
    });
  }
  return rows.length;
}

// « Garder » : une touche de plus lui est accordée, il reste dans la séquence.
export async function garderContacts(tx: Executor, baseIds: string[]): Promise<number> {
  if (baseIds.length === 0) return 0;
  const rows = await tx
    .update(prospectionSuiviFroid)
    .set({ touchesMax: sql`${prospectionSuiviFroid.touchesMax} + 1`, updatedAt: new Date() })
    .where(and(auPlafond(), inArray(prospectionSuiviFroid.baseId, baseIds)))
    .returning({ id: prospectionSuiviFroid.id });
  return rows.length;
}

// Pour l'accueil : combien de contacts peuvent recevoir un premier mail, combien une touche de plus.
export async function compterFroid(
  tx: Executor,
  maintenant = new Date(),
): Promise<{ disponibles: number; aRelancer: number }> {
  const lignes = await joindre(tx)
    .where(eligibles(maintenant, await delaisCourants(tx)))
    .limit(LIGNES_MAX);
  const aRelancer = lignes.filter((c) => (c.touches ?? 0) > 0).length;
  return { disponibles: lignes.length - aRelancer, aRelancer };
}
