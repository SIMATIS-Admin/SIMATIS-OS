import { describe, expect, it } from 'vitest';
import { heureParis, jourParis, memeHeure } from './creneaux.js';

describe('dates de la semaine (heure de Paris)', () => {
  it('reads the Paris day and time of an instant', () => {
    expect(jourParis('2026-10-12T22:30:00Z')).toBe('2026-10-13');
    expect(heureParis('2026-10-13T07:21:00Z')).toBe('09:21');
  });

  it('moves an instant to another day at the same Paris time, across a time change', () => {
    expect(memeHeure('2026-10-13T07:00:00Z', '2026-10-16')).toBe('2026-10-16T07:00:00.000Z');
    expect(memeHeure('2026-10-23T07:00:00Z', '2026-11-02')).toBe('2026-11-02T08:00:00.000Z');
    expect(memeHeure(null, '2026-10-16')).toBe('2026-10-16T07:00:00.000Z');
  });
});
