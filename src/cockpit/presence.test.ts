import { describe, expect, it } from 'vitest';
import type { Evenement } from '../connecteurs/google/google.js';
import { lireNomPresence, mandatDuJour } from './presence.js';

const MANDATS = [
  { slug: 'verrerie-alpha', nomAgenda: 'Verrerie Alpha' },
  { slug: 'mandat-a', nomAgenda: 'Mandat A' },
];

let n = 0;
function evt(titre: string, debut: string, fin: string, journee = false): Evenement {
  n += 1;
  return {
    id: `e${n}`,
    titre,
    debut: new Date(debut),
    fin: new Date(fin),
    lieu: null,
    participants: [],
    journee,
    agenda: 'primary',
    couleur: null,
    lien: null,
  };
}

const journee = (titre: string, debut: string, fin: string) => evt(titre, debut, fin, true);

describe('lireNomPresence', () => {
  it('lit le nom du client dans « P - <client> x <SIMATIS> »', () => {
    expect(lireNomPresence('P - Verrerie Alpha x SIMATIS')).toBe('Verrerie Alpha');
  });

  it('ignore le complément après le nom', () => {
    expect(lireNomPresence('P - Verrerie Alpha x SIMATIS - Journée salon')).toBe('Verrerie Alpha');
  });

  it('ne tient pas compte de la casse ni des espaces autour du tiret', () => {
    expect(lireNomPresence('p-verrerie alpha X simatis')).toBe('verrerie alpha');
    expect(lireNomPresence('  P  -  Mandat A   x   SIMATIS')).toBe('Mandat A');
  });

  it('renvoie null pour un titre qui n’est pas une présence', () => {
    expect(lireNomPresence('Point Verrerie')).toBeNull();
    expect(lireNomPresence('P - Verrerie Alpha')).toBeNull();
  });
});

