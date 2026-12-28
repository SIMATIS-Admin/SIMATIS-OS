import { describe, expect, it } from 'vitest';
import type { CandidatCockpit } from '../../api.js';
import {
  choixParDefaut,
  choixPossibles,
  fenetreDeTemps,
  remplir,
  resteEnCours,
  type LigneCockpit,
} from './temps.js';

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

describe('remplir : les relances d’un même espace', () => {
  const mail = (id: string, c: Partial<CandidatCockpit> = {}) =>
    carte(id, 5, { mail: 'relance', personne: id, ...c });
  const vue = (l: LigneCockpit) =>
    l.genre === 'mails' ? [l.espace, l.taches.map((t) => t.id).join(), l.personnes] : l.id;

  it('forment une seule carte, à la place du premier mail, limitée au temps choisi', () => {
    const r = remplir([mail('m1'), carte('t', 10), mail('m2'), mail('m3'), mail('m4')], 25);
    expect(r.cartes.map(vue)).toEqual([['propre', 'm1,m2,m3', 3], 't']);
    expect(r.minutes).toBe(25);
    expect(r.plusTard.map(vue)).toEqual(['m4']);
  });

  it('ne mélangent pas les espaces, et comptent pour une carte sur cinq', () => {
    const autres = Array.from({ length: 4 }, (_, i) => carte(`t${i}`, 5));
    const r = remplir(
      [
        mail('a1'),
        mail('b1', { espace: 'mandat' }),
        ...autres,
        mail('a2'),
        mail('b2', { espace: 'mandat' }),
      ],
      480,
    );
    expect(r.cartes.map(vue)).toEqual([
      ['propre', 'a1,a2', 2],
      ['mandat', 'b1,b2', 2],
      't0',
      't1',
      't2',
    ]);
    expect(r.plusTard.map(vue)).toEqual(['t3']);
  });

  it('un mail sans personne liée ne se mêle jamais aux relances du même espace', () => {
    const autre = (id: string) => carte(id, 5, { mail: 'autre' });
    const r = remplir([autre('x1'), mail('m1'), autre('x2'), mail('m2'), autre('x3')], 20);
    expect(r.cartes.map((l) => (l.genre === 'mails' ? [l.mail, l.personnes] : l.id))).toEqual([
      ['autre', 2],
      ['relance', 2],
    ]);
    expect(r.plusTard.map(vue)).toEqual(['x3']);
    expect(new Set(r.cartes.map((l) => l.id)).size).toBe(2);
  });

  it('un mail seul reste une carte ordinaire', () => {
    expect(remplir([mail('m1'), carte('t', 5)], 60).cartes.map(vue)).toEqual(['m1', 't']);
  });

  it('deux tâches pour la même personne : un seul contact, un seul temps', () => {
    const personne = 'x';
    const r = remplir([mail('m1', { personne }), mail('m2'), mail('m3', { personne })], 10);
    expect(r.cartes.map(vue)).toEqual([['propre', 'm1,m2,m3', 2]]);
    expect(r.minutes).toBe(10);
  });

  it('une tâche trop longue rejoint la carte si la même personne y entre ensuite', () => {
    const x = { personne: 'x' };
    const r = remplir([mail('long', { ...x, minutes: 30 }), mail('m1', x), mail('m2')], 10);
    expect(r.cartes.map(vue)).toEqual([['propre', 'm1,long,m2', 2]]);
    expect(r.plusTard).toEqual([]);
  });

  it('le reste se regroupe dans « Plus tard », signalé comme une suite', () => {
    const r = remplir([mail('m1'), mail('m2'), mail('m3'), mail('m4')], 10);
    expect(r.plusTard.map(vue)).toEqual([['propre', 'm3,m4', 2]]);
    expect(r.plusTard[0]).toMatchObject({ suite: true, minutes: 10 });
    expect(r.plusTard[0]?.id).not.toBe(r.cartes[0]?.id);
  });
});

describe('resteEnCours', () => {
  it('déduit le temps déjà passé, jamais moins de zéro', () => {
    const c = { minutes: 30, depuis: a('09:00') };
    expect(resteEnCours(c, t('09:10'))).toBe(20);
    expect(resteEnCours(c, t('11:00'))).toBe(0);
    expect(resteEnCours(null, t('11:00'))).toBe(0);
  });

  it('les mails d’une campagne ont leur carte, une par campagne', () => {
    const mail = (id: string, campagne: string) => carte(id, 5, { mail: 'campagne', campagne });
    const r = remplir([mail('a', 'k1'), mail('b', 'k2'), mail('c', 'k1'), mail('d', 'k2')], 60);
    expect(
      r.cartes.map((c) => c.genre === 'mails' && [c.mail, c.campagne, c.taches.map((x) => x.id)]),
    ).toEqual([
      ['campagne', 'k1', ['a', 'c']],
      ['campagne', 'k2', ['b', 'd']],
    ]);
  });
});
