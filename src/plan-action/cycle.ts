import type { NaturePlan } from './schema.js';

type Statut = 'brouillon' | 'valide' | 'envoye' | 'actif' | 'clos';

// Le cycle de vie du plan (spec) : le commercial s'envoie et se fige ; le formel se valide puis se suit.
// On peut revenir de « validé » à « brouillon » tant que rien n'est figé.
const SUITES: Record<NaturePlan, Record<Statut, Statut[]>> = {
  commercial: {
    brouillon: ['valide'],
    valide: ['brouillon', 'envoye'],
    envoye: [],
    actif: [],
    clos: [],
  },
  formel: {
    brouillon: ['valide'],
    valide: ['brouillon', 'actif'],
    envoye: [],
    actif: ['clos'],
    clos: [],
  },
};

export const MESSAGE_FIGE = 'Le plan commercial est envoyé : ce qui a été vendu ne change plus.';

export const transitionPermise = (nature: NaturePlan, de: Statut, vers: Statut): boolean =>
  de === vers || SUITES[nature][de].includes(vers);

// Le statut qui fige le plan dans une version : l'envoi pour le commercial, la validation pour le formel.
export const statutQuiFige = (nature: NaturePlan): Statut =>
  nature === 'commercial' ? 'envoye' : 'valide';

export const estFige = (plan: { nature: NaturePlan; statut: Statut }): boolean =>
  plan.nature === 'commercial' && plan.statut === 'envoye';

export function messageTransition(nature: NaturePlan, de: Statut, vers: Statut): string {
  if (nature === 'commercial' && de === 'brouillon' && vers === 'envoye')
    return 'Un plan commercial se valide avant d’être envoyé.';
  if (nature === 'commercial' && (vers === 'actif' || vers === 'clos'))
    return 'Un plan commercial n’est ni actif ni clos : il est envoyé avec l’offre.';
  if (nature === 'formel' && vers === 'envoye')
    return 'Seul un plan commercial s’envoie avec l’offre.';
  return `Ce plan ne peut pas passer de « ${de} » à « ${vers} ».`;
}
