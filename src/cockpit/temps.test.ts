import { describe, expect, it } from 'vitest';
import {
  debutDuMois,
  debutDuMoisSuivant,
  lundiDeLaSemaine,
  periodesDuTemps,
  repartirTemps,
  type TacheDuTemps,
} from './temps.js';

const ESPACES = [
  { slug: 'mon-activite', nom: 'Mon activité' },
  { slug: 'mandat-a', nom: 'Mandat A' },
  { slug: 'mandat-b', nom: 'Mandat B' },
];

// Midi à Paris (hiver) : le jour reste le même en UTC.
const midi = (jour: string) => new Date(`${jour}T11:00:00Z`);

const tache = (t: Partial<TacheDuTemps> & { slug: string }): TacheDuTemps => ({
  type: 'tache',
  dureeMinutes: 60,
  echeance: null,
  faitAt: null,
  ...t,
});

describe('calendrier du temps', () => {
  it('trouve le lundi de la semaine, dimanche compris', () => {
    expect(lundiDeLaSemaine('2027-01-18')).toBe('2027-01-18');
    expect(lundiDeLaSemaine('2027-01-20')).toBe('2027-01-18');
    expect(lundiDeLaSemaine('2027-01-24')).toBe('2027-01-18');
    expect(lundiDeLaSemaine('2027-01-25')).toBe('2027-01-25');
  });

  it('trouve le premier jour du mois et du suivant, en passant l’année', () => {
    expect(debutDuMois('2027-01-20')).toBe('2027-01-01');
    expect(debutDuMoisSuivant('2027-01-20')).toBe('2027-02-01');
    expect(debutDuMoisSuivant('2026-12-11')).toBe('2027-01-01');
  });

  it('donne des périodes en minuits de Paris et des libellés inclusifs', () => {
    const p = periodesDuTemps('2027-01-20');
    expect(p.semaine.debut).toBe('2027-01-18');
    expect(p.semaine.fin).toBe('2027-01-24');
    expect(p.semaine.periode.debut.toISOString()).toBe('2027-01-17T23:00:00.000Z');
    expect(p.semaine.periode.fin.toISOString()).toBe('2027-01-24T23:00:00.000Z');
    expect(p.mois.debut).toBe('2027-01-01');
    expect(p.mois.fin).toBe('2027-01-31');
  });

  it('suit l’heure d’été : le lundi 29 mars 2027 commence à minuit de Paris, en UTC la veille à 23 h', () => {
    // Le changement d'heure a lieu dans la nuit du 27 au 28 mars 2027.
    const p = periodesDuTemps('2027-03-30');
    expect(p.semaine.debut).toBe('2027-03-29');
    expect(p.semaine.periode.debut.toISOString()).toBe('2027-03-28T22:00:00.000Z');
  });
});

