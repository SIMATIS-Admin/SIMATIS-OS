import { describe, expect, it } from 'vitest';
import type { IndicateurVue } from '../plan-action/indicateurs.js';
import { brouillonDeMission, faitsDeLIndicateur } from './mission.js';

// Tous les noms et valeurs sont fictifs.
const indicateur = (extra: Partial<IndicateurVue>): IndicateurVue =>
  ({
    id: 'i1',
    libelle: 'Chiffre d’affaires',
    unite: 'euros',
    sens: 'hausse',
    cible: null,
    releves: [],
    ...extra,
  }) as unknown as IndicateurVue;

describe('Texte de départ d’une mission de cockpit', () => {
  it('cite la valeur, la période, la valeur précédente et la cible avec leur unité', () => {
    const ind = indicateur({
      cible: 50000,
      releves: [
        { periode: '2026-11-01', valeur: 42000, origine: 'manuel' },
        { periode: '2026-12-01', valeur: 38000, origine: 'manuel' },
      ],
    });
    const { titre, consigne } = brouillonDeMission(ind);
    expect(titre).toBe('Comprendre le recul : « Chiffre d’affaires »');
    expect(consigne).toMatch(/recule : 38\s000 € sur la période du .*2026/);
    expect(consigne).toMatch(/contre 42\s000 € la période précédente/);
    expect(consigne).toMatch(/La cible est de 50\s000 €\./);
    expect(consigne).toContain('proposer une action corrective');
  });

  it('se lit sans relevé, sans valeur précédente ni cible', () => {
    expect(brouillonDeMission(indicateur({})).consigne).toMatch(
      /^Notre indicateur « Chiffre d’affaires » recule\.\n\nPouvez-vous/,
    );
    const un = brouillonDeMission(
      indicateur({
        unite: 'pourcent',
        releves: [{ periode: '2026-12-01', valeur: 12.5, origine: 'auto' }],
      }),
    );
    expect(un.consigne).toMatch(/recule : 12,5 % sur la période du/);
    expect(un.consigne).not.toContain('contre');
    expect(un.consigne).not.toContain('La cible');
  });

  it('les faits envoyés au partenaire ne contiennent aucun identifiant', () => {
    const faits = faitsDeLIndicateur(
      indicateur({
        cible: 60,
        releves: [
          { periode: '2026-11-01', valeur: 50, origine: 'auto' },
          { periode: '2026-12-01', valeur: 40, origine: 'auto' },
        ],
      }),
    );
    expect(faits).toEqual({
      libelle: 'Chiffre d’affaires',
      unite: 'euros',
      sens: 'hausse',
      valeur: 40,
      periode: '2026-12-01',
      valeurPrecedente: 50,
      cible: 60,
    });
  });
});
