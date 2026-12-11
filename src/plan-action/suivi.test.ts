import { describe, expect, it } from 'vitest';
import type { PlanComplet } from './service.js';
import { aujourdhuiParis, calculerSuivi } from './suivi.js';

// Un plan minimal : seuls les champs que le suivi lit comptent.
const action = (o: Record<string, unknown>) =>
  ({
    id: 'a',
    ref: '1.1',
    titre: 'Action',
    fin: null,
    debut: null,
    continue: false,
    statut: 'a_venir',
    parentId: null,
    ...o,
  }) as unknown as PlanComplet['actions'][number];
const jalon = (o: Record<string, unknown>) =>
  ({
    id: 'j',
    libelle: 'Jalon',
    date: '2027-06-01',
    type: 'jalon',
    atteintLe: null,
    ...o,
  }) as unknown as PlanComplet['jalons'][number];
const plan = (actions: PlanComplet['actions'], jalons: PlanComplet['jalons'] = []) =>
  ({
    plan: {},
    phases: [],
    acteurs: [],
    chantiers: [],
    actions,
    responsabilites: [],
    jalons,
  }) as unknown as PlanComplet;

const AUJOURDHUI = '2027-03-15';

describe('suivi du plan : retards', () => {
  it('un plan vide donne des zéros, sans planter', () => {
    const s = calculerSuivi(plan([]), AUJOURDHUI);
    expect(s.avancement).toEqual({ faites: 0, total: 0, pourcentage: 0 });
    expect(s.retards).toEqual([]);
    expect(s.jalonsManques).toEqual([]);
    expect(s.prochainsJalons).toEqual([]);
  });

  it('une action dont la fin est passée et non faite est en retard, avec ses jours de retard', () => {
    const s = calculerSuivi(plan([action({ fin: '2027-03-10', statut: 'en_cours' })]), AUJOURDHUI);
    expect(s.retards).toEqual([{ ref: '1.1', titre: 'Action', fin: '2027-03-10', jours: 5 }]);
  });

  it('faite, abandonnée, continue ou sans fin : jamais en retard', () => {
    const s = calculerSuivi(
      plan([
        action({ id: '1', ref: '1.1', fin: '2027-01-01', statut: 'faite' }),
        action({ id: '2', ref: '1.2', fin: '2027-01-01', statut: 'abandonnee' }),
        action({ id: '3', ref: '1.3', fin: '2027-01-01', continue: true }),
        action({ id: '4', ref: '1.4', fin: null }),
      ]),
      AUJOURDHUI,
    );
    expect(s.retards).toEqual([]);
  });

  it('la fin le jour même n’est pas un retard', () => {
    const s = calculerSuivi(plan([action({ fin: AUJOURDHUI })]), AUJOURDHUI);
    expect(s.retards).toEqual([]);
  });

  it('une sous-action en retard compte pour elle-même, les plus en retard d’abord', () => {
    const s = calculerSuivi(
      plan([
        action({ id: '1', ref: '1.1', fin: '2027-03-14' }),
        action({ id: '2', ref: '1.1.1', parentId: '1', fin: '2027-02-01', statut: 'bloquee' }),
      ]),
      AUJOURDHUI,
    );
    expect(s.retards.map((r) => r.ref)).toEqual(['1.1.1', '1.1']);
  });

  it('l’avancement compte les actions faites sur les actions non abandonnées', () => {
    const s = calculerSuivi(
      plan([
        action({ id: '1', ref: '1.1', statut: 'faite' }),
        action({ id: '2', ref: '1.2', statut: 'en_cours' }),
        action({ id: '3', ref: '1.3', statut: 'abandonnee' }),
        action({ id: '4', ref: '1.4', statut: 'faite' }),
      ]),
      AUJOURDHUI,
    );
    expect(s.avancement).toEqual({ faites: 2, total: 3, pourcentage: 67 });
  });
});

describe('suivi du plan : jalons', () => {
  it('un jalon passé non atteint est manqué ; atteint, il ne l’est plus', () => {
    const s = calculerSuivi(
      plan(
        [],
        [
          jalon({ id: '1', libelle: 'Bilan', date: '2027-03-01' }),
          jalon({ id: '2', libelle: 'Revue', date: '2027-02-01', atteintLe: '2027-02-02' }),
        ],
      ),
      AUJOURDHUI,
    );
    expect(s.jalonsManques).toEqual([{ libelle: 'Bilan', date: '2027-03-01', jours: 14 }]);
  });

  it('les prochains jalons : à venir et non atteints, dans l’ordre, cinq au plus', () => {
    const s = calculerSuivi(
      plan(
        [],
        [
          jalon({ id: '1', libelle: 'J6', date: '2027-09-01' }),
          jalon({ id: '2', libelle: 'J1', date: '2027-03-15' }),
          jalon({ id: '3', libelle: 'J2', date: '2027-04-01', type: 'bilan' }),
          jalon({ id: '4', libelle: 'J3', date: '2027-05-01' }),
          jalon({ id: '5', libelle: 'J4', date: '2027-06-01' }),
          jalon({ id: '6', libelle: 'J5', date: '2027-07-01' }),
          jalon({ id: '7', libelle: 'Déjà', date: '2027-04-10', atteintLe: '2027-03-01' }),
        ],
      ),
      AUJOURDHUI,
    );
    expect(s.prochainsJalons.map((j) => j.libelle)).toEqual(['J1', 'J2', 'J3', 'J4', 'J5']);
    expect(s.prochainsJalons[1]).toEqual({ libelle: 'J2', date: '2027-04-01', type: 'bilan' });
  });
});

describe('aujourd’hui à Paris', () => {
  it('rend un jour AAAA-MM-JJ', () => {
    expect(aujourdhuiParis()).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
  it('passe au jour suivant à minuit heure de Paris, pas à minuit UTC', () => {
    // 23 h 30 UTC le 14 mars 2027 = 00 h 30 le 15 à Paris (heure d’hiver, UTC+1).
    expect(aujourdhuiParis(new Date('2027-03-14T23:30:00Z'))).toBe('2027-03-15');
  });
});
