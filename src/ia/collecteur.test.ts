import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { analyserUsageClaude } = require('../../scripts/collect-ai-limits.cjs') as {
  analyserUsageClaude: (
    sortie: string,
    maintenant: Date,
  ) => {
    fenetre5h: { restant: number; reinitialiseLe: string };
    hebdomadaire: { restant: number; reinitialiseLe: string };
  };
};

describe('collecteur des limites Claude', () => {
  it('transforme les pourcentages utilisés en capacité restante', () => {
    const maintenant = new Date(2026, 10, 12, 15, 0);
    const resultat = analyserUsageClaude(
      `Current session: 2% used · resets Nov 12 at 7:59pm (Europe/Paris)
Current week (all models): 71% used · resets Nov 13 at 1:59pm (Europe/Paris)`,
      maintenant,
    );

    expect(resultat).toEqual({
      fenetre5h: {
        restant: 98,
        reinitialiseLe: new Date(2026, 10, 12, 19, 59).toISOString(),
      },
      hebdomadaire: {
        restant: 29,
        reinitialiseLe: new Date(2026, 10, 13, 13, 59).toISOString(),
      },
    });
  });

  it('accepte une heure de réinitialisation sans minutes', () => {
    const maintenant = new Date(2026, 10, 12, 15, 0);
    const resultat = analyserUsageClaude(
      `Current session: 3% used · resets Nov 12 at 8pm (Europe/Paris)
Current week (all models): 71% used · resets Nov 13 at 2pm (Europe/Paris)`,
      maintenant,
    );

    expect(resultat.fenetre5h.reinitialiseLe).toBe(new Date(2026, 10, 12, 20, 0).toISOString());
    expect(resultat.hebdomadaire.reinitialiseLe).toBe(new Date(2026, 10, 13, 14, 0).toISOString());
  });

  it('lit la forme de décembre 2026 : durée écoulée en plus, année après le jour', () => {
    const sortie = [
      'Current session: 5% used · 24m of 5h · resets Dec 28 at 4:30pm (Europe/Paris)',
      'Current week (all models): 15% used · day 3 of 7 · resets Jan 1, 2027 at 2pm (Europe/Paris)',
      'Current week (Fable): 16% used · resets Jan 1, 2027 at 2pm (Europe/Paris)',
    ].join('\n');
    const limites = analyserUsageClaude(sortie, new Date(2026, 11, 28, 12));
    expect(limites.fenetre5h).toEqual({
      restant: 95,
      reinitialiseLe: new Date(2026, 11, 28, 16, 30).toISOString(),
    });
    expect(limites.hebdomadaire).toEqual({
      restant: 85,
      reinitialiseLe: new Date(2027, 0, 1, 14).toISOString(),
    });
  });
});
