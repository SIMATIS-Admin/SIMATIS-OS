import { and, eq, inArray, isNotNull, or } from 'drizzle-orm';
import { rendezVous } from '../crm/schema.js';
import type { Tx } from '../db.js';
import { currentInstance } from '../db/columns.js';
import type { RendezVousPasse } from './lecture.js';

// Un rendez-vous est clos dans l'OS quand le pilote l'a écarté de l'agenda (« pas un RDV ») ou que
// son compte rendu y est déjà enregistré : l'Inbox ne doit plus jamais demander de le rédiger.
export async function evenementsClos(tx: Tx, eventIds: string[]): Promise<Set<string>> {
  if (eventIds.length === 0) return new Set();
  const lignes = await tx
    .select({ eventId: rendezVous.eventId })
    .from(rendezVous)
    .where(
      and(
        eq(rendezVous.instanceId, currentInstance),
        inArray(rendezVous.eventId, eventIds),
        or(eq(rendezVous.statut, 'ignore'), isNotNull(rendezVous.compteRendu)),
      ),
    );
  return new Set(lignes.map((l) => l.eventId));
}

// Ceux dont le compte rendu est écrit : ils ne se demandent plus, dans aucun espace.
export async function evenementsRediges(tx: Tx, eventIds: string[]): Promise<Set<string>> {
  if (eventIds.length === 0) return new Set();
  const lignes = await tx
    .select({ eventId: rendezVous.eventId })
    .from(rendezVous)
    .where(
      and(
        eq(rendezVous.instanceId, currentInstance),
        inArray(rendezVous.eventId, eventIds),
        isNotNull(rendezVous.compteRendu),
      ),
    );
  return new Set(lignes.map((l) => l.eventId));
}

// Ceux que le pilote a écartés lui-même, et non le tri automatique : ils le sont dans tous ses espaces.
export async function evenementsEcartes(tx: Tx, eventIds: string[]): Promise<Set<string>> {
  if (eventIds.length === 0) return new Set();
  const lignes = await tx
    .select({ eventId: rendezVous.eventId })
    .from(rendezVous)
    .where(
      and(
        eq(rendezVous.instanceId, currentInstance),
        inArray(rendezVous.eventId, eventIds),
        eq(rendezVous.statut, 'ignore'),
        eq(rendezVous.tri, 'manuel'),
      ),
    );
  return new Set(lignes.map((l) => l.eventId));
}

export async function sansRendezVousClos(
  tx: Tx,
  rdvs: RendezVousPasse[],
): Promise<RendezVousPasse[]> {
  const clos = await evenementsClos(
    tx,
    rdvs.map((r) => r.eventId),
  );
  return rdvs.filter((r) => !clos.has(r.eventId));
}

// Les créneaux (plus de 2 h) ou les séries que le pilote a lui-même définis comme rendez-vous, parmi ces
// événements : ils se traitent comme les autres rendez-vous (liste, compte rendu à rédiger).
export async function creneauxDefinisRdv(tx: Tx, eventIds: string[]): Promise<Set<string>> {
  if (eventIds.length === 0) return new Set();
  const lignes = await tx
    .select({ eventId: rendezVous.eventId })
    .from(rendezVous)
    .where(
      and(
        eq(rendezVous.instanceId, currentInstance),
        inArray(rendezVous.eventId, eventIds),
        eq(rendezVous.statut, 'rdv'),
        eq(rendezVous.tri, 'manuel'),
      ),
    );
  return new Set(lignes.map((l) => l.eventId));
}
