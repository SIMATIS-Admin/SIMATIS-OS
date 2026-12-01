import { describe, expect, it } from 'vitest';
import { dernierJourEngagement, engagementTermine } from './crm.js';

const abo = (debutEngagement: string | null, dureeEngagementMois = 10) => ({
  modeFacturation: 'recurrent' as const,
  debutEngagement,
  dureeEngagementMois,
});

describe('fin d’engagement', () => {
  it('compte jusqu’au dernier jour inclus', () => {
    expect(dernierJourEngagement(abo('2026-12-01'))).toBe('2027-09-30');
    expect(engagementTermine(abo('2026-12-01'), '2027-09-30')).toBe(false);
    expect(engagementTermine(abo('2026-12-01'), '2027-10-01')).toBe(true);
  });

  it('se prolonge en allongeant la durée', () => {
    expect(engagementTermine(abo('2026-12-01', 12), '2027-10-01')).toBe(false);
  });

  it('borne la fin de mois', () => {
    expect(dernierJourEngagement(abo('2027-01-31', 1))).toBe('2027-02-27');
  });

  it('ne termine ni une vente ponctuelle ni une affaire sans date de début', () => {
    expect(engagementTermine(abo(null), '2099-01-01')).toBe(false);
    expect(engagementTermine({ ...abo('2020-01-01'), modeFacturation: 'spot' }, '2099-01-01')).toBe(
      false,
    );
  });
});
