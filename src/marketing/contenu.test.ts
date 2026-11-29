import { describe, expect, it } from 'vitest';
import {
  contenuPlanSchema,
  etatPublication,
  joursAPreparer,
  lundiDe,
  propositionSchema,
  themeDuJour,
  type Theme,
} from './contenu.js';

const themes: Theme[] = [
  { nom: 'A', message: 'Message A', jour: 1, mois: ['2027-01'] },
  { nom: 'B', message: 'Message B', jour: 5, mois: ['2026-12'] },
];

describe('Marketing : calendrier', () => {
  it('trouve le lundi, même à cheval sur deux années', () => {
    expect(lundiDe('2027-01-03')).toBe('2026-12-28');
    expect(lundiDe('2026-12-28')).toBe('2026-12-28');
  });

  it('prépare la semaine suivante, ou les jours restants de la semaine demandée', () => {
    expect(joursAPreparer('2026-12-25', null)).toEqual([
      '2026-12-28',
      '2026-12-29',
      '2026-12-30',
      '2026-12-31',
      '2027-01-01',
    ]);
    expect(joursAPreparer('2026-12-30', '2026-12-28')).toEqual([
      '2026-12-30',
      '2026-12-31',
      '2027-01-01',
    ]);
    expect(joursAPreparer('2027-01-04', '2026-12-28')).toEqual([]);
  });

  it('donne le thème du jour, sinon un thème de repli actif ce mois-là, sinon rien', () => {
    expect(themeDuJour(themes, '2027-01-04')).toMatchObject({ theme: { nom: 'A' }, repli: false });
    expect(themeDuJour(themes, '2027-01-01')).toMatchObject({ theme: { nom: 'A' }, repli: true });
    expect(themeDuJour(themes, '2027-03-01')).toBeNull();
  });

  it("déduit l'état d'une publication", () => {
    const jour = '2026-12-01';
    expect(etatPublication({ jour, publieeLe: null }, '2026-12-02')).toBe('passee');
    expect(etatPublication({ jour, publieeLe: null }, jour)).toBe('a_relire');
    expect(etatPublication({ jour, publieeLe: new Date() }, '2026-12-02')).toBe('publiee');
  });

  it('refuse un thème hors des jours ouvrés et un texte vide', () => {
    const plan = {
      cible: 'Dirigeants fictifs',
      objectif: 'Des rendez-vous',
      debut: '2026-12-01',
      fin: '2027-02-28',
      themes,
    };
    expect(contenuPlanSchema.safeParse(plan).success).toBe(true);
    expect(
      contenuPlanSchema.safeParse({ ...plan, themes: [{ ...themes[0], jour: 6 }] }).success,
    ).toBe(false);
    expect(
      propositionSchema.safeParse({
        jour: '2026-12-01',
        theme: 'A',
        texte: '  ',
        visuel: null,
        sources: [],
        aVerifier: [],
        matiere: '',
      }).success,
    ).toBe(false);
  });
});
