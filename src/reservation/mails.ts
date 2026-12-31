import { GesteImpossible } from '../agenda/types.js';
import type { Tx } from '../db.js';
import { bouton, echapper, prenomDe, salutation } from '../mail/gabarit.js';
import { creerRedaction, demanderEnvoi, modifierRedaction } from '../messages/redaction.js';
import { DEMANDER_RDV } from '../site/accuse.js';
import { debutDe, dire, REGLES, type DemandeRdv } from './demande.js';

const bonjour = (d: DemandeRdv) => {
  const prenom = prenomDe(d.nom);
  return prenom ? `Bonjour ${prenom},` : 'Bonjour,';
};

// Le lien de la visio, la date et la signature sont ajoutés par l'invitation.
export const mailConfirme = (d: DemandeRdv): { objet: string; texte: string } => ({
  objet: `Notre visio du ${dire(debutDe(d))}`,
  texte: [
    bonjour(d),
    `Votre rendez-vous est confirmé : ${dire(debutDe(d))}, ${REGLES.dureeMin} minutes en visio.`,
    'Si cette heure ne vous convient plus, répondez à ce mail.',
    'Bien à vous,',
  ].join('\n\n'),
});

export const mailHeurePrise = (d: DemandeRdv): { objet: string; corps: string } => ({
  objet: 'Votre rendez-vous : une autre heure à choisir',
  corps: [
    `<p>${salutation(d.nom)}</p>`,
    `<p>L’heure que vous avez choisie, ${echapper(dire(debutDe(d)))}, vient d’être prise. Je vous prie de m’en excuser.</p>`,
    '<p>Vous pouvez en choisir une autre en ligne, ou me répondre avec vos disponibilités.</p>',
    bouton('Choisir une autre heure', DEMANDER_RDV),
    '<p>Bien à vous,</p>',
  ].join(''),
});

// Par la file de l'OS : le mail ne part que si tout le reste est enregistré, et se retrouve dans Mails.
export async function envoyer(
  tx: Tx,
  { nom, email }: DemandeRdv,
  { objet, corps }: { objet: string; corps: string },
): Promise<void> {
  const mail = await creerRedaction(tx, { mode: 'nouveau' });
  if (!mail)
    throw new GesteImpossible('Aucune boîte mail n’est branchée. Voyez Paramètres > Connexions.');
  await modifierRedaction(tx, mail.id, { a: [{ adresse: email, nom }], objet, corps });
  const parti = await demanderEnvoi(tx, mail.id, { malgre: true });
  if (!parti || typeof parti === 'string' || 'aConfirmer' in parti)
    throw new GesteImpossible('Le mail n’a pas pu être préparé.');
  if ('refus' in parti) throw new GesteImpossible(parti.refus);
}
