import { describe, expect, it } from 'vitest';
import {
  capaciteDuJour,
  joursOuvres,
  lundiProchain,
  prioriteDe,
  proposerSemaine,
  type ActionAPlanifier,
  type JourPlanifiable,
} from './semaine.js';

const MAINTENANT = new Date('2026-12-11T13:00:00Z'); // vendredi 11 décembre 2026

const action = (
  a: Partial<ActionAPlanifier> & Pick<ActionAPlanifier, 'actionId'>,
): ActionAPlanifier => ({
  mandat: 'mandat-a',
  mandatNom: 'Mandat A',
  ref: '1.1',
  titre: `Action ${a.actionId}`,
  chantier: 'Chantier fictif',
  priorite: null,
  fin: null,
  retard: false,
  minutes: 60,
  ...a,
});

// Lundi 14 au vendredi 18 décembre 2026 : lundi et mardi chez le mandat A, le reste chez Mon activité.
const jours = (cap = 240): JourPlanifiable[] => [
  { jour: '2026-12-14', espace: 'mandat-a', espaceNom: 'mandat-a', capaciteMinutes: cap },
  { jour: '2026-12-15', espace: 'mandat-a', espaceNom: 'mandat-a', capaciteMinutes: cap },
  { jour: '2026-12-16', espace: 'simatis', espaceNom: 'simatis', capaciteMinutes: cap },
  { jour: '2026-12-17', espace: 'simatis', espaceNom: 'simatis', capaciteMinutes: cap },
  { jour: '2026-12-18', espace: 'simatis', espaceNom: 'simatis', capaciteMinutes: cap },
];

const proposer = (actions: ActionAPlanifier[], j = jours()) =>
  proposerSemaine({
    lundi: '2026-12-14',
    monActivite: 'simatis',
    jours: j,
    actions,
    maintenant: MAINTENANT,
  });

describe('jours de la semaine', () => {
  it('donne le lundi de la semaine suivante, quel que soit le jour de départ', () => {
    expect(lundiProchain('2026-12-11')).toBe('2026-12-14'); // vendredi
    expect(lundiProchain('2026-12-12')).toBe('2026-12-14'); // samedi
    expect(lundiProchain('2026-12-14')).toBe('2026-12-21'); // lundi : la suivante, pas la sienne
    expect(lundiProchain('2026-12-09')).toBe('2026-12-14'); // mercredi
  });

  it('liste les cinq jours ouvrés à partir du lundi', () => {
    expect(joursOuvres('2026-12-14')).toEqual([
      '2026-12-14',
      '2026-12-15',
      '2026-12-16',
      '2026-12-17',
      '2026-12-18',
    ]);
  });

  it('lit la priorité d’un chantier : le premier nombre du texte, sinon aucune', () => {
    expect(prioriteDe('Priorité 2')).toBe(2);
    expect(prioriteDe('P1 — urgent')).toBe(1);
    expect(prioriteDe('haute')).toBeNull();
    expect(prioriteDe(null)).toBeNull();
    expect(prioriteDe('')).toBeNull();
  });
});

describe('capacité d’un jour', () => {
  const heures = { debut: '09:00', fin: '18:00' }; // 540 min

  it('retire les rendez-vous et ne garde qu’une part pour les tâches des plans', () => {
    const rdv = [
      { debut: new Date('2026-12-14T08:00:00Z'), fin: new Date('2026-12-14T09:00:00Z') },
    ];
    // 540 - 60 = 480 min libres, dont 60 % aux plans.
    expect(capaciteDuJour('2026-12-14', heures, rdv)).toBe(288);
  });

  it('ne compte pas plus d’une fois un chevauchement, ni ce qui dépasse les heures de travail', () => {
    const rdv = [
      { debut: new Date('2026-12-14T08:00:00Z'), fin: new Date('2026-12-14T09:30:00Z') },
      { debut: new Date('2026-12-14T08:30:00Z'), fin: new Date('2026-12-14T10:00:00Z') },
      { debut: new Date('2026-12-14T19:00:00Z'), fin: new Date('2026-12-14T22:00:00Z') },
    ];
    // Occupé de 9 h à 11 h (heure de Paris) = 120 min ; 540 - 120 = 420 ; 60 % = 252.
    expect(capaciteDuJour('2026-12-14', heures, rdv)).toBe(252);
  });

  it('vaut zéro quand la journée est prise', () => {
    const rdv = [
      { debut: new Date('2026-12-14T07:00:00Z'), fin: new Date('2026-12-14T18:00:00Z') },
    ];
    expect(capaciteDuJour('2026-12-14', heures, rdv)).toBe(0);
  });
});

