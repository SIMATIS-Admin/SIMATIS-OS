import { and, desc, eq } from 'drizzle-orm';
import { rendezVous } from '../crm/schema.js';
import type { Tx } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { assemblerTranscript, lireSession } from './enregistrement.js';
import { enregistrementsVisio, type CommandeAutis, type StatutEnregistrement } from './schema.js';

// Pause et arrêt passent par l'OS, et Autis les relève toutes les deux secondes. Par une adresse
// `visio-simatis://`, le navigateur demanderait confirmation à chaque clic (l'OS est servi sans
// https), Autis passerait devant la visio, et rien ne marcherait depuis le téléphone.
const SIGNE_MAX_MS = 15_000;

export type Direct = {
  id: string;
  statut: StatutEnregistrement;
  enPause: boolean;
  pilotable: boolean;
  // Demandée, pas encore suivie d'effet.
  commande: CommandeAutis | null;
  secondes: number;
  texte: string | null;
};

const estLa = (id: string) =>
  and(eq(enregistrementsVisio.instanceId, currentInstance), eq(enregistrementsVisio.id, id));

// Le dernier enregistrement du rendez-vous.
export async function lireDirect(tx: Tx, eventId: string): Promise<Direct | null> {
  const [dernier] = await tx
    .select({ id: enregistrementsVisio.id })
    .from(enregistrementsVisio)
    .innerJoin(rendezVous, eq(rendezVous.id, enregistrementsVisio.rendezVousId))
    .where(
      and(eq(enregistrementsVisio.instanceId, currentInstance), eq(rendezVous.eventId, eventId)),
    )
    .orderBy(desc(enregistrementsVisio.debutAt))
    .limit(1);
  const s = dernier && (await lireSession(tx, dernier.id));
  if (!s) return null;
  const tourne = s.statut === 'en_cours';
  return {
    id: s.id,
    statut: s.statut,
    enPause: tourne && s.enPause,
    pilotable: tourne && s.signeAt !== null && Date.now() - s.signeAt.getTime() < SIGNE_MAX_MS,
    commande: tourne ? s.commande : null,
    secondes:
      s.secondes ??
      Math.max(0, Math.round(((s.finAt?.getTime() ?? Date.now()) - s.debutAt.getTime()) / 1000)),
    texte: s.transcript ?? (assemblerTranscript(s.morceaux) || null),
  };
}

export async function commander(
  tx: Tx,
  eventId: string,
  commande: CommandeAutis,
): Promise<Direct | null> {
  const direct = await lireDirect(tx, eventId);
  if (direct?.statut !== 'en_cours') return direct;
  await tx.update(enregistrementsVisio).set({ commande }).where(estLa(direct.id));
  return { ...direct, commande };
}

// Autis dit où il en est, et repart avec ce qu'on attend de lui.
export async function recevoirSigne(
  tx: Tx,
  id: string,
  { enPause, secondes }: { enPause: boolean; secondes: number },
): Promise<{ statut: StatutEnregistrement; commande: CommandeAutis | null } | null> {
  const [s] = await tx.select().from(enregistrementsVisio).where(estLa(id)).for('update');
  if (!s) return null;
  if (s.statut !== 'en_cours') return { statut: s.statut, commande: null };
  const suivie = s.commande === (enPause ? 'pause' : 'reprendre');
  const commande = suivie ? null : s.commande;
  await tx
    .update(enregistrementsVisio)
    .set({ enPause, secondes, commande, signeAt: new Date() })
    .where(estLa(id));
  return { statut: s.statut, commande };
}