describe('répartition du temps par espace', () => {
  const { semaine, mois } = periodesDuTemps('2027-01-20');

  it('additionne le prévu des tâches échues dans la période, par espace', () => {
    const r = repartirTemps(
      [
        tache({ slug: 'mandat-a', echeance: midi('2027-01-19'), dureeMinutes: 120 }),
        tache({ slug: 'mandat-a', echeance: midi('2027-01-21'), dureeMinutes: 90 }),
        tache({ slug: 'mon-activite', echeance: midi('2027-01-22'), dureeMinutes: 60 }),
      ],
      ESPACES,
      semaine.periode,
    );
    expect(r).toEqual([
      { slug: 'mandat-a', nom: 'Mandat A', prevu: 210, realise: 0 },
      { slug: 'mon-activite', nom: 'Mon activité', prevu: 60, realise: 0 },
    ]);
  });

  it('compte le réalisé d’après les tâches cochées dans la période, avec leur durée prévue', () => {
    const r = repartirTemps(
      [
        tache({
          slug: 'mandat-a',
          echeance: midi('2027-01-19'),
          faitAt: midi('2027-01-19'),
          dureeMinutes: 120,
        }),
        tache({ slug: 'mandat-a', echeance: midi('2027-01-21'), dureeMinutes: 90 }),
      ],
      ESPACES,
      semaine.periode,
    );
    expect(r).toEqual([{ slug: 'mandat-a', nom: 'Mandat A', prevu: 210, realise: 120 }]);
  });

  it('compte une tâche cochée dans la période même si son échéance est ailleurs', () => {
    const r = repartirTemps(
      [
        tache({
          slug: 'mandat-b',
          echeance: midi('2027-01-08'),
          faitAt: midi('2027-01-20'),
          dureeMinutes: 45,
        }),
      ],
      ESPACES,
      semaine.periode,
    );
    expect(r).toEqual([{ slug: 'mandat-b', nom: 'Mandat B', prevu: 0, realise: 45 }]);
  });

  it('ne compte pas ce qui sort de la période, bornes comprises : [début, fin[', () => {
    const r = repartirTemps(
      [
        // Dernier instant de la semaine d'avant, et premier de la suivante.
        tache({ slug: 'mandat-a', echeance: new Date('2027-01-17T22:59:59.000Z') }),
        tache({ slug: 'mandat-a', echeance: new Date('2027-01-24T23:00:00.000Z') }),
        tache({ slug: 'mandat-a', echeance: new Date('2027-01-17T23:00:00.000Z') }),
      ],
      ESPACES,
      semaine.periode,
    );
    expect(r).toEqual([{ slug: 'mandat-a', nom: 'Mandat A', prevu: 60, realise: 0 }]);
  });

  it('applique la durée d’usage : 60 min une tâche sans durée, 5 min une relance, durée du CRM sinon', () => {
    const r = repartirTemps(
      [
        tache({ slug: 'mon-activite', echeance: midi('2027-01-19'), dureeMinutes: null }),
        tache({
          slug: 'mon-activite',
          type: 'appel',
          echeance: midi('2027-01-19'),
          dureeMinutes: null,
        }),
        tache({
          slug: 'mon-activite',
          type: 'email',
          echeance: midi('2027-01-19'),
          dureeMinutes: 10,
        }),
        tache({ slug: 'mon-activite', echeance: midi('2027-01-19'), dureeMinutes: 15 }),
      ],
      ESPACES,
      semaine.periode,
    );
    expect(r[0]?.prevu).toBe(60 + 5 + 10 + 15);
  });

  it('laisse l’agenda porter les réunions et les déjeuners', () => {
    const r = repartirTemps(
      [
        tache({ slug: 'mon-activite', type: 'reunion', echeance: midi('2027-01-19') }),
        tache({ slug: 'mon-activite', type: 'dejeuner', echeance: midi('2027-01-19') }),
      ],
      ESPACES,
      semaine.periode,
    );
    expect(r).toEqual([]);
  });

  it('ignore une tâche d’un espace hors périmètre et classe le plus chargé en tête', () => {
    const r = repartirTemps(
      [
        tache({ slug: 'inconnu', echeance: midi('2027-01-19'), dureeMinutes: 600 }),
        tache({ slug: 'mandat-b', echeance: midi('2027-01-19'), dureeMinutes: 30 }),
        tache({ slug: 'mon-activite', echeance: midi('2027-01-19'), dureeMinutes: 120 }),
      ],
      ESPACES,
      mois.periode,
    );
    expect(r.map((l) => l.slug)).toEqual(['mon-activite', 'mandat-b']);
  });

  it('la même tâche compte dans la semaine et dans le mois', () => {
    const t = [tache({ slug: 'mandat-a', echeance: midi('2027-01-19'), dureeMinutes: 60 })];
    expect(repartirTemps(t, ESPACES, semaine.periode)[0]?.prevu).toBe(60);
    expect(repartirTemps(t, ESPACES, mois.periode)[0]?.prevu).toBe(60);
  });
});
