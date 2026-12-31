import { z } from 'zod';
import { registerPropositionType } from '../propositions/registry.js';
import { demandeRdv } from './demande.js';
import { raisonDe } from './erreurs.js';
import { A_CONFIRMER } from './heures.js';
import { proposer, traiterDemande } from './traiter.js';

// Une réservation du site qui a paru suspecte : Marc confirme ou écarte.
export const reservationAConfirmer = demandeRdv
  .extend({
    // Celui de l'entrée de l'Inbox, puis celui du rendez-vous.
    titre: z.string().max(500),
    titreRdv: z.string().max(400),
    raisons: z.array(z.string()),
  })
  .strict();

registerPropositionType({
  type: A_CONFIRMER,
  action: 'rdv',
  schema: reservationAConfirmer,
  apply: async (tx, { titreRdv, ...contenu }, { instance, deps }) => {
    const d = demandeRdv.parse(contenu);
    try {
      const suite = await tx.transaction((sp) =>
        traiterDemande(sp, instance, deps, d, { titreRdv, validee: true }),
      );
      return { suite };
    } catch (erreur) {
      // Le site a déjà effacé la demande, et une proposition ne se décide qu'une fois : sans une
      // nouvelle, elle serait perdue.
      const raison = raisonDe(erreur);
      await proposer(tx, instance, deps, {
        ...d,
        titreRdv,
        raisons: [`déjà validée, mais l’OS n’a pas pu l’écrire : ${raison}`],
      });
      return { suite: 'a_reessayer', raison };
    }
  },
});