describe('mandatDuJour', () => {
  const presence = journee('P - Verrerie Alpha x SIMATIS', '2027-01-12', '2027-01-13');

  it('donne le mandat un jour de présence sur la journée entière', () => {
    const p = mandatDuJour([presence], MANDATS, '2027-01-12');
    expect(p.slug).toBe('verrerie-alpha');
    expect(p.evenement).toBe(presence);
    expect(p.inconnus).toEqual([]);
    expect(p.autres).toEqual([]);
  });

  it('ne compte pas le jour de la fin, exclusive pour une journée entière', () => {
    const p = mandatDuJour([presence], MANDATS, '2027-01-13');
    expect(p.slug).toBeNull();
    expect(p.evenement).toBeNull();
  });

  it('couvre chaque jour d’une présence sur plusieurs jours', () => {
    const e = journee('P - Verrerie Alpha x SIMATIS', '2027-01-12', '2027-01-15');
    expect(mandatDuJour([e], MANDATS, '2027-01-12').slug).toBe('verrerie-alpha');
    expect(mandatDuJour([e], MANDATS, '2027-01-14').slug).toBe('verrerie-alpha');
    expect(mandatDuJour([e], MANDATS, '2027-01-15').slug).toBeNull();
    expect(mandatDuJour([e], MANDATS, '2027-01-11').slug).toBeNull();
  });

  it('signale un nom inconnu au lieu de deviner', () => {
    const e = journee('P - Inconnue x SIMATIS', '2027-01-12', '2027-01-13');
    const p = mandatDuJour([e], MANDATS, '2027-01-12');
    expect(p.slug).toBeNull();
    expect(p.inconnus).toEqual(['Inconnue']);
  });

  it('retient une seule fois un même nom inconnu', () => {
    const e1 = journee('P - Inconnue x SIMATIS', '2027-01-12', '2027-01-13');
    const e2 = evt('p - inconnue x simatis', '2027-01-12T14:00:00Z', '2027-01-12T16:00:00Z');
    expect(mandatDuJour([e1, e2], MANDATS, '2027-01-12').inconnus).toEqual(['Inconnue']);
  });

  it('compare sans casse ni espaces superflus', () => {
    const e = journee('P - verrerie   ALPHA x SIMATIS', '2027-01-12', '2027-01-13');
    expect(mandatDuJour([e], MANDATS, '2027-01-12').slug).toBe('verrerie-alpha');
  });

  it('ignore les événements qui ne sont pas des présences', () => {
    const e = evt('Point Verrerie Alpha', '2027-01-12T09:00:00Z', '2027-01-12T10:00:00Z');
    const p = mandatDuJour([e], MANDATS, '2027-01-12');
    expect(p).toEqual({ slug: null, evenement: null, inconnus: [], autres: [] });
  });

  it('prend la journée entière quand une présence horaire d’un autre mandat existe', () => {
    const horaire = evt('P - Mandat A x SIMATIS', '2027-01-12T08:00:00Z', '2027-01-12T11:00:00Z');
    const p = mandatDuJour([horaire, presence], MANDATS, '2027-01-12');
    expect(p.slug).toBe('verrerie-alpha');
    expect(p.evenement).toBe(presence);
    expect(p.autres).toEqual(['mandat-a']);
  });

  it('prend la présence la plus longue entre deux présences horaires', () => {
    const courte = evt('P - Mandat A x SIMATIS', '2027-01-12T08:00:00Z', '2027-01-12T09:00:00Z');
    const longue = evt(
      'P - Verrerie Alpha x SIMATIS',
      '2027-01-12T13:00:00Z',
      '2027-01-12T17:00:00Z',
    );
    const p = mandatDuJour([courte, longue], MANDATS, '2027-01-12');
    expect(p.slug).toBe('verrerie-alpha');
    expect(p.autres).toEqual(['mandat-a']);
  });

  it('ne met pas le gagnant dans les autres quand un mandat a deux présences', () => {
    const matin = evt(
      'P - Verrerie Alpha x SIMATIS',
      '2027-01-12T08:00:00Z',
      '2027-01-12T11:00:00Z',
    );
    const soir = evt(
      'P - Verrerie Alpha x SIMATIS',
      '2027-01-12T13:00:00Z',
      '2027-01-12T14:00:00Z',
    );
    const p = mandatDuJour([matin, soir], MANDATS, '2027-01-12');
    expect(p.slug).toBe('verrerie-alpha');
    expect(p.autres).toEqual([]);
  });

  it('un mandat connu l’emporte même quand un nom inconnu est aussi présent', () => {
    const inconnue = journee('P - Inconnue x SIMATIS', '2027-01-12', '2027-01-13');
    const p = mandatDuJour([inconnue, presence], MANDATS, '2027-01-12');
    expect(p.slug).toBe('verrerie-alpha');
    expect(p.inconnus).toEqual(['Inconnue']);
  });

  describe('changement d’heure du 28 mars 2027 (Paris)', () => {
    // 00:30 à Paris, juste avant le passage à l’heure d’été : encore le 27 mars en UTC.
    const nuit = evt(
      'P - Verrerie Alpha x SIMATIS',
      '2027-03-27T23:30:00Z',
      '2027-03-28T10:00:00Z',
    );

    it('range un événement horaire dans le jour de Paris, pas celui d’UTC', () => {
      expect(mandatDuJour([nuit], MANDATS, '2027-03-28').slug).toBe('verrerie-alpha');
      expect(mandatDuJour([nuit], MANDATS, '2027-03-27').slug).toBeNull();
    });

    it('arrête la présence à minuit de Paris, qui tombe à 22:00 UTC ce jour-là', () => {
      const e = evt('P - Verrerie Alpha x SIMATIS', '2027-03-28T12:00:00Z', '2027-03-28T22:00:00Z');
      expect(mandatDuJour([e], MANDATS, '2027-03-28').slug).toBe('verrerie-alpha');
      expect(mandatDuJour([e], MANDATS, '2027-03-29').slug).toBeNull();
    });

    it('une présence qui déborde après minuit compte aussi le lendemain', () => {
      const e = evt('P - Verrerie Alpha x SIMATIS', '2027-03-28T21:30:00Z', '2027-03-28T22:30:00Z');
      expect(mandatDuJour([e], MANDATS, '2027-03-28').slug).toBe('verrerie-alpha');
      expect(mandatDuJour([e], MANDATS, '2027-03-29').slug).toBe('verrerie-alpha');
    });
  });
});
