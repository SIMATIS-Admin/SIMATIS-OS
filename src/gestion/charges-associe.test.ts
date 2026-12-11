import { describe, expect, it } from 'vitest';
import { mouvementsRemboursementsDepenses, mouvementsTva } from './charges-associe.js';
import type { OccurrenceRevenu } from './revenus.js';
import type { OccurrenceVue } from './service.js';

// Données fictives : aucun client, montant ni taux réels.
const dep = (
  o: Partial<OccurrenceVue> & { date: string; montantTtcCents: number },
): OccurrenceVue => ({
  depenseId: 'd1',
  cle: `d1|${o.date}`,
  libelle: 'Dépense fictive',
  categorie: null,
  etat: 'a_venir',
  statut: 'prevue',
  recurrente: false,
  payeur: 'societe',
  tvaCents: null,
  affectations: [],
  refacturable: false,
  justificatif: null,
  ...o,
});
const rec = (
  o: Partial<OccurrenceRevenu> & { date: string; montantHtCents: number },
): OccurrenceRevenu => ({
  revenuId: 'r1',
  cle: `r1|${o.date}`,
  libelle: 'Recette fictive',
  type: 'commission',
  mandat: null,
  certitude: 'certaine',
  dateEncaissement: null,
  etat: 'prevue',
  referenceFacture: null,
  recurrente: false,
  depenseId: null,
  tvaCents: null,
  ...o,
});
const p = { soldeDate: null, aujourdhui: '2027-01-12', fin: '2027-03-31' };

describe('mouvementsTva', () => {
  it('reverse la TVA collectée moins la déductible, le 20 du mois suivant', () => {
    const r = mouvementsTva(
      [rec({ date: '2027-01-20', montantHtCents: 100_000, tvaCents: 20_000 })],
      [dep({ date: '2027-01-25', montantTtcCents: 60_000, tvaCents: 10_000 })],
      p,
    );
    expect(r.mouvements).toHaveLength(1);
    expect(r.mouvements[0]).toMatchObject({
      date: '2027-02-20',
      sens: 'sortie',
      nature: 'depense',
      montantCents: 10_000,
      ref: 'tva:2027-01',
      estime: true,
    });
    expect(r.mouvements[0]!.note).toContain('exigibilité à confirmer');
  });

  it('un mois en crédit de TVA ne fait rien sortir', () => {
    const r = mouvementsTva(
      [rec({ date: '2027-01-20', montantHtCents: 10_000, tvaCents: 2_000 })],
      [dep({ date: '2027-01-25', montantTtcCents: 60_000, tvaCents: 10_000 })],
      p,
    );
    expect(r.mouvements).toEqual([]);
  });

  it('une ligne sans TVA renseignée compte pour zéro et est signalée', () => {
    const r = mouvementsTva(
      [rec({ date: '2027-01-20', montantHtCents: 100_000, tvaCents: null })],
      [dep({ date: '2027-01-25', montantTtcCents: 60_000, tvaCents: null })],
      p,
    );
    expect(r.mouvements).toEqual([]);
    expect(r.sansTva).toBe(2);
  });

  it('ne projette que les échéances postérieures au solde', () => {
    const recettes = [rec({ date: '2026-12-10', montantHtCents: 100_000, tvaCents: 20_000 })];
    expect(mouvementsTva(recettes, [], p).mouvements.map((m) => m.date)).toEqual(['2027-01-20']);
    expect(mouvementsTva(recettes, [], { ...p, soldeDate: '2027-01-31' }).mouvements).toEqual([]);
  });

  it('ignore la TVA d’une dépense avancée par l’associé, comme le suivi de TVA', () => {
    const r = mouvementsTva(
      [rec({ date: '2027-01-20', montantHtCents: 100_000, tvaCents: 20_000 })],
      [dep({ date: '2027-01-25', montantTtcCents: 12_000, tvaCents: 2_000, payeur: 'associe' })],
      p,
    );
    expect(r.mouvements[0]!.montantCents).toBe(20_000);
  });

  it('range la dépense dans le mois de son échéance d’origine', () => {
    const r = mouvementsTva(
      [rec({ date: '2027-02-10', montantHtCents: 100_000, tvaCents: 20_000 })],
      // Déplacée en février, mais due en janvier : sa TVA se déduit en janvier.
      [
        dep({
          date: '2027-02-02',
          cle: 'd1|2027-01-28',
          montantTtcCents: 60_000,
          tvaCents: 10_000,
        }),
      ],
      p,
    );
    expect(r.mouvements.map((m) => [m.ref, m.montantCents])).toEqual([['tva:2027-02', 20_000]]);
  });

  it('laisse de côté les lignes ignorées', () => {
    const r = mouvementsTva(
      [rec({ date: '2027-01-20', montantHtCents: 100_000, tvaCents: 20_000, etat: 'ignoree' })],
      [],
      p,
    );
    expect(r.mouvements).toEqual([]);
  });
});

describe('mouvementsRemboursementsDepenses', () => {
  it('rembourse en fin de mois, TTC, une dépense avancée par l’associé', () => {
    const r = mouvementsRemboursementsDepenses(
      [dep({ date: '2027-01-05', montantTtcCents: 40_000, payeur: 'associe' })],
      p,
    );
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({
      date: '2027-01-31',
      sens: 'sortie',
      nature: 'depense',
      montantCents: 40_000,
      ref: 'remboursement:depense:d1|2027-01-05',
      estime: true,
    });
  });

  it('laisse de côté les dépenses de la société et les occurrences ignorées', () => {
    expect(
      mouvementsRemboursementsDepenses(
        [
          dep({ date: '2027-01-05', montantTtcCents: 40_000, payeur: 'societe' }),
          dep({ date: '2027-01-06', montantTtcCents: 40_000, payeur: 'associe', etat: 'ignoree' }),
        ],
        p,
      ),
    ).toEqual([]);
  });

  it('ne projette que les remboursements postérieurs au solde et antérieurs à la fin', () => {
    const decembre = dep({ date: '2026-12-05', montantTtcCents: 40_000, payeur: 'associe' });
    const avril = dep({ date: '2027-04-02', montantTtcCents: 40_000, payeur: 'associe' });
    expect(
      mouvementsRemboursementsDepenses([decembre, avril], { ...p, soldeDate: '2026-12-20' }).map(
        (m) => m.date,
      ),
    ).toEqual(['2026-12-31']);
    expect(
      mouvementsRemboursementsDepenses([decembre, avril], { ...p, soldeDate: '2027-01-15' }),
    ).toEqual([]);
  });
});
