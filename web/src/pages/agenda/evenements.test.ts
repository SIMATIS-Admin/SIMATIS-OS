import { describe, expect, it } from 'vitest';
import { agendaFictif, BOREAL, evenement, MARC, PIERRE } from './essais.js';
import {
  annonceDe,
  dansCombien,
  detailDe,
  enBandeau,
  estAutrui,
  joursCouverts,
  MARINE,
  nomDe,
  partDuJour,
  prochaineVisio,
  quandDe,
  teinteDe,
} from './evenements.js';

const net = (s: string) => s.replaceAll('\u00a0', ' ');

describe('Ce qu’un rendez-vous montre', () => {
  it('à cheval sur minuit : une part par jour, rien le lendemain s’il finit à minuit', () => {
    const e = evenement('n', { debut: '2027-01-06T22:00:00Z', fin: '2027-01-07T00:30:00Z' });
    expect(partDuJour(e, '2027-01-06')).toEqual({ de: 23 * 60, a: 24 * 60 });
    expect(partDuJour(e, '2027-01-07')).toEqual({ de: 0, a: 90 });
    expect(partDuJour(e, '2027-01-08')).toBeNull();
    const pile = evenement('m', { debut: '2027-01-06T22:00:00Z', fin: '2027-01-06T23:00:00Z' });
    expect(partDuJour(pile, '2027-01-07')).toBeNull();
    expect(joursCouverts(pile)).toEqual(['2027-01-06']);
  });

  it('une journée entière, ou plus de vingt-quatre heures : au-dessus des heures', () => {
    const conge = evenement('c', { journee: true, debut: '2027-01-06', fin: '2027-01-08' });
    expect(enBandeau(conge)).toBe(true);
    expect(joursCouverts(conge)).toEqual(['2027-01-06', '2027-01-07']);
    expect(quandDe(conge)).toBe('du mercredi 6 janvier au jeudi 7 janvier');
    expect(enBandeau(BOREAL)).toBe(false);
  });

  it('le client d’abord, puis l’heure et le motif', () => {
    expect(nomDe(BOREAL)).toBe('Boréal Énergie');
    expect(net(detailDe(BOREAL))).toBe('11 h, point d’étape');
    const interne = evenement('i', { titre: 'Entretien annuel' });
    expect([nomDe(interne), net(detailDe(interne))]).toEqual(['Entretien annuel', '11 h – 12 h']);
    expect(net(detailDe({ ...BOREAL, motif: 'RH' }))).toBe('11 h, RH');
    expect(net(annonceDe({ ...BOREAL, maReponse: 'attente' }))).toBe(
      'Boréal Énergie, point d’étape, mercredi 6 janvier, 11 h à 12 h, visio, sans réponse de votre part',
    );
  });

  it('couleurs : marine chez Marc, une visio à part, celle de l’agenda sinon', () => {
    expect(teinteDe(evenement('a'), MARC)).toBe(MARINE);
    expect(teinteDe(BOREAL, MARC)).toBe('#1f7a6d');
    expect(teinteDe(BOREAL, { ...MARC, couleur: '#6d4fa8' })).toBe('#6d4fa8');
    expect(teinteDe(BOREAL, PIERRE)).toBe('#656a17');
    expect(estAutrui(PIERRE)).toBe(true);
    expect(estAutrui(agendaFictif('salle', { sorte: 'os', genre: 'salle' }))).toBe(true);
    expect(estAutrui(agendaFictif('perso'))).toBe(false);
  });

  it('la prochaine visio, dans l’heure', () => {
    const a = (iso: string) => new Date(iso);
    expect(prochaineVisio([BOREAL], [MARC], a('2027-01-06T08:59:00Z'))).toBeNull();
    expect(prochaineVisio([BOREAL], [MARC], a('2027-01-06T09:20:00Z'))?.id).toBe('boreal');
    expect(net(dansCombien(BOREAL.debut, a('2027-01-06T09:20:00Z')))).toBe('Dans 40 min');
    expect(dansCombien(BOREAL.debut, a('2027-01-06T10:20:00Z'))).toBe('En cours');
    expect(prochaineVisio([BOREAL], [MARC], a('2027-01-06T11:00:00Z'))).toBeNull();
    // Celle qui commence l'emporte sur celle qui se termine.
    const suivante = evenement('s', {
      lienVisio: 'https://visio.exemple.example/b',
      debut: '2027-01-06T11:00:00Z',
      fin: '2027-01-06T12:00:00Z',
    });
    expect(prochaineVisio([suivante, BOREAL], [MARC], a('2027-01-06T10:30:00Z'))?.id).toBe(
      'boreal',
    );
    expect(prochaineVisio([suivante, BOREAL], [MARC], a('2027-01-06T10:55:00Z'))?.id).toBe('s');
    // Celle d'un collègue n'est pas la sienne.
    const collegue = { ...BOREAL, agendaId: 'pierre' };
    expect(prochaineVisio([collegue], [MARC, PIERRE], a('2027-01-06T09:20:00Z'))).toBeNull();
  });
});
