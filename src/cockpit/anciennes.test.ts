import { describe, expect, it } from 'vitest';
import { combien, etaler, trier } from './anciennes.js';
import type { TacheCandidate } from './selection.js';

const JOUR = '2027-01-12';
const le = (jour: string, heure = '11:00') => new Date(`${jour}T${heure}:00Z`);
const tache = (id: string, t: Partial<TacheCandidate> = {}): TacheCandidate => ({
  id,
  titre: `Tâche ${id}`,
  type: 'tache',
  echeance: le(JOUR),
  creeeLe: le('2027-01-10'),
  dureeMinutes: null,
  slug: 'propre',
  avecHeure: false,
  echeanceChoisie: false,
  contactId: null,
  opportuniteId: null,
  entrepriseId: null,
  personneId: null,
  campagneId: null,
  devisId: null,
  relance: null,
  notes: null,
  ...t,
});
const mail = (id: string, personneId: string, t: Partial<TacheCandidate> = {}) =>
  tache(id, { titre: `Relancer ${id}`, type: 'email', personneId, relance: 'attendue', ...t });
const routine = (max: number) => ({ propre: { max } });
const ids = (taches: TacheCandidate[]) => taches.map((t) => t.id);

describe('trier les tâches anciennes', () => {
  it('une relance à froid retourne à sa campagne, quel que soit son âge', () => {
    const t = trier(
      [
        tache('froide', { type: 'email', titre: 'Relance à froid (MAIL), touche 2 : Ana Fictive' }),
        tache('en-campagne', {
          type: 'email',
          titre: 'Relance à froid (MAIL), touche 3 : Léo Fictif',
          campagneId: 'k',
          creeeLe: le('2026-10-01'),
        }),
      ],
      {},
      JOUR,
    );
    expect(ids(t.froides)).toEqual(['froide', 'en-campagne']);
    expect(t.contacts).toEqual([]);
    expect(t.aRegarder).toEqual([]);
  });

  it('ce qui est prêt à valider, en campagne ou dans l’agenda ne se trie pas', () => {
    const vieille = { creeeLe: le('2026-10-01'), echeance: le('2026-12-01') };
    const t = trier(
      [
        mail('prete', 'p1', { ...vieille, relance: 'prete' }),
        mail('froide-prete', 'p3', {
          ...vieille,
          relance: 'prete',
          titre: 'Relance à froid (MAIL), touche 2 : Ana Fictive',
        }),
        mail('campagne', 'p2', { ...vieille, relance: null, campagneId: 'k' }),
        tache('reunion', { ...vieille, type: 'reunion' }),
        tache('dejeuner', { ...vieille, type: 'dejeuner' }),
      ],
      routine(3),
      JOUR,
    );
    expect(combien(t)).toBe(0);
  });

  it('les contacts ne se trient qu’au-delà de ce que Claude prépare en un jour', () => {
    const taches = [
      mail('prete', 'p0', { relance: 'prete' }),
      mail('a', 'p1'),
      mail('a-bis', 'p1'),
      mail('b', 'p2'),
    ];
    // Trois places, une déjà prise : les deux personnes tiennent aujourd'hui.
    expect(trier(taches, routine(3), JOUR).contacts).toEqual([]);
    const t = trier([...taches, mail('c', 'p3')], routine(3), JOUR);
    expect(t.contacts).toHaveLength(1);
    expect(t.contacts[0]).toMatchObject({ slug: 'propre', max: 3, places: 2, claude: true });
    expect(t.contacts[0]?.personnes.map((p) => [p.id, ids(p.taches)])).toEqual([
      ['p1', ['a', 'a-bis']],
      ['p2', ['b']],
      ['p3', ['c']],
    ]);
    // Une personne compte pour une, même avec deux tâches.
    expect(combien(t)).toBe(3);
  });

  it('sans la routine, les mails à écrire s’étalent aussi, espace par espace', () => {
    const lot = (slug: string, n: number) =>
      Array.from({ length: n }, (_, i) =>
        mail(`${slug}-${i}`, `${slug}-p${i}`, { slug, relance: null }),
      );
    const t = trier([...lot('propre', 9), ...lot('mandat', 2)], {}, JOUR);
    expect(t.contacts).toHaveLength(1);
    expect(t.contacts[0]).toMatchObject({ slug: 'propre', max: 8, places: 8, claude: false });
  });

  it('avec la routine, un mail qu’elle ne préparera pas se regarde s’il est ancien', () => {
    const t = trier(
      [
        mail('ancien', 'p1', { relance: null, echeance: le('2026-12-01') }),
        mail('recent', 'p2', { relance: null }),
      ],
      routine(3),
      JOUR,
    );
    expect(ids(t.aRegarder)).toEqual(['ancien']);
  });

  it('un mail qui n’est pas une relance ne s’étale jamais', () => {
    const devis = Array.from({ length: 9 }, (_, i) =>
      mail(`d${i}`, `p${i}`, { relance: null, titre: 'Envoyer le devis' }),
    );
    expect(combien(trier(devis, {}, JOUR))).toBe(0);
  });

  it('à regarder : plus de 7 jours de retard, ou plus de 30 jours d’âge et déjà repoussée', () => {
    const repoussee = { echeanceChoisie: true };
    const t = trier(
      [
        tache('retard-7', { echeance: le('2027-01-05'), creeeLe: le('2027-01-02') }),
        tache('retard-8', { echeance: le('2027-01-04'), creeeLe: le('2027-01-02') }),
        tache('age-30', { ...repoussee, creeeLe: le('2026-12-13') }),
        tache('age-31', { ...repoussee, creeeLe: le('2026-12-12') }),
        tache('prevue-de-loin', { creeeLe: le('2026-10-01') }),
        tache('du-jour'),
      ],
      {},
      JOUR,
    );
    expect(ids(t.aRegarder)).toEqual(['retard-8', 'age-31']);
  });

  it('une tâche à heure fixée du jour ne se trie pas ; dépassée, si', () => {
    const vieille = { avecHeure: true, echeanceChoisie: true, creeeLe: le('2026-10-01') };
    const t = trier(
      [tache('ce-jour', vieille), tache('passee', { ...vieille, echeance: le('2027-01-02') })],
      {},
      JOUR,
    );
    expect(ids(t.aRegarder)).toEqual(['passee']);
  });
});

describe('etaler', () => {
  const jours = ['2027-01-12', '2027-01-14', '2027-01-15'];
  const parJour = (r: Map<string, string>) =>
    jours.map((j) => [...r].filter(([, x]) => x === j).map(([e]) => e));

  it('remplit chaque jour dans l’ordre, en tenant compte de ce qui y est déjà', () => {
    const r = etaler({
      elements: ['a', 'b', 'c', 'd', 'e'],
      max: 2,
      pris: new Map([
        ['2027-01-12', 1],
        ['2027-01-15', 3],
      ]),
      jours,
    });
    // Le dernier jour, déjà plein, reçoit ce qui ne tient nulle part.
    expect(parJour(r)).toEqual([['a'], ['b', 'c'], ['d', 'e']]);
  });

  it('sans jour travaillé devant soi, rien ne bouge', () => {
    expect(etaler({ elements: ['a'], max: 2, pris: new Map(), jours: [] }).size).toBe(0);
  });
});
