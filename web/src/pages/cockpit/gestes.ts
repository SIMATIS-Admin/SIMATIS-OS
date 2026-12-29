// « Fait » et « Reporter », avec de quoi revenir en arrière : les mêmes dans Mon activité et chez un
// client.
import {
  marquerSujetTraite,
  marquerTacheFaite,
  remettreSujet,
  updateTache,
  type CandidatCockpit,
  type DateDAvant,
} from '../../api.js';
import { simulee, verifier } from './outils.js';
import type { Message } from './useJour.js';

// Chaque tâche ou sujet se coche dans son propre espace.
export const cocher = async (
  { genre, sourceId, espace }: CandidatCockpit,
  fait: boolean,
): Promise<unknown> => {
  if (genre === 'sujet')
    return fait ? marquerSujetTraite(espace, sourceId) : remettreSujet(espace, sourceId);
  if (fait) return marquerTacheFaite(espace, sourceId);
  return verifier(await updateTache(espace, sourceId, { fait: false }));
};

// En simulation, la tâche est bien faite dans l'OS, mais HubSpot la garde ouverte. La rouvrir
// passerait par HubSpot, donc serait refusé : pas d'« Annuler ».
export const direFait = (
  { titre }: CandidatCockpit,
  reponse: unknown,
  annuler: () => Promise<unknown>,
): Message =>
  simulee(reponse)
    ? { texte: `Terminé dans l'OS seulement, HubSpot n'a pas été modifié : ${titre}` }
    : { texte: `Terminé : ${titre}`, annuler };

export const tachesDe = (cartes: CandidatCockpit[]) => cartes.filter((c) => c.genre === 'tache');

// Une tâche candidate est échue : elle a toujours une date à rendre.
export const datesDAvant = (taches: CandidatCockpit[]): (DateDAvant & { echeance: string })[] =>
  taches.flatMap((c) =>
    c.echeance
      ? [
          {
            slug: c.espace,
            id: c.sourceId,
            echeance: c.echeance,
            choisie: c.echeanceChoisie ?? false,
          },
        ]
      : [],
  );

export const direReport = (
  taches: CandidatCockpit[],
  quand: string,
  annuler: () => Promise<unknown>,
): Message => ({
  texte:
    taches.length === 1
      ? `Reporté ${quand} : ${taches[0]?.titre}`
      : `${taches.length} tâches reportées ${quand}`,
  annuler,
  lot: taches.length > 1,
});
