import { and, eq, gt, isNull, sql } from 'drizzle-orm';
import type { Tx } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { connexions } from '../connexions/schema.js';
import { instances } from '../instances/schema.js';
import { logEvent } from '../journal/service.js';
import { lireFiches } from './crm-profil.js';
import {
  invitationsPartenaires,
  OBJETS_CRM,
  partenaires,
  VOIT_DEFAUT,
  type ModeConnexion,
  type ObjetCrm,
  type Partenaire,
} from './schema.js';

// Rules of the « client » connection: the CRM of a client the pilot works for, reached only
// through the relay. The refusals say why, in words the pilot can act on.
export class CheminRefuse extends Error {}

// One path per instance: a client connection excludes any other CRM and any partner, and the
// other way round. The lock serialises two invitations made at the same time on one instance.
export async function verifierChemin(tx: Tx, mode: ModeConnexion): Promise<void> {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtext('chemin:' || (${currentInstance})::text))`,
  );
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

export type EtapeRecue = {
  id: string;
  libelle: string;
  ordre: number;
  clos: boolean;
  gagne: boolean;
  probabilite?: number | null;
};

// The client's stages replace those of the instance (same place as the stages kept after a
// HubSpot detachment). An empty list is ignored: it would drop the instance back on the defaults.
export async function appliquerEtapesClient(tx: Tx, etapes: EtapeRecue[]): Promise<boolean> {
  if (!etapes.length) return false;
  const [instance] = await tx
    .select({ config: instances.config })
    .from(instances)
    .where(eq(instances.id, currentInstance));
  if (!instance) return false;
  await tx
    .update(instances)
    .set({
      config: {
        ...instance.config,
        pipeline: {
          etapes: etapes.map((e) => ({
            id: e.id,
            label: e.libelle,
            ordre: e.ordre,
            clos: e.clos,
            gagne: e.gagne,
            probabilite: e.probabilite ?? null,
          })),
        },
      },
      updatedAt: new Date(),
    })
    .where(eq(instances.id, currentInstance));
  await logEvent(tx, {
    acteur: 'relais',
    action: `Étapes du pipeline reprises du CRM du client (${etapes.length})`,
  });
  return true;
}

// A client connection holds back what the instance already contains until the pilot agrees:
// the records the client sent do not count, only those that were here first.
export const attendLAccord = (p: Partenaire) =>
  p.mode === 'client' && !p.instantaneAt && !p.envoiConfirmeAt;

export async function fichesLocales(
  tx: Tx,
  p: Pick<Partenaire, 'voit'>,
): Promise<Partial<Record<ObjetCrm, number>>> {
  const nombres: Partial<Record<ObjetCrm, number>> = {};
  for (const objet of OBJETS_CRM) {
    if (!p.voit.objets.includes(objet)) continue;
    const propres = (await lireFiches(tx, objet, VOIT_DEFAUT)).filter(
      (f) => !f.source.startsWith('partenaire:'),
    );
    if (propres.length) nombres[objet] = propres.length;
  }
  return nombres;
}

export class ConfirmationRefusee extends Error {}

export async function confirmerEnvoi(tx: Tx, partenaireId: string, par: string): Promise<void> {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtext('chemin:' || (${currentInstance})::text))`,
  );
  const [p] = await tx
    .select()
    .from(partenaires)
    .where(and(eq(partenaires.instanceId, currentInstance), eq(partenaires.id, partenaireId)));
  if (!p || p.mode !== 'client') {
    throw new ConfirmationRefusee('Seule une connexion client demande cet accord.');
  }
  if (p.envoiConfirmeAt || p.instantaneAt) {
    throw new ConfirmationRefusee('L’envoi est déjà confirmé.');
  }
  await tx
    .update(partenaires)
    .set({ envoiConfirmeAt: new Date(), passeCompleteAt: null, updatedAt: new Date() })
    .where(and(eq(partenaires.instanceId, currentInstance), eq(partenaires.id, p.id)));
  await logEvent(tx, {
    acteur: par,
    action: `Envoi des fiches de l’instance au CRM du client confirmé (${p.nom})`,
    niveau: 'L2',
  });
}