describe('proposition de semaine', () => {
  it('place chaque tâche chez son mandat quand il y a de la place', () => {
    const p = proposer([action({ actionId: 'a' }), action({ actionId: 'b' })]);
    expect(p.taches.map((t) => t.jour)).toEqual(['2026-12-14', '2026-12-14']);
    expect(p.jours[0]).toMatchObject({ jour: '2026-12-14', espace: 'mandat-a', prevuMinutes: 120 });
  });

  it('range les retards d’abord, puis la priorité du chantier, puis l’échéance', () => {
    const p = proposer([
      action({ actionId: 'tard', fin: '2026-12-30' }),
      action({ actionId: 'p2', priorite: 2, fin: '2026-12-17' }),
      action({ actionId: 'p1', priorite: 1, fin: '2026-12-29' }),
      action({ actionId: 'retard', retard: true, priorite: 3, fin: '2026-12-01' }),
      action({ actionId: 'sans-fin', priorite: 2 }),
    ]);
    expect(p.taches.map((t) => t.actionId)).toEqual(['retard', 'p1', 'p2', 'sans-fin', 'tard']);
  });

  it('déborde vers les jours de Mon activité quand le mandat est plein, jamais chez un autre mandat', () => {
    const j: JourPlanifiable[] = [
      { jour: '2026-12-14', espace: 'mandat-a', espaceNom: 'mandat-a', capaciteMinutes: 60 },
      { jour: '2026-12-15', espace: 'mandat-b', espaceNom: 'mandat-b', capaciteMinutes: 600 },
      { jour: '2026-12-16', espace: 'simatis', espaceNom: 'simatis', capaciteMinutes: 600 },
    ];
    const p = proposer([action({ actionId: 'a' }), action({ actionId: 'b' })], j);
    expect(p.taches.map((t) => t.jour)).toEqual(['2026-12-14', '2026-12-16']);
  });

  it('place une tâche d’un mandat sans jour de présence sur un jour de Mon activité', () => {
    const p = proposer([action({ actionId: 'a', mandat: 'mandat-c' })]);
    expect(p.taches[0]?.jour).toBe('2026-12-16');
  });

  it('signale la surcharge : ce qui ne tient pas n’a pas de jour', () => {
    const p = proposer(
      [
        action({ actionId: 'a', minutes: 200 }),
        action({ actionId: 'b', minutes: 200 }),
        action({ actionId: 'c', minutes: 200 }),
      ],
      [
        { jour: '2026-12-14', espace: 'mandat-a', espaceNom: 'mandat-a', capaciteMinutes: 240 },
        { jour: '2026-12-15', espace: 'simatis', espaceNom: 'simatis', capaciteMinutes: 240 },
      ],
    );
    expect(p.taches.filter((t) => t.jour === null).map((t) => t.actionId)).toEqual(['c']);
    expect(p.jours.map((j) => j.prevuMinutes)).toEqual([200, 200]);
  });

  it('range les tâches d’un même jour dans l’ordre de priorité, et ne dépasse jamais la capacité', () => {
    const p = proposer(
      Array.from({ length: 6 }, (_, i) => action({ actionId: `x${i}`, minutes: 90 })),
      jours(240),
    );
    for (const j of p.jours) expect(j.prevuMinutes).toBeLessThanOrEqual(j.capaciteMinutes);
  });

  it('une proposition sans action est vide mais garde les jours', () => {
    const p = proposer([]);
    expect(p.taches).toEqual([]);
    expect(p.jours).toHaveLength(5);
    expect(p.lundi).toBe('2026-12-14');
    expect(p.genereAt).toBe(MAINTENANT.toISOString());
  });

  it('donne à chaque tâche l’identifiant de son action : une action = une tâche proposée', () => {
    const p = proposer([action({ actionId: 'a' }), action({ actionId: 'b' })]);
    expect(p.taches.map((t) => t.id)).toEqual(['a', 'b']);
  });

  it('est déterministe : deux calculs donnent le même résultat', () => {
    const a = [action({ actionId: 'a', priorite: 1 }), action({ actionId: 'b', priorite: 1 })];
    expect(proposer(a)).toEqual(proposer(a));
  });
});
