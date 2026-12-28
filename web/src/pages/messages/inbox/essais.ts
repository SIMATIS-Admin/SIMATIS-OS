import type { SujetVue } from '../../../api.js';

let n = 0;
// Une entrée fictive pour les tests ; seul ce qui compte pour le test est à dire.
export function entree(x: Partial<SujetVue> = {}): SujetVue {
  n += 1;
  return {
    id: `e${n}`,
    type: 'autre',
    titre: `Entrée fictive ${n}`,
    resume: 'Quelques mots fictifs.',
    contenu: null,
    origine: 'os',
    messageALire: false,
    lien: null,
    echeance: null,
    priorite: 3,
    statut: 'a_traiter',
    tacheId: null,
    createdAt: '2027-01-05T08:00:00.000Z',
    recuLe: '2027-01-05T08:00:00.000Z',
    traiteAt: null,
    traitePar: null,
    issue: null,
    lot: null,
    suivi: false,
    jamaisOuverte: false,
    revientLe: null,
    brouillon: null,
    reponseCopieeLe: null,
    fil: null,
    tri: null,
    contact: null,
    entreprise: null,
    instance: { slug: 'simatis', nom: 'Mon activité', couleur: null },
    proposition: null,
    livreBlanc: null,
    partage: null,
    reponsePreparee: null,
    compteRenduPrepare: null,
    reunion: null,
    ...x,
  };
}
