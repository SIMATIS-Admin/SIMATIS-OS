import { describe, expect, it } from 'vitest';
import { frise, nomCourt } from './journee.js';

const a = (heure: string) => `2027-01-12T${heure}:00.000Z`;
const t = (heure: string) => Date.parse(a(heure));
const heures = { debut: a('08:00'), fin: a('17:00') };
const rdv = (titre: string, debut: string, fin: string, reserve = false) => ({
  titre,
  debut: a(debut),
  fin: a(fin),
  reserve,
  lien: reserve ? null : `#/propre/fiche/rdv/${titre}`,
});

describe('nomCourt', () => {
  it.each([
    ['V - Nordalis x Marc - Diagnostic', 'Nordalis', 'Diagnostic'],
    ['V - Nordalis x Marc', 'Nordalis', null],
    ['R - Nordalis - Point de janvier', 'Nordalis', 'Point de janvier'],
    ['V-Nordalis x Marc - Suite - mars', 'Nordalis', 'Suite - mars'],
    ['V - Bois x Fer x Marc', 'Bois', null],
    ['v -  Atelier  Saint-Clair  X Marc', 'Atelier Saint-Clair', null],
    ['Point équipe', 'Point équipe', null],
    ['E-commerce : revue', 'E-commerce : revue', null],
    ['Nordalis x Marc', 'Nordalis x Marc', null],
    ['V - ', 'V -', null],
    ['  ', 'Rendez-vous', null],
  ])('« %s »', (titre, nom, motif) => {
    expect(nomCourt(titre)).toEqual({ nom, motif });
  });
});

describe('frise', () => {
  const vue = (agenda: ReturnType<typeof rdv>[], maintenant: string) =>
    frise({ agenda, heures }, t(maintenant)).map((b) =>
      b.genre === 'libre'
        ? `${b.reserve ? 'réservé' : 'libre'} ${b.minutes}`
        : b.genre === 'maintenant'
          ? 'maintenant'
          : `${b.genre} ${b.nom}`,
    );

  it('arrondit le temps libre aux cinq minutes, sans compter les secondes', () => {
    const agenda = [rdv('V - Nordalis x Marc', '10:10', '11:00')];
    expect(frise({ agenda, heures }, t('09:00') + 50_000)[1]).toMatchObject({ minutes: 70 });
    expect(vue([rdv('V - Nordalis x Marc', '10:14', '11:00')], '09:00')).toEqual([
      'maintenant',
      'libre 70',
      'rdv Nordalis',
      'libre 360',
    ]);
  });

  it('montre les passés, l’heure, puis les rendez-vous et le temps entre eux', () => {
    const agenda = [
      rdv('Hier soir', '07:00', '08:00'),
      rdv('Un', '10:00', '11:00'),
      rdv('Deux', '14:00', '15:00'),
    ];
    expect(vue(agenda, '09:20')).toEqual([
      'passe Hier soir',
      'maintenant',
      'libre 40',
      'rdv Un',
      'libre 180',
      'rdv Deux',
      'libre 120',
    ]);
  });

  it('pendant un rendez-vous, le trait passe juste au-dessus', () => {
    expect(vue([rdv('Un', '09:00', '10:00')], '09:30')).toEqual([
      'maintenant',
      'rdv Un',
      'libre 420',
    ]);
  });

  it('se chevauchent ou se suivent de près : aucun trou inventé', () => {
    const agenda = [
      rdv('Long', '09:00', '12:00'),
      rdv('Dedans', '10:00', '10:30'),
      rdv('Collé', '12:05', '17:00'),
    ];
    expect(vue(agenda, '08:55')).toEqual(['maintenant', 'rdv Long', 'rdv Dedans', 'rdv Collé']);
  });

  it('le temps réservé se lit à part du temps libre, et ne se compte qu’une fois', () => {
    const agenda = [
      rdv('B - Marc - Commerce', '09:00', '12:00', true),
      rdv('Un', '10:00', '11:00'),
      rdv('Deux', '15:00', '16:00'),
    ];
    expect(vue(agenda, '09:00')).toEqual([
      'maintenant',
      'réservé 60',
      'rdv Un',
      'réservé 60',
      'libre 180',
      'rdv Deux',
      'libre 60',
    ]);
    const memeHeure = [
      rdv('B - Marc - Commerce', '10:00', '11:00', true),
      rdv('B - Marc - Marketing', '10:00', '11:00', true),
    ];
    expect(vue(memeHeure, '09:00')).toEqual(['maintenant', 'libre 60', 'réservé 60', 'libre 360']);
  });

  it('le soir, ne compte plus de temps libre', () => {
    expect(vue([], '18:00')).toEqual(['maintenant']);
    expect(vue([rdv('Dîner', '19:00', '21:00')], '18:00')).toEqual(['maintenant', 'rdv Dîner']);
  });

  it('la hauteur suit la durée, dans des bornes lisibles', () => {
    const hauteurs = frise(
      { agenda: [rdv('Bref', '10:00', '10:15'), rdv('Long', '11:00', '16:00')], heures },
      t('09:00'),
    ).flatMap((b) => ('hauteur' in b ? [b.hauteur] : []));
    expect(hauteurs).toEqual([45, 56, 34, 160, 45]);
  });
});
