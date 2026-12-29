import { describe, expect, it } from 'vitest';
import {
  libreDuJour,
  joursOuvres,
  lundiDe,
  lundiProchain,
  placerTaches,
  prioriteDe,
  proposerSemaine,
  type ActionAPlanifier,
  type JourPlanifiable,
  type PilotageAPlanifier,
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

  it('donne le lundi de la semaine d’un jour ; un week-end appartient à la semaine qui finit', () => {
    expect(lundiDe('2026-12-14')).toBe('2026-12-14'); // lundi
    expect(lundiDe('2026-12-18')).toBe('2026-12-14'); // vendredi
    expect(lundiDe('2026-12-20')).toBe('2026-12-14'); // dimanche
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

describe('temps libre d’un jour', () => {
  const heures = { debut: '09:00', fin: '18:00' }; // 540 min

  it('retire les rendez-vous des heures de travail', () => {
    const rdv = [
      { debut: new Date('2026-12-14T08:00:00Z'), fin: new Date('2026-12-14T09:00:00Z') },
    ];
    expect(libreDuJour('2026-12-14', heures, rdv, MAINTENANT)).toBe(480);
  });

  it('ne compte pas plus d’une fois un chevauchement, ni ce qui dépasse les heures de travail', () => {
    const rdv = [
      { debut: new Date('2026-12-14T08:00:00Z'), fin: new Date('2026-12-14T09:30:00Z') },
      { debut: new Date('2026-12-14T08:30:00Z'), fin: new Date('2026-12-14T10:00:00Z') },
      { debut: new Date('2026-12-14T19:00:00Z'), fin: new Date('2026-12-14T22:00:00Z') },
    ];
    // Occupé de 9 h à 11 h (heure de Paris) = 120 min ; 540 - 120 = 420.
    expect(libreDuJour('2026-12-14', heures, rdv, MAINTENANT)).toBe(420);
  });

  it('vaut zéro quand la journée est prise', () => {
    const rdv = [
      { debut: new Date('2026-12-14T07:00:00Z'), fin: new Date('2026-12-14T18:00:00Z') },
    ];
    expect(libreDuJour('2026-12-14', heures, rdv, MAINTENANT)).toBe(0);
  });

  it('le jour même, part de maintenant', () => {
    const rdv = [
      { debut: new Date('2026-12-14T08:00:00Z'), fin: new Date('2026-12-14T09:00:00Z') },
    ];
    // Il est 15 h à Paris : le rendez-vous du matin est passé, il reste trois heures.
    expect(libreDuJour('2026-12-14', heures, rdv, new Date('2026-12-14T14:00:00Z'))).toBe(180);
    expect(libreDuJour('2026-12-14', heures, rdv, new Date('2026-12-14T20:00:00Z'))).toBe(0);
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

describe('pilotage d’une équipe client', () => {
  const pilotage = (p: Partial<PilotageAPlanifier> = {}): PilotageAPlanifier => ({
    mandat: 'mandat-a',
    mandatNom: 'Mandat A',
    actions: [{ ref: '2.1', titre: 'Cartographie', retard: false }],
    indicateurs: [],
    ...p,
  });
  const avec = (pilotages: PilotageAPlanifier[], actions: ActionAPlanifier[] = []) =>
    proposerSemaine({
      lundi: '2026-12-14',
      monActivite: 'simatis',
      jours: jours(),
      actions,
      pilotages,
      maintenant: MAINTENANT,
    });

  it('propose un point de pilotage court par mandat, chez le mandat, sans action liée', () => {
    const [t] = avec([pilotage()]).taches;
    expect(t).toMatchObject({
      id: 'pilotage:mandat-a',
      genre: 'pilotage',
      actionId: null,
      jour: '2026-12-14',
      minutes: 20,
      retard: false,
    });
    expect(t?.titre).toBe("Point de pilotage : 1 action tenue par l'équipe");
  });

  it('compte les actions et signale celles en retard', () => {
    const actions = [
      { ref: '2.1', titre: 'A', retard: true },
      { ref: '2.2', titre: 'B', retard: false },
      { ref: '2.3', titre: 'C', retard: true },
    ];
    const [t] = avec([pilotage({ actions })]).taches;
    expect(t?.titre).toBe("Point de pilotage : 3 actions tenues par l'équipe (dont 2 en retard)");
    expect(t?.retard).toBe(true);
  });

  it('propose une mission à confier par indicateur qui recule', () => {
    const r = avec([pilotage({ indicateurs: [{ id: 'i1', libelle: 'Rendez-vous' }] })]);
    const mission = r.taches.find((t) => t.genre === 'mission');
    expect(mission).toMatchObject({
      id: 'mission:mandat-a:i1',
      actionId: null,
      minutes: 15,
      titre: 'Confier une mission : « Rendez-vous » recule',
    });
  });

  it('propose la mission même quand aucune action n’est tenue par l’équipe', () => {
    const r = avec([pilotage({ actions: [], indicateurs: [{ id: 'i1', libelle: 'Appels' }] })]);
    expect(r.taches.map((t) => t.genre)).toEqual(['mission']);
  });

  it('ne propose rien sans action ni indicateur', () => {
    expect(avec([pilotage({ actions: [] })]).taches).toEqual([]);
  });

  it('place le contrôle avant les tâches des plans et ne dépasse jamais la capacité', () => {
    const r = avec([pilotage()], [action({ actionId: 'a1', minutes: 240 })]);
    expect(r.taches.map((t) => t.id)).toEqual(['pilotage:mandat-a', 'a1']);
    // 240 min de capacité le lundi : le point (20 min) laisse 220 min, la tâche de 240 va le mardi.
    expect(r.taches.map((t) => t.jour)).toEqual(['2026-12-14', '2026-12-15']);
    for (const j of r.jours) expect(j.prevuMinutes).toBeLessThanOrEqual(240);
  });

  it('prend un jour de Mon activité quand le mandat n’a aucun jour de présence', () => {
    const [t] = avec([pilotage({ mandat: 'autre', mandatNom: 'Autre' })]).taches;
    expect(t?.jour).toBe('2026-12-16');
  });
});

describe('place des tâches ordinaires dans la semaine', () => {
  // Du lundi 14 au vendredi 18 décembre 2026. Par défaut, chaque jour a deux heures.
  const semaine = (modif: Record<string, { ouvert?: boolean; libre?: number }> = {}) =>
    joursOuvres('2026-12-14').map((jour) => ({ jour, ouvert: true, libre: 120, ...modif[jour] }));
  const tache = (id: string, jour: string, minutes = 60, fixe = false) => ({
    id,
    jour,
    echeance: new Date(`${jour}T11:00:00Z`),
    minutes,
    fixe,
  });
  const placer = (taches: ReturnType<typeof tache>[], jours = semaine()) =>
    Object.fromEntries(placerTaches({ jours, taches }));

  it('une tâche reste à sa date si elle y tient, sinon elle glisse au premier jour qui a de la place', () => {
    const jours = semaine({ '2026-12-16': { libre: 30 } });
    const l = [tache('a', '2026-12-15'), tache('b', '2026-12-15'), tache('c', '2026-12-15')];
    expect(placer(l, jours)).toEqual({ a: '2026-12-15', b: '2026-12-15', c: '2026-12-17' });
  });

  it('plus de place après : elle avance ; plus de place nulle part : elle garde sa date', () => {
    const jours = semaine({
      '2026-12-14': { libre: 0 },
      '2026-12-15': { libre: 60 },
      '2026-12-16': { libre: 0 },
      '2026-12-17': { libre: 0 },
      '2026-12-18': { libre: 0 },
    });
    expect(placer([tache('a', '2026-12-17'), tache('b', '2026-12-18')], jours)).toEqual({
      a: '2026-12-15',
      b: '2026-12-18',
    });
  });

  it('une heure fixée ne bouge pas, et prend sa place avant les autres', () => {
    const l = [tache('a', '2026-12-15', 90), tache('z', '2026-12-15', 120, true)];
    expect(placer(l)).toEqual({ z: '2026-12-15', a: '2026-12-16' });
  });

  it('un jour fermé ne reçoit rien ; ce qui y était part au premier jour ouvert, même trop chargé', () => {
    const jours = semaine({ '2026-12-14': { ouvert: false }, '2026-12-15': { ouvert: false } });
    expect(placer([tache('a', '2026-12-14')], jours)).toEqual({ a: '2026-12-16' });
    expect(placer([tache('longue', '2026-12-14', 400)], jours)).toEqual({ longue: '2026-12-16' });
    const vendredi = semaine({ '2026-12-18': { ouvert: false } });
    expect(placer([tache('a', '2026-12-18')], vendredi)).toEqual({ a: '2026-12-17' });
    expect(placer([tache('longue', '2026-12-18', 400)], vendredi)).toEqual({
      longue: '2026-12-17',
    });
  });

  it('une semaine entièrement fermée laisse les tâches à leur date', () => {
    const fermee = semaine().map((j) => ({ ...j, ouvert: false }));
    expect(placer([tache('a', '2026-12-15')], fermee)).toEqual({ a: '2026-12-15' });
  });

  it('à date égale, la plus ancienne garde sa place ; l’ordre d’entrée ne change rien', () => {
    const ancienne = {
      ...tache('z', '2026-12-14', 90),
      echeance: new Date('2026-12-01T11:00:00Z'),
    };
    const l = [tache('a', '2026-12-14', 90), ancienne, tache('b', '2026-12-14', 30)];
    const attendu = { z: '2026-12-14', a: '2026-12-15', b: '2026-12-14' };
    expect(placer(l)).toEqual(attendu);
    expect(placer([...l].reverse())).toEqual(attendu);
  });
});
