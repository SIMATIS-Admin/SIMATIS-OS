import { describe, expect, it } from 'vitest';
import { AUJOURDHUI_FICTIF, planGantt } from '../fixture.js';
import {
  bornes,
  enRetard,
  glisser,
  graduations,
  jourDate,
  jourIndex,
  lignesGantt,
  PX_PAR_JOUR,
  segmentsAction,
} from './calcul.js';

const c = planGantt();
const action = (id: string) => c.actions.find((a) => a.id === id)!;

describe('Gantt : jours', () => {
  it('compte les jours depuis 1970 en UTC et revient à la date', () => {
    expect(jourIndex('1970-01-02')).toBe(1);
    expect(jourDate(jourIndex('2027-03-31'))).toBe('2027-03-31');
    expect(jourIndex('2027-03-01') - jourIndex('2027-02-01')).toBe(28);
  });
  it('un jour = 4 px en zoom mois, 16 px en zoom semaine', () => {
    expect(PX_PAR_JOUR).toEqual({ mois: 4, semaine: 16 });
  });
});

describe('Gantt : bornes', () => {
  it('va du 1er du mois de la plus ancienne date au dernier jour du mois de la plus récente', () => {
    const b = bornes(c);
    expect(jourDate(b.debut)).toBe('2026-12-01');
    expect(jourDate(b.fin)).toBe('2027-06-30');
  });
  it('couvre au moins trois mois', () => {
    const court = planGantt();
    court.actions = [{ ...court.actions[0]!, debut: '2027-01-04', fin: '2027-01-10' }];
    court.phases = [];
    court.jalons = [];
    const b = bornes(court);
    expect(jourDate(b.debut)).toBe('2027-01-01');
    expect(jourDate(b.fin)).toBe('2027-03-31');
  });
  it('un plan sans aucune date se replie sur la date donnée', () => {
    const vide = planGantt();
    vide.actions = [];
    vide.phases = [];
    vide.jalons = [];
    vide.plan.demarrage = null;
    expect(jourDate(bornes(vide, '2027-05-12').debut)).toBe('2027-05-01');
  });
});

describe('Gantt : graduations', () => {
  const b = bornes(c);
  it('libellés de mois en dates, puis en M1… depuis le mois du démarrage', () => {
    const dates = graduations(b, 'mois', '2027-01-04', false).mois.map((m) => m.libelle);
    expect(dates).toEqual([
      'déc. 2026',
      'janv. 2027',
      'févr. 2027',
      'mars 2027',
      'avr. 2027',
      'mai 2027',
      'juin 2027',
    ]);
    const relatif = graduations(b, 'mois', '2027-01-04', true).mois.map((m) => m.libelle);
    expect(relatif).toEqual(['déc. 2026', 'M1', 'M2', 'M3', 'M4', 'M5', 'M6']);
  });
  it('sans démarrage, le mode relatif garde les dates', () => {
    expect(graduations(b, 'mois', null, true).mois[1]!.libelle).toBe('janv. 2027');
  });
  it('les mois sont rognés aux bornes', () => {
    const m = graduations(b, 'mois', null, false).mois;
    expect(m[0]!.debut).toBe(b.debut);
    expect(m.at(-1)!.fin).toBe(b.fin);
  });
  it('les semaines (zoom semaine seulement) commencent un lundi', () => {
    expect(graduations(b, 'mois', null, false).semaines).toEqual([]);
    const s = graduations(b, 'semaine', null, false).semaines;
    expect(s[0]!.libelle).toBe('07/12');
    expect(s.length).toBeGreaterThan(25);
    for (const x of s) expect(new Date(jourDate(x.debut) + 'T00:00:00Z').getUTCDay()).toBe(1);
  });
});

