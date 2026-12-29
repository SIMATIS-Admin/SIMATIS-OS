import { and, eq, isNull } from 'drizzle-orm';
import { lireFicheDuRdv, type FicheEvenement } from '../agenda/ecran.js';
import { aCreuser, assurerRdv, COMPTE_RENDU_MAX } from '../conversion/rdv.js';
import { opportunites, rendezVous } from '../crm/schema.js';
import type { Tx } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { sujets } from '../inbox/schema.js';
import type { Instance } from '../instances/schema.js';
import { commander, lireDirect } from './pilotage.js';
import { entreeIntacte, rendreLaMain } from './rangement.js';
import { reunirNotes } from './reunir.js';

// Celle d'un compte rendu : les notes doivent pouvoir en devenir un.
export const NOTES_MAX = COMPTE_RENDU_MAX;

export type Volet = {
  id: string;
  titre: string;
  client: string | null;
  motif: string | null;
  debut: string;
  fin: string;
  lien: string | null;
  aborder: { id: string; texte: string; fait: boolean }[];
  notes: string;
  // L'invitation a demandé l'accord pour l'enregistrement.
  accord: boolean;
  compteRendu: boolean;
};

const duRdv = (eventId: string) =>
  and(eq(rendezVous.instanceId, currentInstance), eq(rendezVous.eventId, eventId));
const gardeDe = async (tx: Tx, eventId: string) =>
  (await tx.select().from(rendezVous).where(duRdv(eventId)))[0] ?? null;

// L'affaire reliée au rendez-vous, sinon celle qui est ouverte chez le client.
async function affaireDe(tx: Tx, { liens }: FicheEvenement): Promise<string | null> {
  const reliee = liens.affaires[0];
  if (reliee) return reliee.id;
  const [contact, entreprise] = [liens.contacts[0], liens.entreprises[0]];
  if (!contact && !entreprise) return null;
  const ouvertes = await tx
    .select({
      id: opportunites.id,
      contactId: opportunites.contactId,
      entrepriseId: opportunites.entrepriseId,
    })
    .from(opportunites)
    .where(and(eq(opportunites.instanceId, currentInstance), isNull(opportunites.clos)));
  const trouvee =
    (contact && ouvertes.find((o) => o.contactId === contact.id)) ??
    (entreprise && ouvertes.find((o) => o.entrepriseId === entreprise.id));
  return trouvee?.id ?? null;
}

export async function lireVolet(
  tx: Tx,
  instance: Instance,
  eventId: string,
  prenom: string,
): Promise<Volet | null> {
  const lue = await lireFicheDuRdv(tx, instance, eventId, prenom);
  if (!lue) return null;
  const { fiche } = lue;
  const garde = await gardeDe(tx, eventId);
  const affaire = await affaireDe(tx, fiche);
  const points = affaire ? await aCreuser(tx, instance, affaire) : [];
  return {
    id: eventId,
    titre: fiche.titre,
    client: fiche.client?.nom ?? null,
    motif: fiche.motif,
    debut: fiche.debut,
    fin: fiche.fin,
    lien: fiche.lienVisio,
    aborder: points.map((p) => ({
      id: p.id,
      texte: p.question ?? p.critere,
      fait: garde?.points.includes(p.id) ?? false,
    })),
    notes: garde?.notes ?? '',
    accord: garde?.accordDemande ?? false,
    compteRendu: garde?.compteRendu != null,
  };
}

// Rend les notes telles qu'elles sont gardées. `connues` : ce que l'écran savait du serveur ; le
// texte arrivé d'un autre appareil entre-temps s'ajoute au sien au lieu de disparaître.
export async function noterVisio(
  tx: Tx,
  eventId: string,
  {
    notes: ecrites,
    points,
    connues,
  }: {
    notes?: string | undefined;
    points?: string[] | undefined;
    connues?: string[] | undefined;
  },
): Promise<string> {
  const id = await assurerRdv(tx, eventId);
  const [avant] = await tx.select().from(rendezVous).where(duRdv(eventId)).for('update');
  const gardees = avant?.notes ?? '';
  const notes =
    ecrites === undefined || !connues ? ecrites : reunirNotes(connues, gardees, ecrites);
  await tx
    .update(rendezVous)
    .set({
      ...(notes === undefined ? {} : { notes: notes || null }),
      ...(points === undefined ? {} : { points }),
      updatedAt: new Date(),
    })
    .where(and(eq(rendezVous.instanceId, currentInstance), eq(rendezVous.id, id)));
  if (notes === undefined) return gardees;
  await tx
    .update(sujets)
    .set({ brouillon: notes || null, updatedAt: new Date() })
    .where(entreeIntacte(eventId, gardees));
  return notes;
}

export type Sortie = {
  aRediger: boolean;
  // `continue` : Autis ne se pilote pas d'ici, Marc doit l'arrêter lui-même.
  enregistrement: 'arrete' | 'continue' | null;
  // Claude écrira le compte rendu de cet enregistrement.
  redige: boolean;
};

// Marc a quitté la visio. Sans enregistrement, personne n'écrira le compte rendu à sa place.
export async function quitterVisio(
  tx: Tx,
  instance: Instance,
  eventId: string,
  prenom: string,
): Promise<Sortie | null> {
  const lue = await lireFicheDuRdv(tx, instance, eventId, prenom);
  if (!lue) return null;
  const direct = await lireDirect(tx, eventId);
  if (direct?.statut === 'en_cours') {
    const arrete = direct.pilotable || direct.commande === 'arreter';
    if (direct.pilotable) await commander(tx, eventId, 'arreter');
    return {
      aRediger: false,
      enregistrement: arrete ? 'arrete' : 'continue',
      redige: direct.redige,
    };
  }
  const aRediger = await rendreLaMain(
    tx,
    instance,
    eventId,
    prenom,
    'Visio sans enregistrement : le compte rendu reste à écrire.',
  );
  return { aRediger: aRediger === true, enregistrement: null, redige: false };
}

export async function revenirEnVisio(tx: Tx, eventId: string): Promise<void> {
  const garde = await gardeDe(tx, eventId);
  await tx.delete(sujets).where(entreeIntacte(eventId, garde?.notes ?? null));
}
