import { describe, expect, it } from 'vitest';
import type { CandidatCockpit } from '../../api.js';
import { choixParDefaut, choixPossibles, fenetreDeTemps, remplir, resteEnCours } from './temps.js';

const a = (heure: string) => `2027-01-12T${heure}:00.000Z`;
const t = (heure: string) => Date.parse(a(heure));
const heures = { debut: a('08:00'), fin: a('17:00') };
const rdv = (debut: string, fin: string, reserve = false) => ({
  titre: `RDV ${debut}`,
  debut: a(debut),
  fin: a(fin),
  reserve,
});
const carte = (id: string, minutes: number, c: Partial<CandidatCockpit> = {}): CandidatCockpit => ({
  id,
  genre: 'tache',
  sourceId: id,
  espace: 'propre',
  titre: id,
  minutes,
  estimee: false,
  urgence: null,
  echeance: null,
  ...c,
});

describe('fenetreDeTemps', () => {
  it('va jusqu’au prochain vrai rendez-vous, même au milieu d’un créneau réservé', () => {
    const agenda = [rdv('08:00', '12:00', true), rdv('10:00', '10:30')];
    const f = fenetreDeTemps({ agenda, heures }, t('09:00'));
    expect(f).toMatchObject({ enRdv: null, borne: t('10:00'), minutes: 60 });
    expect(choixPossibles(f)).toEqual([15, 30, 'borne']);
    expect(choixParDefaut(f)).toBe('borne');
  });

  it('sans rendez-vous, va jusqu’à la fin des heures de travail', () => {
    expect(fenetreDeTemps({ agenda: [], heures }, t('16:20')).minutes).toBe(40);
    // Un rendez-vous du soir ne prolonge pas la journée.
    const soir = fenetreDeTemps({ agenda: [rdv('19:00', '20:00')], heures }, t('16:20'));
    expect(soir.minutes).toBe(40);
  });

  it('pendant un rendez-vous, part de sa fin, et de la fin du suivant s’ils s’enchaînent', () => {
    const agenda = [rdv('09:00', '10:00'), rdv('10:00', '10:30'), rdv('11:00', '12:00')];
    const f = fenetreDeTemps({ agenda, heures }, t('09:15'));
    expect(f.enRdv?.titre).toBe('RDV 09:00');
    expect(f.prochain?.titre).toBe('RDV 11:00');
    expect(f.minutes).toBe(30);
  });

  it('ne propose pas une durée qui dépasse la borne', () => {
    const f = fenetreDeTemps({ agenda: [rdv('09:20', '10:00')], heures }, t('09:00'));
    expect(choixPossibles(f)).toEqual([15, 'borne']);
    const bref = fenetreDeTemps({ agenda: [rdv('09:10', '10:00')], heures }, t('09:00'));
    expect(choixPossibles(bref)).toEqual(['borne']);
  });

  it('après les heures de travail, propose 15 et 30 min sans viser la journée', () => {
    const f = fenetreDeTemps({ agenda: [], heures }, t('18:00'));
    expect(f.minutes).toBeNull();
    expect(choixPossibles(f)).toEqual([15, 30]);
    expect(choixParDefaut(f)).toBe(30);
  });
});

describe('remplir', () => {
  it('prend dans l’ordre ce qui tient et saute ce qui est trop long', () => {
    const r = remplir([carte('a', 20), carte('long', 60), carte('b', 10)], 30);
    expect(r.cartes.map((c) => c.id)).toEqual(['a', 'b']);
    expect(r.plusTard.map((c) => c.id)).toEqual(['long']);
    expect(r.minutes).toBe(30);
  });

  it('s’arrête à cinq cartes', () => {
    const r = remplir(
      Array.from({ length: 8 }, (_, i) => carte(`c${i}`, 5)),
      480,
    );
    expect(r.cartes).toHaveLength(5);
    expect(r.plusTard).toHaveLength(3);
  });

  it('met les urgences écartées en tête de « Plus tard »', () => {
    const r = remplir([carte('a', 15), carte('b', 15), carte('u', 60, { urgence: 'retard' })], 15);
    expect(r.urgentes.map((c) => c.id)).toEqual(['u']);
    expect(r.plusTard.map((c) => c.id)).toEqual(['u', 'b']);
  });

  it('un temps nul ou négatif ne prend rien', () => {
    expect(remplir([carte('a', 5)], -10).cartes).toEqual([]);
  });
});

describe('resteEnCours', () => {
  it('déduit le temps déjà passé, jamais moins de zéro', () => {
    const c = { minutes: 30, depuis: a('09:00') };
    expect(resteEnCours(c, t('09:10'))).toBe(20);
    expect(resteEnCours(c, t('11:00'))).toBe(0);
    expect(resteEnCours(null, t('11:00'))).toBe(0);
  });
});
