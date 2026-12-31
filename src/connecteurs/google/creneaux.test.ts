import { describe, expect, it } from 'vitest';
import { creneauxLibres, tousLesCreneaux, zoned, type CreneauxOptions } from './creneaux.js';

const OPTIONS: CreneauxOptions = {
  nombre: 3,
  delaiJours: 2,
  plages: [
    ['09:30', '12:00'],
    ['14:00', '17:00'],
  ],
  tamponMin: 15,
  jours: 'ouvres',
  fuseau: 'Europe/Paris',
};
// Thursday 8 October 2026, 10:00 in Paris.
const JEUDI = zoned('2026-10-08', '10:00', 'Europe/Paris');
const jourParis = (d: Date) => d.toLocaleDateString('sv-SE', { timeZone: 'Europe/Paris' });
const heureParis = (d: Date) =>
  d.toLocaleTimeString('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit' });

describe('creneauxLibres', () => {
  it('converts Paris wall-clock times, summer and winter', () => {
    expect(zoned('2026-10-08', '09:30', 'Europe/Paris').toISOString()).toBe(
      '2026-10-08T07:30:00.000Z',
    );
    expect(zoned('2026-12-01', '09:30', 'Europe/Paris').toISOString()).toBe(
      '2026-12-01T08:30:00.000Z',
    );
  });

  it('offers three slots on three different working days, after the delay', () => {
    const slots = creneauxLibres([], OPTIONS, JEUDI);
    expect(slots).toHaveLength(3);
    const days = slots.map(jourParis);
    expect(new Set(days).size).toBe(3);
    // Two working days after Thursday: Monday 12 October at the earliest.
    expect(days[0]).toBe('2026-10-12');
    for (const s of slots) {
      const w = new Date(`${jourParis(s)}T12:00:00Z`).getUTCDay();
      expect(w).toBeGreaterThanOrEqual(1);
      expect(w).toBeLessThanOrEqual(5);
    }
  });

  it('never offers a Saturday, even with no delay', () => {
    const vendredi = zoned('2026-10-09', '18:00', 'Europe/Paris');
    const slots = creneauxLibres([], { ...OPTIONS, delaiJours: 0, nombre: 5 }, vendredi);
    expect(slots.map((s) => new Date(`${jourParis(s)}T12:00:00Z`).getUTCDay())).not.toContain(6);
    expect(slots.map((s) => new Date(`${jourParis(s)}T12:00:00Z`).getUTCDay())).not.toContain(0);
  });

  it('keeps a meeting and its margin free', () => {
    const lundi = '2026-10-12';
    const reunion = {
      debut: zoned(lundi, '09:00', 'Europe/Paris'),
      fin: zoned(lundi, '17:00', 'Europe/Paris'),
    };
    const slots = creneauxLibres([reunion], { ...OPTIONS, nombre: 1 }, JEUDI);
    expect(jourParis(slots[0] ?? new Date(0))).toBe('2026-10-13');

    const courte = {
      debut: zoned(lundi, '09:30', 'Europe/Paris'),
      fin: zoned(lundi, '10:30', 'Europe/Paris'),
    };
    const [premier] = creneauxLibres([courte], { ...OPTIONS, nombre: 1 }, JEUDI);
    expect(jourParis(premier ?? new Date(0))).toBe(lundi);
    // Not before 10:45 (meeting end + 15 min margin) on that morning.
    expect(premier && premier.getTime() >= courte.fin.getTime() + 15 * 60_000).toBe(true);
    expect(heureParis(premier ?? new Date(0))).not.toBe('10:30');
  });

  it('returns nothing when no slot is asked', () => {
    expect(creneauxLibres([], { ...OPTIONS, nombre: 0 }, JEUDI)).toEqual([]);
  });

  it('respects Monday to Thursday only', () => {
    const slots = creneauxLibres([], { ...OPTIONS, jours: 'lun-jeu', nombre: 4 }, JEUDI);
    const jours = slots.map((s) => new Date(`${jourParis(s)}T12:00:00Z`).getUTCDay());
    expect(jours.every((w) => w >= 1 && w <= 4)).toBe(true);
  });
});

describe('tousLesCreneaux', () => {
  const PAGE = {
    plages: OPTIONS.plages,
    tamponMin: 15,
    jours: 'ouvres' as const,
    fuseau: 'Europe/Paris' as const,
    dureeMin: 15,
    delaiHeures: 24,
    horizonJours: 21,
    sauf: new Set<string>(),
  };
  const dit = (d: Date) => `${jourParis(d)} ${heureParis(d)}`;

  it('rend chaque heure des plages, de 24 heures à trois semaines, sans week-end ni jour fermé', () => {
    const tous = tousLesCreneaux([], { ...PAGE, sauf: new Set(['2026-10-12']) }, JEUDI);
    // Jeudi 10 h : vendredi à partir de 10 h.
    expect(tous.slice(0, 11).map(dit)).toEqual([
      '2026-10-09 10:00',
      '2026-10-09 10:30',
      '2026-10-09 11:00',
      '2026-10-09 11:30',
      '2026-10-09 14:00',
      '2026-10-09 14:30',
      '2026-10-09 15:00',
      '2026-10-09 15:30',
      '2026-10-09 16:00',
      '2026-10-09 16:30',
      '2026-10-13 09:30',
    ]);
    // Trois semaines tombent à 9 h, l’heure d’hiver étant passée : rien le 29.
    expect(dit(tous.at(-1)!)).toBe('2026-10-28 16:30');
    expect(tous.every((d) => ![0, 6].includes(d.getUTCDay()))).toBe(true);
  });

  it('garde la marge autour des rendez-vous, et reste à l’heure de Paris au changement d’heure', () => {
    const occupe = [
      {
        debut: zoned('2026-10-26', '10:00', 'Europe/Paris'),
        fin: zoned('2026-10-26', '15:00', 'Europe/Paris'),
      },
    ];
    // L'heure d'hiver commence le 25 octobre 2026.
    const lundi = tousLesCreneaux(occupe, PAGE, JEUDI).filter((d) => jourParis(d) === '2026-10-26');
    expect(lundi.map(heureParis)).toEqual(['09:30', '15:30', '16:00', '16:30']);
    expect(lundi[0]!.toISOString()).toBe('2026-10-26T08:30:00.000Z');
  });
});
