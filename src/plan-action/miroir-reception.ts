import { and, eq } from 'drizzle-orm';
import type { Enveloppe, Message } from 'os-agents-relay';
import type { Tx } from '../db.js';
import type { Instance } from '../instances/schema.js';
import { logEvent } from '../journal/service.js';
import type { Partenaire } from '../partenaires/schema.js';
import { lireRetourRecu } from './miroir.js';
import { appliquerRetour, type Retour } from './partage-retours.js';
import { planAccesExternes } from './schema.js';
import { planActionActif } from './service.js';

// Un message du profil plan/1 reçu par le relais : le retour d'une personne du client. Les mêmes règles
// que pour le site s'appliquent (droits, doublons, décision de Marc dans l'Inbox) ; ce qui ne se
// rattache à aucun accès est journalisé et laissé de côté, sans jamais bloquer la relève.
export async function recevoirRetourPlan(
  tx: Tx,
  instance: Instance,
  env: Enveloppe,
  liaison: Partenaire | undefined,
  realWrites: boolean,
): Promise<void> {
  const ignorer = (raison: string) =>
    logEvent(tx, {
      acteur: 'relais',
      action: `Message du plan ignoré : ${raison}`,
      details: { enveloppe: env.id },
    });
  if (!liaison || liaison.statut !== 'active' || liaison.mode !== 'client') {
    return ignorer('connexion inconnue, coupée ou qui n’est pas celle du client');
  }
  if (!planActionActif(instance)) return ignorer('le module Plan d’action est éteint');
  const lu = lireRetourRecu(env.corps as Message);
  if (!lu.ok) return ignorer(lu.raison);

  const r = lu.retour;
  const [acces] = await tx
    .select()
    .from(planAccesExternes)
    .where(
      and(
        eq(planAccesExternes.instanceId, instance.id),
        eq(planAccesExternes.partenaireId, liaison.id),
        eq(planAccesExternes.refClient, r.personne),
        eq(planAccesExternes.planId, r.planId),
      ),
    );
  if (!acces) return ignorer('personne ou plan inconnu');

  // Le retour du relais prend la forme de celui du site : la personne est déjà retrouvée, on y met
  // l'accès, et l'identifiant du client sert de clé de déduplication.
  const retour: Retour = { ...r, accesId: acces.id };
  const verdict = await appliquerRetour(tx, instance, acces, retour, new Date(), realWrites);
  if (verdict) {
    await logEvent(tx, {
      acteur: 'relais',
      action: `Retour du plan reçu (${r.type}) : ${verdict.resultat}`,
      details: { enveloppe: env.id, acces: acces.id },
    });
  }
}
