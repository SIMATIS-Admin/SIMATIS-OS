import type { PlanComplet } from '../../api.js';

// Un petit plan fictif pour les tests de l'écran : 1 chantier, 2 actions et 1 sous-action.
export const planFictif = (): PlanComplet => ({
  plan: {
    id: 'p1',
    nature: 'formel',
    entrepriseId: null,
    titre: 'Plan fictif',
    statut: 'brouillon',
    originePlanId: null,
    brouillon: null,
    conversation: null,
    demarrage: '2027-01-04',
    createdAt: '2026-12-01T10:00:00Z',
    updatedAt: '2026-12-10T10:00:00Z',
    sourceType: 'autre',
    sourceRef: null,
    demarrageConfirme: false,
    notePrivee: null,
  },
  phases: [{ id: 'ph1', libelle: 'Semestre 1', debut: '2027-01-04', fin: '2027-06-30' }],
  acteurs: [
    {
      id: 'u1',
      camp: 'simatis',
      contactId: null,
      libelle: 'Consultant SIMATIS',
      domaine: null,
      profil: null,
    },
    {
      id: 'u2',
      camp: 'client',
      contactId: null,
      libelle: 'Dirigeant Fictif',
      domaine: null,
      profil: 'dirigeant',
    },
  ],
  chantiers: [{ id: 'c1', numero: 1, titre: 'Chantier fictif', priorite: null, couleur: null }],
  actions: [
    {
      id: 'a1',
      chantierId: 'c1',
      parentId: null,
      ref: '1.1',
      titre: 'Première action',
      livrable: null,
      debut: '2027-01-04',
      fin: '2027-02-26',
      continue: false,
      statut: 'en_cours',
      avancement: null,
      notePrivee: null,
    },
    {
      id: 'a2',
      chantierId: 'c1',
      parentId: 'a1',
      ref: '1.1.1',
      titre: 'Sous-action fictive',
      livrable: null,
      debut: null,
      fin: null,
      continue: false,
      statut: 'a_venir',
      avancement: null,
      notePrivee: null,
    },
    {
      id: 'a3',
      chantierId: 'c1',
      parentId: null,
      ref: '1.2',
      titre: 'Seconde action',
      livrable: null,
      debut: null,
      fin: null,
      continue: false,
      statut: 'a_venir',
      avancement: null,
      notePrivee: null,
    },
  ],
  responsabilites: [{ id: 'r1', actionId: 'a1', acteurId: 'u1', role: 'R', du: null, au: null }],
  jalons: [
    {
      id: 'j1',
      date: '2027-03-31',
      libelle: 'Revue fictive',
      type: 'revue',
      actionId: null,
      atteintLe: null,
    },
  ],
});

// Le plan fictif du Gantt : un chantier, une action au relais (R consultant jusqu'au 31/01, puis R
// dirigeant), une sous-action faite, une action sans date, un rituel continu, une action en retard
// et un jalon. « Aujourd'hui » vaut 2027-01-20 dans les tests.
export const AUJOURDHUI_FICTIF = '2027-01-20';
export const planGantt = (): PlanComplet => {
  const base = planFictif();
  const action = (extra: Partial<PlanComplet['actions'][number]>) => ({
    ...base.actions[0]!,
    parentId: null,
    livrable: null,
    notePrivee: null,
    avancement: null,
    continue: false,
    ...extra,
  });
  return {
    ...base,
    plan: { ...base.plan, demarrage: '2027-01-04', notePrivee: 'NOTE PRIVEE DU PLAN' },
    acteurs: [
      ...base.acteurs,
      {
        id: 'u3',
        camp: 'tiers',
        contactId: null,
        libelle: 'Prestataire fictif',
        domaine: null,
        profil: null,
      },
    ],
    actions: [
      action({
        id: 'a1',
        ref: '1.1',
        titre: 'Première action',
        debut: '2027-01-04',
        fin: '2027-02-26',
        statut: 'en_cours',
        notePrivee: 'NOTE PRIVEE ACTION',
      }),
      action({
        id: 'a2',
        ref: '1.1.1',
        parentId: 'a1',
        titre: 'Sous-action fictive',
        debut: '2027-01-04',
        fin: '2027-01-29',
        statut: 'faite',
      }),
      action({
        id: 'a3',
        ref: '1.2',
        titre: 'Seconde action',
        debut: null,
        fin: null,
        statut: 'a_venir',
      }),
      action({
        id: 'a4',
        ref: '1.3',
        titre: 'Rituel hebdomadaire',
        debut: '2027-01-11',
        fin: '2027-06-25',
        continue: true,
        statut: 'en_cours',
      }),
      action({
        id: 'a5',
        ref: '1.4',
        titre: 'Action en retard',
        debut: '2026-12-01',
        fin: '2026-12-18',
        statut: 'en_cours',
      }),
    ],
    responsabilites: [
      { id: 'r1', actionId: 'a1', acteurId: 'u1', role: 'R', du: null, au: '2027-01-31' },
      { id: 'r2', actionId: 'a1', acteurId: 'u2', role: 'R', du: '2027-02-01', au: null },
      { id: 'r3', actionId: 'a1', acteurId: 'u1', role: 'A', du: null, au: null },
      { id: 'r4', actionId: 'a4', acteurId: 'u1', role: 'R', du: null, au: null },
    ],
    phases: [{ id: 'ph1', libelle: 'Semestre 1', debut: '2027-01-04', fin: '2027-06-30' }],
    jalons: [
      {
        id: 'j1',
        date: '2027-03-31',
        libelle: 'Revue fictive',
        type: 'revue',
        actionId: null,
        atteintLe: null,
      },
    ],
  };
};
