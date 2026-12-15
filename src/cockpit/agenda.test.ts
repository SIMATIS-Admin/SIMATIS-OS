import { describe, expect, it } from 'vitest';
import type { Evenement } from '../connecteurs/google/google.js';
import { classerEvenement, estJourOff, prochainJourTravaille } from './agenda.js';

const classer = (titre: string, journee = false) => classerEvenement({ titre, journee }, 'Marc');
const entier = (titre: string, debut: string, fin: string): Evenement => ({
  id: titre,
  titre,
  debut: new Date(`${debut}T00:00:00Z`),
  fin: new Date(`${fin}T00:00:00Z`),
  lieu: null,
  participants: [],
  journee: true,
  agenda: 'primary',
  couleur: null,
  lien: null,
});

describe('classerEvenement', () => {
  it.each(['V - Marc', 'B - Marc', 'v-marc', '  B  -  MARC  ', 'B - Marc - Dossiers'])(
    '« %s » est un créneau réservé, sans thème connu',
    (titre) => expect(classer(titre)).toEqual({ genre: 'reserve' }),
  );
  it.each(['B - Marc - Commerce', 'B - Marc - Prospection', 'V - Marc - action commerciale'])(
    '« %s » est un créneau réservé au commerce',
    (titre) => expect(classer(titre)).toEqual({ genre: 'reserve', theme: 'commerce' }),
  );
  it.each([
    'V - Marc x Client Fictif',
    'V - Client Fictif x Marc',
    'V - Marc Dupont',
    'V - Marc-Antoine Dupont',
    'V - Marcel',
    'B - Salle 2',
    'Point avec Marc',
    'Marc off',
  ])('« %s », avec une heure, est un vrai rendez-vous', (titre) =>
    expect(classer(titre)).toEqual({ genre: 'rdv' }),
  );
  it('une invitation « P - » reste une présence, même sur la journée', () => {
    expect(classer('P - Verrerie Alpha x Simatis')).toEqual({ genre: 'presence' });
    expect(classer('P - Verrerie Alpha x Simatis', true)).toEqual({ genre: 'presence' });
  });
  it.each(['Marc off', 'OFF', 'Congés', 'Vacances', 'Marc - congé', 'Vacances de Marc'])(
    'journée entière « %s » : jour off',
    (titre) => expect(classer(titre, true)).toEqual({ genre: 'off' }),
  );
  it.each(['Vacances de Noël', 'Léa off', 'Congés Léa', 'Salon fictif', 'Official day'])(
    'journée entière « %s » : ignorée',
    (titre) => expect(classer(titre, true)).toEqual({ genre: 'ignore' }),
  );
  it('tient compte du prénom réglé, accents compris', () => {
    expect(classerEvenement({ titre: 'B - Zoe', journee: false }, 'Zoé').genre).toBe('reserve');
    expect(classerEvenement({ titre: 'B - Marc', journee: false }, 'Zoé').genre).toBe('rdv');
    expect(
      classerEvenement({ titre: 'B - Jean-Marc - Commerce', journee: false }, 'Jean-Marc'),
    ).toEqual({ genre: 'reserve', theme: 'commerce' });
  });
});

describe('jours off', () => {
  const off = [entier('Marc off', '2027-01-13', '2027-01-15')];
  it('couvre du premier jour à la veille de la fin', () => {
    expect(
      ['2027-01-12', '2027-01-13', '2027-01-14', '2027-01-15'].map((j) =>
        estJourOff(off, j, 'Marc'),
      ),
    ).toEqual([false, true, true, false]);
  });
  it('le prochain jour travaillé saute les jours off et le week-end', () => {
    expect(prochainJourTravaille('2027-01-12', off, 'Marc')).toBe('2027-01-15');
    expect(prochainJourTravaille('2027-01-15', off, 'Marc')).toBe('2027-01-18');
    expect(prochainJourTravaille('2027-01-12', [], 'Marc')).toBe('2027-01-13');
  });
});
