import { and, eq, isNull, sql } from 'drizzle-orm';
import { lireFicheDuRdv, type FicheEvenement } from '../agenda/ecran.js';
import { aCreuser, assurerRdv } from '../conversion/rdv.js';
import { opportunites, rendezVous } from '../crm/schema.js';
import type { Tx } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { deposerSujet } from '../inbox/depot.js';
import { sujets } from '../inbox/schema.js';
import type { Instance } from '../instances/schema.js';
import { commander, lireDirect } from './pilotage.js';
import { enregistrementsVisio } from './schema.js';

// Celle d'un compte rendu : les notes doivent pouvoir en devenir un.
export const NOTES_MAX = 10_000;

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

// L'entrée que l'OS a posée pour ce rendez-vous, tant que personne n'y a touché.
const entreeIntacte = (eventId: string, notes: string | null) =>
  and(
    eq(sujets.instanceId, currentInstance),
    eq(sujets.source, 'routine'),
    eq(sujets.sourceId, cleDe(eventId)),
    eq(sujets.statut, 'a_traiter'),
    isNull(sujets.compteRenduPrepare),
    sql`coalesce(${sujets.brouillon}, '') = ${notes ?? ''}`,
  );
// La clé de la routine de l'Inbox : une réunion n'a qu'une entrée, quel que soit le premier arrivé.
const cleDe = (eventId: string) => `agenda:${eventId}`;

export async function noterVisio(
  tx: Tx,
  eventId: string,
  { notes, points }: { notes?: string | undefined; points?: string[] | undefined },
): Promise<void> {
  const id = await assurerRdv(tx, eventId);
  const avant = await gardeDe(tx, eventId);
  await tx
    .update(rendezVous)
    .set({
      ...(notes === undefined ? {} : { notes: notes || null }),
      ...(points === undefined ? {} : { points }),
      updatedAt: new Date(),
    })
    .where(and(eq(rendezVous.instanceId, currentInstance), eq(rendezVous.id, id)));
  if (notes === undefined) return;
  await tx
    .update(sujets)
    .set({ brouillon: notes || null, updatedAt: new Date() })
    .where(entreeIntacte(eventId, avant?.notes ?? null));
}

export type Sortie = {
  aRediger: boolean;
  // `continue` : Autis ne se pilote pas d'ici, Marc doit l'arrêter lui-même.
  enregistrement: 'arrete' | 'continue' | null;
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
    if (direct.pilotable) await commander(tx, eventId, 'arreter');
    return { aRediger: false, enregistrement: direct.pilotable ? 'arrete' : 'continue' };
  }
  const { client, motif, titre, liens } = lue.fiche;
  const garde = await gardeDe(tx, eventId);
  const [enregistre] = garde
    ? await tx
        .select({ id: enregistrementsVisio.id })
        .from(enregistrementsVisio)
        .where(
          and(
            eq(enregistrementsVisio.instanceId, currentInstance),
            eq(enregistrementsVisio.rendezVousId, garde.id),
          ),
        )
        .limit(1)
    : [];
  const avecQuelquUn = liens.contacts.length + liens.entreprises.length + liens.affaires.length > 0;
  if (enregistre || garde?.compteRendu != null || (!avecQuelquUn && !garde?.notes))
    return { aRediger: false, enregistrement: null };
  await assurerRdv(tx, eventId);
  const nom = client ? [client.nom, motif].filter(Boolean).join(', ') : titre;
  const depot = await deposerSujet(tx, {
    type: 'compte_rendu',
    titre: `Compte rendu : ${nom}`.slice(0, 300),
    resume: 'Visio sans enregistrement : le compte rendu reste à écrire.',
    origine: 'os',
    source: 'routine',
    sourceId: cleDe(eventId),
    contactId: liens.contacts[0]?.id ?? null,
    entrepriseId: liens.entreprises[0]?.id ?? null,
  });
  await tx
    .update(sujets)
    .set({ brouillon: garde?.notes ?? null, updatedAt: new Date() })
    .where(and(entreeIntacte(eventId, null), eq(sujets.id, depot.id)));
  const [entree] = await tx
    .select({ statut: sujets.statut })
    .from(sujets)
    .where(and(eq(sujets.instanceId, currentInstance), eq(sujets.id, depot.id)));
  return { aRediger: entree?.statut === 'a_traiter', enregistrement: null };
}

export async function revenirEnVisio(tx: Tx, eventId: string): Promise<void> {
  const garde = await gardeDe(tx, eventId);
  await tx.delete(sujets).where(entreeIntacte(eventId, garde?.notes ?? null));
}
