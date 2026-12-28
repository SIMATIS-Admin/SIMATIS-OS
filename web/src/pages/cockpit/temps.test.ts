import { describe, expect, it } from 'vitest';
import { fenetreDeTemps } from './temps.js';

const a = (heure: string) => `2027-01-12T${heure}:00.000Z`;
const t = (heure: string) => Date.parse(a(heure));
const rdv = (debut: string, fin: string, reserve = false) => ({
  titre: `RDV ${debut}`,
  debut: a(debut),
  fin: a(fin),
  reserve,
  lien: null,
});

describe('fenetreDeTemps', () => {
  it('va jusqu’au prochain vrai rendez-vous, même au milieu d’un créneau réservé', () => {
    const agenda = [rdv('08:00', '12:00', true), rdv('10:00', '10:30')];
    const f = fenetreDeTemps(agenda, t('09:00'));
    expect(f).toMatchObject({ enRdv: null, minutes: 60 });
    expect(f.prochain?.titre).toBe('RDV 10:00');
  });

  it('compte comme l’horloge affichée, sans les secondes', () => {
    const f = fenetreDeTemps([rdv('10:10', '10:30')], t('09:00') + 50_000);
    expect(f.minutes).toBe(70);
  });

  it('sans rendez-vous à venir, rien n’arrête le temps', () => {
    expect(fenetreDeTemps([rdv('08:00', '09:00')], t('09:00'))).toMatchObject({
      prochain: null,
      minutes: null,
    });
  });

  it('pendant un rendez-vous, part de sa fin, et de la fin du suivant s’ils s’enchaînent', () => {
    const agenda = [rdv('09:00', '10:00'), rdv('10:00', '10:30'), rdv('11:00', '12:00')];
    const f = fenetreDeTemps(agenda, t('09:15'));
    expect(f.enRdv?.titre).toBe('RDV 09:00');
    expect(f.prochain?.titre).toBe('RDV 11:00');
    expect(f.minutes).toBe(30);
    expect(f.enchaine?.titre).toBe('RDV 10:00');
    expect(f.libreA).toBe(t('10:30'));
    expect(fenetreDeTemps(agenda.slice(0, 1), t('09:15')).enchaine).toBeNull();
  });
});
