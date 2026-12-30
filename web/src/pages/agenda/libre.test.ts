import { describe, expect, it } from 'vitest';
import { agendaFictif, BOREAL, evenement, MARC, periode, PIERRE, tache } from './essais.js';
import {
  chevauche,
  creneauxLibres,
  douteSur,
  heuresDe,
  occupations,
  premierLibre,
  unAgendaCache,
} from './libre.js';

const FERIES = agendaFictif('feries', { sorte: 'os', genre: 'feries' });
const JOUR = '2027-01-06';

describe('Créneaux libres', () => {
  it('seul ce qui prend l’heure de Marc compte', () => {
    const vus = occupations(
      JOUR,
      [
        BOREAL,
        evenement('autre', { agendaId: 'pierre' }),
        evenement('fond', { reserve: true }),
        evenement('non', { maReponse: 'non' }),
        evenement('ferie', { agendaId: 'feries', journee: true, debut: JOUR, fin: '2027-01-07' }),
        evenement('demain', { debut: '2027-01-07T10:00:00Z', fin: '2027-01-07T11:00:00Z' }),
      ],
      [MARC, PIERRE, FERIES],
      [
        tache('t', { avecHeure: true, echeance: '2027-01-06T08:00:00Z', dureeMinutes: 45 }),
        tache('sans', { echeance: '2027-01-06T08:00:00Z' }),
        tache('faite', { avecHeure: true, fait: true, echeance: '2027-01-06T13:00:00Z' }),
      ],
    );
    expect(vus).toEqual([
      { id: 't', nom: 'Tâche t', de: 540, a: 585 },
      { id: 'boreal', nom: 'V - Boréal Énergie x SIMATIS - Point d’étape', de: 660, a: 720 },
    ]);
  });

  it('une journée entière et un rendez-vous de plusieurs jours prennent tout le jour, un anniversaire non', () => {
    const entiere = { journee: true, debut: JOUR, fin: '2027-01-07' };
    const vus = occupations(
      JOUR,
      [
        evenement('conge', entiere),
        evenement('anniv', { ...entiere, occupe: false }),
        evenement('salon', { debut: '2027-01-05T08:00:00Z', fin: '2027-01-07T17:00:00Z' }),
      ],
      [MARC],
    );
    expect(vus.map(({ id, de, a }) => [id, de, a])).toEqual([
      ['conge', 0, 1440],
      ['salon', 0, 1440],
    ]);
    expect(heuresDe(vus[0]!)).toBe('toute la journée');
    expect(heuresDe({ id: 'x', nom: 'X', de: 600, a: 660 })).toBe('10\u00a0h – 11\u00a0h');
  });

  it('une salle ou l’agenda d’un autre : on ne regarde que lui', () => {
    const vus = occupations(
      JOUR,
      [BOREAL, evenement('p', { agendaId: 'pierre' }), evenement('q', { aussi: ['pierre'] })],
      [MARC, PIERRE],
      [],
      PIERRE,
    );
    expect(vus.map((o) => o.id)).toEqual(['p', 'q']);
  });

  it('un agenda relié que Marc fait compter prend son heure comme le sien', () => {
    const compte = { ...PIERRE, suivi: true };
    const vus = (a: typeof PIERRE) =>
      occupations(JOUR, [evenement('p', { agendaId: 'pierre' })], [MARC, a]).map((o) => o.id);
    expect(vus(compte)).toEqual(['p']);
    expect(vus(PIERRE)).toEqual([]);
    expect(unAgendaCache([MARC, { ...compte, affiche: false }])).toBe(true);
    expect(unAgendaCache([MARC, { ...PIERRE, affiche: false }])).toBe(false);
  });

  it('un agenda qui compte et ne se lit plus : l’OS ne dit pas que Marc est libre', () => {
    const erreur = 'Ce lien ne répond pas.';
    expect(douteSur(periode([], [MARC, { ...PIERRE, suivi: true, erreur }]))).toMatch(
      /« Pierre » n’a pas pu être relu/,
    );
    expect(douteSur(periode([], [MARC, { ...PIERRE, erreur }]))).toBeNull();
  });

  it('chevauchement, sauf avec lui-même ni avec celui qui précède juste', () => {
    const o = [{ id: 'x', nom: 'X', de: 600, a: 660 }];
    expect(chevauche(o, 630, 690)).toHaveLength(1);
    expect(chevauche(o, 660, 720)).toHaveLength(0);
    expect(chevauche(o, 630, 690, 'x')).toHaveLength(0);
  });

  it('propose des heures rondes, dans la journée de travail', () => {
    const o = [
      { id: 'x', nom: 'X', de: 480, a: 620 },
      { id: 'y', nom: 'Y', de: 700, a: 760 },
    ];
    expect(creneauxLibres(o, 60, { n: 3 })).toEqual([630, 765, 825]);
    expect(creneauxLibres([], 60, { depuis: 18 * 60 + 10 })).toEqual([]);
    expect(creneauxLibres([], 30, { depuis: 18 * 60 + 10 })).toEqual([18 * 60 + 15]);
  });

  it('le premier de la période : ni dans le passé ni le week-end', () => {
    const jours = ['2027-01-08', '2027-01-09', '2027-01-10', '2027-01-11'];
    const libre = () => [];
    const a = (iso: string) => premierLibre(jours, 30, libre, new Date(iso));
    expect(a('2027-01-08T09:20:00Z')).toEqual({ jour: '2027-01-08', de: 630 });
    expect(a('2027-01-08T18:00:00Z')).toEqual({ jour: '2027-01-11', de: 480 });
    expect(a('2027-01-20T09:00:00Z')).toBeNull();
  });
});
