import { describe, expect, it } from 'vitest';
import {
  creneauPasse,
  creneauxCites,
  libelleCreneau,
  remplacerCreneaux,
} from './creneaux-cites.js';

const jours = (html: string, reference: string) =>
  creneauxCites(html, new Date(reference)).map((c) => c.debut.toISOString());

const MAIL =
  '<p>Bonjour Claire,</p><p>Je suis disponible :</p><ul><li>Mardi 24 novembre à 15:00</li><li>Mercredi 25 novembre à 14:30</li></ul><p>Bien à vous,</p>';

describe('Créneaux cités dans un mail', () => {
  it('relit les libellés écrits par l’OS, à l’heure de Paris', () => {
    const debut = new Date('2026-11-24T14:00:00Z');
    expect(libelleCreneau(debut)).toBe('Mardi 24 novembre à 15:00');
    expect(jours(MAIL, '2026-11-17T08:00:00Z')).toEqual([
      '2026-11-24T14:00:00.000Z',
      '2026-11-25T13:30:00.000Z',
    ]);
  });

  it('accepte les écritures de Claude et de Marc', () => {
    for (const ligne of [
      'jeudi 12 novembre à 9h30',
      '• Jeudi 12 novembre 2026, 9 h 30',
      '- jeudi 12 novembre, 09:30.',
      '<b>Jeudi 12 novembre</b> à&nbsp;9h30 ;',
    ])
      expect(jours(`<p>${ligne}</p>`, '2026-11-02T08:00:00Z')).toEqual([
        '2026-11-12T08:30:00.000Z',
      ]);
    expect(jours('<li>Vendredi 1er janvier à 9h</li>', '2026-12-28T08:00:00Z')).toEqual([
      '2027-01-01T08:00:00.000Z',
    ]);
  });

  it('lit aussi un texte simple, une ligne par créneau', () => {
    expect(jours('Par exemple :\n• mardi 24 novembre à 15h\n\nBien à vous,', '2026-11-17T08:00:00Z')).toEqual(
      ['2026-11-24T14:00:00.000Z'],
    );
  });

  it('ignore une date citée dans une phrase : ce n’est pas une proposition', () => {
    for (const phrase of [
      '<p>Suite à notre échange du jeudi 12 novembre à 9h30, je reviens vers vous.</p>',
      '<p>Nous nous sommes vus jeudi 12 novembre à 9h30.</p>',
      '<p>Jeudi 12 novembre à 9h30, nous parlions de vos devis.</p>',
      '<p>jeudi prochain à 9h30</p>',
    ])
      expect(creneauxCites(phrase, new Date('2026-12-28T08:00:00Z'))).toEqual([]);
  });

  it('déduit l’année du jour de la semaine, et ignore une date qui n’existe pas', () => {
    // Lu en janvier : « mardi 24 novembre » est celui de l’année passée, pas de la suivante.
    expect(jours(MAIL, '2027-01-04T08:00:00Z')[0]).toBe('2026-11-24T14:00:00.000Z');
    // Écrit en décembre : « mardi 12 janvier » est à venir.
    expect(jours('<li>Mardi 12 janvier à 10:00</li>', '2026-12-28T08:00:00Z')).toEqual([
      '2027-01-12T09:00:00.000Z',
    ]);
    expect(jours('<li>Lundi 31 février à 10:00</li>', '2026-12-28T08:00:00Z')).toEqual([]);
    expect(jours('<li>Lundi 4 janvier 2028 à 10:00</li>', '2026-12-28T08:00:00Z')).toEqual([]);
  });

  it('nomme le premier créneau passé, et rien quand tous sont à venir', () => {
    expect(creneauPasse(MAIL, new Date('2026-11-24T13:59:00Z'))).toBeNull();
    expect(creneauPasse(MAIL, new Date('2026-11-24T14:01:00Z'))).toBe('Mardi 24 novembre à 15:00');
    expect(creneauPasse('<p>Bonjour</p>', new Date())).toBeNull();
  });

  it('remplace les créneaux un pour un sans toucher au reste', () => {
    expect(
      remplacerCreneaux(MAIL, ['Lundi 11 janvier à 09:30', 'Mardi 12 janvier à 14:00', 'En trop']),
    ).toBe(
      '<p>Bonjour Claire,</p><p>Je suis disponible :</p><ul><li>Lundi 11 janvier à 09:30</li><li>Mardi 12 janvier à 14:00</li></ul><p>Bien à vous,</p>',
    );
  });

  it('garde les puces et la mise en forme écrites dans la ligne', () => {
    expect(
      remplacerCreneaux('<p>Possible :<br>- mardi 24 novembre à 15h<br>Merci</p>', [
        'Lundi 11 janvier à 09:30',
      ]),
    ).toBe('<p>Possible :<br>- Lundi 11 janvier à 09:30<br>Merci</p>');
  });

  it('retire la ligne d’un créneau qui n’a pas de remplaçant', () => {
    expect(remplacerCreneaux(MAIL, ['Lundi 11 janvier à 09:30'])).toBe(
      '<p>Bonjour Claire,</p><p>Je suis disponible :</p><ul><li>Lundi 11 janvier à 09:30</li></ul><p>Bien à vous,</p>',
    );
  });
});
