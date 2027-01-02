import type { Tx } from '../db.js';
import { actualiserLinkedin, JOURS_LINKEDIN } from '../inbox/linkedin.js';
import type { Instance } from '../instances/schema.js';
import { reconnaitreReponses } from '../prospection/reponses.js';
import { notificationsLinkedin } from './linkedin.js';
import { copieUtilisable } from './messagerie.js';

// Ce que les mails tout juste copiés changent ailleurs dans l'OS. Avant la fin de la première copie,
// les passages de 9 h et 14 h lisent encore LinkedIn chez le fournisseur.
export async function suivreArrivees(tx: Tx, instance: Instance): Promise<void> {
  const boite = await copieUtilisable(tx);
  if (!boite) return;
  // Le compte LinkedIn est celui du pilote, jamais celui d'un client.
  if (instance.type === 'propre')
    await actualiserLinkedin(tx, () => notificationsLinkedin(tx, JOURS_LINKEDIN));
  await reconnaitreReponses(tx, boite);
}
