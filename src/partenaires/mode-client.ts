import { and, eq, gt, isNull, sql } from 'drizzle-orm';
import type { Tx } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { connexions } from '../connexions/schema.js';
import { invitationsPartenaires, partenaires, type ModeConnexion } from './schema.js';

// Rules of the « client » connection: the CRM of a client the pilot works for, reached only
// through the relay. The refusals say why, in words the pilot can act on.
export class CheminRefuse extends Error {}

// One path per instance: a client connection excludes any other CRM and any partner, and the
// other way round. The lock serialises two invitations made at the same time on one instance.
export async function verifierChemin(tx: Tx, mode: ModeConnexion): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'chemin:' + currentInstance}))`);
  const actifs = await tx
    .select({ mode: partenaires.mode })
    .from(partenaires)
    .where(and(eq(partenaires.instanceId, currentInstance), eq(partenaires.statut, 'active')));
  const attente = await tx
    .select({ mode: invitationsPartenaires.mode })
    .from(invitationsPartenaires)
    .where(
      and(
        eq(invitationsPartenaires.instanceId, currentInstance),
        isNull(invitationsPartenaires.accepteeAt),
        gt(invitationsPartenaires.expireAt, new Date()),
      ),
    );

  if (mode === 'client') {
    const [crm] = await tx
      .select({ id: connexions.id })
      .from(connexions)
      .where(and(eq(connexions.instanceId, currentInstance), eq(connexions.kind, 'crm')));
    if (crm) {
      throw new CheminRefuse(
        'Cette instance a déjà un CRM branché : le CRM du client doit être son seul CRM.',
      );
    }
    if (actifs.some((p) => p.mode === 'client')) {
      throw new CheminRefuse('Cette instance est déjà reliée au CRM de son client.');
    }
    if (actifs.length) {
      throw new CheminRefuse(
        'Un partenaire est déjà connecté à cette instance : coupez-le avant de relier le CRM du client.',
      );
    }
    if (attente.length) {
      throw new CheminRefuse(
        'Une invitation est déjà en attente : attendez qu’elle soit acceptée ou qu’elle expire.',
      );
    }
    return;
  }
  if (actifs.some((p) => p.mode === 'client') || attente.some((i) => i.mode === 'client')) {
    throw new CheminRefuse(
      'Cette instance est reliée au CRM de son client : aucun autre partenaire ne peut s’y connecter.',
    );
  }
}