describe('Gantt : segments par responsable', () => {
  const seg = (id: string) => segmentsAction(action(id), c.responsabilites, c.acteurs);
  it('une barre change de camp au passage de relais', () => {
    expect(seg('a1')).toEqual([
      {
        debut: jourIndex('2027-01-04'),
        fin: jourIndex('2027-01-31'),
        camp: 'simatis',
        acteur: 'Consultant SIMATIS',
      },
      {
        debut: jourIndex('2027-02-01'),
        fin: jourIndex('2027-02-26'),
        camp: 'client',
        acteur: 'Dirigeant Fictif',
      },
    ]);
  });
  it('un seul R sans période colore toute la barre', () => {
    expect(seg('a4')).toEqual([
      {
        debut: jourIndex('2027-01-11'),
        fin: jourIndex('2027-06-25'),
        camp: 'simatis',
        acteur: 'Consultant SIMATIS',
      },
    ]);
  });
  it('sans R, un segment neutre', () => {
    expect(seg('a5')).toEqual([
      { debut: jourIndex('2026-12-01'), fin: jourIndex('2026-12-18'), camp: null, acteur: null },
    ]);
  });
  it('une période qui déborde est rognée, un trou entre deux R reste neutre', () => {
    const a = { ...action('a1'), debut: '2027-01-10', fin: '2027-02-20' };
    const resp = [
      {
        id: 'x1',
        actionId: 'a1',
        acteurId: 'u1',
        role: 'R' as const,
        du: '2026-12-01',
        au: '2027-01-15',
      },
      {
        id: 'x2',
        actionId: 'a1',
        acteurId: 'u2',
        role: 'R' as const,
        du: '2027-02-01',
        au: '2027-03-31',
      },
    ];
    expect(segmentsAction(a, resp, c.acteurs)).toEqual([
      {
        debut: jourIndex('2027-01-10'),
        fin: jourIndex('2027-01-15'),
        camp: 'simatis',
        acteur: 'Consultant SIMATIS',
      },
      { debut: jourIndex('2027-01-16'), fin: jourIndex('2027-01-31'), camp: null, acteur: null },
      {
        debut: jourIndex('2027-02-01'),
        fin: jourIndex('2027-02-20'),
        camp: 'client',
        acteur: 'Dirigeant Fictif',
      },
    ]);
  });
  it('les rôles A, C et I ne colorent pas ; une action sans date n’a pas de segment', () => {
    expect(seg('a3')).toEqual([]);
    const a = { ...action('a4') };
    const seulementA = [
      { id: 'y', actionId: 'a4', acteurId: 'u1', role: 'A' as const, du: null, au: null },
    ];
    expect(segmentsAction(a, seulementA, c.acteurs)[0]!.camp).toBeNull();
  });
});

describe('Gantt : retard', () => {
  const retard = (extra: object, jour = AUJOURDHUI_FICTIF) =>
    enRetard({ ...action('a5'), ...extra }, jour);
  it('fin passée sans être faite ni abandonnée', () => {
    expect(retard({})).toBe(true);
    expect(retard({ statut: 'bloquee' })).toBe(true);
    expect(retard({ statut: 'a_venir' })).toBe(true);
  });
  it('pas en retard : faite, abandonnée, fin aujourd’hui ou future, sans fin', () => {
    expect(retard({ statut: 'faite' })).toBe(false);
    expect(retard({ statut: 'abandonnee' })).toBe(false);
    expect(retard({}, '2026-12-18')).toBe(false);
    expect(retard({ fin: '2027-12-31' })).toBe(false);
    expect(retard({ fin: null })).toBe(false);
  });
});

describe('Gantt : glisser', () => {
  it('déplacer décale début et fin', () => {
    expect(glisser('deplacer', '2027-01-04', '2027-01-15', 3)).toEqual({
      debut: '2027-01-07',
      fin: '2027-01-18',
    });
    expect(glisser('deplacer', '2027-01-04', '2027-01-15', -4)).toEqual({
      debut: '2026-12-31',
      fin: '2027-01-11',
    });
  });
  it('étirer le début ou la fin, borné par l’autre extrémité', () => {
    expect(glisser('debut', '2027-01-04', '2027-01-15', -2)).toEqual({
      debut: '2027-01-02',
      fin: '2027-01-15',
    });
    expect(glisser('debut', '2027-01-04', '2027-01-15', 99)).toEqual({
      debut: '2027-01-15',
      fin: '2027-01-15',
    });
    expect(glisser('fin', '2027-01-04', '2027-01-15', 5)).toEqual({
      debut: '2027-01-04',
      fin: '2027-01-20',
    });
    expect(glisser('fin', '2027-01-04', '2027-01-15', -99)).toEqual({
      debut: '2027-01-04',
      fin: '2027-01-04',
    });
  });
});

describe('Gantt : lignes', () => {
  const types = (l: ReturnType<typeof lignesGantt>) =>
    l.map((x) => (x.type === 'action' ? `${x.type}:${x.action.ref}` : x.type));
  it('chantier, actions avec leur sous-action dessous, puis titre et lignes des jalons', () => {
    expect(types(lignesGantt(c, new Set()))).toEqual([
      'chantier',
      'action:1.1',
      'action:1.1.1',
      'action:1.2',
      'action:1.3',
      'action:1.4',
      'titre-jalons',
      'jalon',
    ]);
    expect(
      lignesGantt(c, new Set()).find((l) => l.type === 'action' && l.action.ref === '1.1.1'),
    ).toMatchObject({
      niveau: 2,
    });
  });
  it('un chantier replié masque ses actions et garde son compte', () => {
    const l = lignesGantt(c, new Set(['c1']));
    expect(types(l)).toEqual(['chantier', 'titre-jalons', 'jalon']);
    expect(l[0]).toMatchObject({ type: 'chantier', replie: true, nbActions: 5 });
  });
  it('sans jalon, pas de titre de jalons', () => {
    const sans = planGantt();
    sans.jalons = [];
    expect(types(lignesGantt(sans, new Set())).includes('titre-jalons')).toBe(false);
  });
});
