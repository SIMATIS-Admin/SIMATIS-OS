import { describe, expect, it } from 'vitest';
import type { Evenement } from '../connecteurs/google/google.js';
import { zoned } from '../connecteurs/google/creneaux.js';
import type { Rythme } from './objectif.js';
import {
  construireProgramme,
  seancesDuJour,
  type Element,
  type EntreesProgramme,
  type TacheOuverte,
} from './programme.js';

const FUSEAU = 'Europe/Paris';
const JOUR = '2026-12-14';
const MON = 'mon-activite';
const MANDAT = 'verrerie-alpha';

const a = (hhmm: string, jour = JOUR) => zoned(jour, hhmm, FUSEAU);
const iso = (hhmm: string, jour = JOUR) => a(hhmm, jour).toISOString();
const heureParis = (debut: string | null) =>
  debut === null
    ? null
    : new Date(debut).toLocaleTimeString('fr-FR', {
        timeZone: FUSEAU,
        hour: '2-digit',
        minute: '2-digit',
      });

function evt(id: string, titre: string, debut: Date, fin: Date, journee = false): Evenement {
  return {
    id,
    titre,
    debut,
    fin,
    lieu: null,
    participants: [],
    journee,
    agenda: 'primary',
    couleur: null,
    lien: null,
  };
}

function tache(
  id: string,
  surcharge: Partial<TacheOuverte & { slug: string }> = {},
): TacheOuverte & { slug: string } {
  return {
    id,
    titre: `Tâche ${id}`,
    type: 'tache',
    echeance: a('18:00'),
    dureeMinutes: 120,
    slug: MON,
    ...surcharge,
  };
}

const action = (id: string, slug = MON) =>
  tache(id, { type: 'appel', dureeMinutes: null, titre: `Appel ${id}`, slug });

function entrees(surcharge: Partial<EntreesProgramme> = {}): EntreesProgramme {
  return {
    jour: JOUR,
    maintenant: a('07:45'),
    heures: { debut: '08:30', fin: '18:00' },
    espaceDuJour: MON,
    slugMonActivite: MON,
    evenements: [],
    taches: [],
    sujets: [],
    seances: [],
    ...surcharge,
  };
}

const parId = (elements: Element[], id: string) => elements.find((e) => e.id === id);
const nonRdv = (elements: Element[]) => elements.filter((e) => e.genre !== 'rdv');

describe('construireProgramme', () => {
  it('ouvre la journée par un bloc de 20 min puis place la tâche', () => {
    const p = construireProgramme(
      entrees({ taches: [tache('t1'), action('a1'), action('a2'), action('a3')] }),
    );
    const bloc = p.elements.find((e) => e.genre === 'bloc');
    expect(bloc?.debut).toBe(iso('08:30'));
    expect(bloc?.minutes).toBe(20);
    const actions = p.elements.filter((e) => e.genre === 'action');
    expect(actions).toHaveLength(3);
    expect(actions.every((x) => x.debut === bloc?.debut)).toBe(true);
    const t1 = parId(p.elements, 'tache:t1');
    expect(t1?.debut).toBe(iso('08:50'));
    expect(t1?.minutes).toBe(120);
    expect(t1?.genre).toBe('tache');
    expect(p.debordement).toEqual([]);
    expect(p.aPlacer).toEqual([]);
    expect(p.jour).toBe(JOUR);
    expect(p.genereAt).toBe(a('07:45').toISOString());
  });

  it('place la tâche après un rendez-vous qui la gêne', () => {
    const p = construireProgramme(
      entrees({
        taches: [tache('t1'), action('a1'), action('a2'), action('a3')],
        evenements: [evt('r1', 'Rendez-vous Mandat A', a('09:00'), a('10:00'))],
      }),
    );
    const rdv = parId(p.elements, 'evenement:r1');
    expect(rdv?.genre).toBe('rdv');
    expect(rdv?.debut).toBe(iso('09:00'));
    expect(rdv?.minutes).toBe(60);
    expect(parId(p.elements, 'tache:t1')?.debut).toBe(iso('10:00'));
  });

  it("un rendez-vous qui finit à l'heure où la tâche commence ne laisse ni trou ni chevauchement", () => {
    const p = construireProgramme(
      entrees({
        taches: [tache('t1', { dureeMinutes: 60 })],
        evenements: [evt('r1', 'Point Mandat A', a('08:30'), a('09:30'))],
      }),
    );
    expect(parId(p.elements, 'tache:t1')?.debut).toBe(iso('09:30'));
  });

  it('place une tâche en retard avant une tâche du jour', () => {
    const p = construireProgramme(
      entrees({
        taches: [
          tache('jour', { dureeMinutes: 60 }),
          tache('retard', { dureeMinutes: 60, echeance: a('10:00', '2026-12-11') }),
        ],
      }),
    );
    expect(parId(p.elements, 'tache:retard')?.debut).toBe(iso('08:30'));
    expect(parId(p.elements, 'tache:retard')?.retard).toBe(true);
    expect(parId(p.elements, 'tache:jour')?.debut).toBe(iso('09:30'));
    expect(parId(p.elements, 'tache:jour')?.retard).toBe(false);
  });

  it('place les tâches validées à la semaine avant les retards et les tâches ordinaires', () => {
    const p = construireProgramme(
      entrees({
        taches: [
          tache('retard', { dureeMinutes: 60, echeance: a('10:00', '2026-12-11') }),
          tache('ordinaire', { dureeMinutes: 60 }),
          tache('plan', { dureeMinutes: 60, planifiee: true }),
        ],
      }),
    );
    expect(parId(p.elements, 'tache:plan')?.debut).toBe(iso('08:30'));
    expect(parId(p.elements, 'tache:retard')?.debut).toBe(iso('09:30'));
    expect(parId(p.elements, 'tache:ordinaire')?.debut).toBe(iso('10:30'));
  });

  it('une tâche validée en retard reste devant une autre tâche validée du jour, par échéance', () => {
    const p = construireProgramme(
      entrees({
        taches: [
          tache('plan-jour', { dureeMinutes: 60, planifiee: true }),
          tache('plan-hier', {
            dureeMinutes: 60,
            planifiee: true,
            echeance: a('12:00', '2026-12-11'),
          }),
        ],
      }),
    );
    expect(parId(p.elements, 'tache:plan-hier')?.debut).toBe(iso('08:30'));
    expect(parId(p.elements, 'tache:plan-jour')?.debut).toBe(iso('09:30'));
  });

  it('à retard égal, classe les tâches par échéance', () => {
    const p = construireProgramme(
      entrees({
        taches: [
          tache('tard', { dureeMinutes: 60, echeance: a('10:00', '2026-12-10') }),
          tache('tot', { dureeMinutes: 60, echeance: a('10:00', '2026-12-08') }),
          tache('sans', { dureeMinutes: 60, echeance: null }),
          tache('demain', { dureeMinutes: 60, echeance: a('10:00', '2026-12-15') }),
        ],
      }),
    );
    const ordre = nonRdv(p.elements).map((e) => e.id);
    expect(ordre).toEqual(['tache:tot', 'tache:tard', 'tache:demain', 'tache:sans']);
  });

  it("un jour de Mon activité, ses tâches n'ont pas de priorité sur l'échéance", () => {
    const p = construireProgramme(
      entrees({
        taches: [
          tache('mon', { dureeMinutes: 60, echeance: null }),
          tache('mandat', { dureeMinutes: 60, slug: MANDAT }),
        ],
      }),
    );
    expect(parId(p.elements, 'tache:mandat')?.debut).toBe(iso('08:30'));
    expect(parId(p.elements, 'tache:mon')?.debut).toBe(iso('09:30'));
  });

  it('en retard sur le rythme, réserve les séances avant les tâches', () => {
    const taches = Array.from({ length: 10 }, (_, i) => tache(`t${i}`, { dureeMinutes: 60 }));
    const p = construireProgramme(
      entrees({
        espaceDuJour: MANDAT,
        taches,
        seances: [
          { cle: 'mails', slug: MON, objectif: 2, minutes: 15, prioritaire: true },
          { cle: 'salesnav', slug: MON, objectif: 2, minutes: 15, prioritaire: true },
        ],
      }),
    );
    expect(parId(p.elements, `seance:${MON}:mails`)?.debut).toBe(iso('14:00'));
    expect(parId(p.elements, `seance:${MON}:salesnav`)?.debut).toBe(iso('14:15'));
    expect(p.debordement.every((e) => e.genre === 'tache')).toBe(true);
    expect(p.debordement.length).toBeGreaterThan(0);
    const tous = [...nonRdv(p.elements), ...p.debordement].map((e) => e.id);
    expect(tous).toHaveLength(12);
  });

  it('sans retard, les séances passent après les tâches', () => {
    const taches = Array.from({ length: 10 }, (_, i) => tache(`t${i}`, { dureeMinutes: 60 }));
    const p = construireProgramme(
      entrees({
        taches,
        seances: [
          { cle: 'mails', slug: MON, objectif: 2, minutes: 15 },
          { cle: 'salesnav', slug: MON, objectif: 2, minutes: 15 },
        ],
      }),
    );
    expect(parId(p.elements, 'tache:t5')?.debut).toBe(iso('13:30'));
    expect(parId(p.elements, `seance:${MON}:mails`)?.debut).toBe(iso('17:30'));
    expect(parId(p.elements, `seance:${MON}:salesnav`)?.debut).toBe(iso('17:45'));
    expect(p.debordement.map((e) => e.id)).toEqual(['tache:t9']);
  });

  it('place une tâche du mandat du jour avant une tâche de Mon activité', () => {
    const p = construireProgramme(
      entrees({
        espaceDuJour: MANDAT,
        taches: [
          tache('mon', { dureeMinutes: 60 }),
          tache('mandat', { dureeMinutes: 60, slug: MANDAT }),
        ],
      }),
    );
    expect(parId(p.elements, 'tache:mandat')?.debut).toBe(iso('08:30'));
    expect(parId(p.elements, 'tache:mandat')?.espace).toBe(MANDAT);
    expect(parId(p.elements, 'tache:mon')?.debut).toBe(iso('09:30'));
    expect(p.espaceDuJour).toBe(MANDAT);
  });

  it('range le surplus dans le débordement sans rien perdre', () => {
    const taches = Array.from({ length: 12 }, (_, i) => tache(`t${i}`, { dureeMinutes: 60 }));
    const p = construireProgramme(entrees({ taches }));
    const places = nonRdv(p.elements);
    const capacite = (a('18:00').getTime() - a('08:30').getTime()) / 60_000;
    expect(places.reduce((s, e) => s + e.minutes, 0)).toBeLessThanOrEqual(capacite);
    expect(places).toHaveLength(9);
    expect(p.debordement).toHaveLength(3);
    expect(p.debordement.every((e) => e.debut === null)).toBe(true);
    const tous = [...places, ...p.debordement].map((e) => e.id).sort();
    expect(tous).toEqual(taches.map((t) => `tache:${t.id}`).sort());
  });

  it('une journée sans capacité met tout dans le débordement', () => {
    const p = construireProgramme(
      entrees({
        maintenant: a('18:30'),
        taches: [tache('t1'), action('a1')],
        sujets: [{ id: 's1', titre: 'Répondre à Mandat A', slug: MON }],
        seances: [{ cle: 'mails', slug: MON, objectif: 2, minutes: 15 }],
      }),
    );
    expect(nonRdv(p.elements)).toEqual([]);
    expect(p.debordement.map((e) => e.id).sort()).toEqual(
      ['tache:a1', 'tache:t1', 'sujet:s1', `seance:${MON}:mails`].sort(),
    );
  });

  it("l'invitation « P - » n'occupe aucun créneau, ni un événement d'une journée", () => {
    const p = construireProgramme(
      entrees({
        taches: [tache('t1', { dureeMinutes: 60 })],
        evenements: [
          evt('p1', 'P - Verrerie Alpha x SIMATIS', a('08:00'), a('18:00')),
          evt(
            'j1',
            'Salon',
            new Date('2026-12-14T00:00:00Z'),
            new Date('2026-12-15T00:00:00Z'),
            true,
          ),
        ],
      }),
    );
    expect(parId(p.elements, 'tache:t1')?.debut).toBe(iso('08:30'));
    expect(p.elements.some((e) => e.genre === 'rdv')).toBe(false);
  });

  it('ne place rien avant maintenant', () => {
    const p = construireProgramme(
      entrees({
        maintenant: a('15:10'),
        taches: [tache('t1', { dureeMinutes: 60 }), action('a1')],
        sujets: [{ id: 's1', titre: 'Répondre à Mandat A', slug: MON }],
        seances: [{ cle: 'mails', slug: MON, objectif: 2, minutes: 15 }],
      }),
    );
    const places = nonRdv(p.elements);
    expect(places.length).toBeGreaterThan(0);
    for (const e of places) {
      expect(new Date(e.debut ?? '').getTime()).toBeGreaterThanOrEqual(a('15:10').getTime());
    }
    expect(parId(p.elements, 'tache:t1')?.debut).toBe(iso('15:30'));
  });

  it("garde 08:30 heure de Paris le jour du passage à l'heure d'été", () => {
    const jour = '2027-03-28';
    const p = construireProgramme(
      entrees({
        jour,
        maintenant: new Date('2027-03-28T05:00:00Z'),
        taches: [tache('t1', { dureeMinutes: 60, echeance: a('18:00', jour) })],
        evenements: [evt('r1', 'Point Mandat A', a('09:30', jour), a('10:30', jour))],
      }),
    );
    const t1 = parId(p.elements, 'tache:t1');
    expect(t1?.debut).toBe('2027-03-28T06:30:00.000Z');
    expect(heureParis(t1?.debut ?? null)).toBe('08:30');
    expect(heureParis(parId(p.elements, 'evenement:r1')?.debut ?? null)).toBe('09:30');
  });

  it('traite un sujet de l’Inbox en action de 5 min et ignore réunions et déjeuners', () => {
    const p = construireProgramme(
      entrees({
        sujets: [{ id: 's1', titre: 'Répondre à Mandat A', slug: MON }],
        taches: [
          tache('r', { type: 'reunion' }),
          tache('d', { type: 'dejeuner' }),
          tache('court', { dureeMinutes: 15 }),
        ],
      }),
    );
    const s1 = parId(p.elements, 'sujet:s1');
    expect(s1).toMatchObject({ genre: 'action', minutes: 5, source: { type: 'sujet', id: 's1' } });
    expect(parId(p.elements, 'tache:court')?.genre).toBe('action');
    expect(parId(p.elements, 'tache:r')).toBeUndefined();
    expect(parId(p.elements, 'tache:d')).toBeUndefined();
  });

  it('ouvre un second bloc à 13:30 quand le premier ne suffit pas, sinon déborde', () => {
    const actions = Array.from({ length: 9 }, (_, i) => action(`a${i}`));
    const p = construireProgramme(entrees({ taches: actions }));
    const blocs = p.elements.filter((e) => e.genre === 'bloc');
    expect(blocs.map((b) => b.debut)).toEqual([iso('08:30'), iso('13:30')]);
    // 4 actions de 5 min par bloc de 20 min : la neuvième déborde.
    expect(p.elements.filter((e) => e.genre === 'action')).toHaveLength(8);
    expect(p.debordement.map((e) => e.id)).toEqual(['tache:a8']);
  });

  it("place les séances à partir de 14:00, avec l'écran du module", () => {
    const p = construireProgramme(
      entrees({
        seances: [
          { cle: 'mails', slug: MON, objectif: 2, minutes: 15 },
          { cle: 'salesnav', slug: MON, objectif: 2, minutes: 15 },
          { cle: 'marketing', slug: MON, objectif: 1, minutes: 10 },
        ],
      }),
    );
    expect(parId(p.elements, `seance:${MON}:mails`)).toMatchObject({
      genre: 'seance',
      debut: iso('14:00'),
      minutes: 15,
      objectif: 2,
      ecran: `#/${MON}/prospection`,
    });
    expect(parId(p.elements, `seance:${MON}:salesnav`)).toMatchObject({
      debut: iso('14:15'),
      ecran: `#/${MON}/radar`,
    });
    expect(parId(p.elements, `seance:${MON}:marketing`)).toMatchObject({
      debut: iso('14:30'),
      ecran: `#/${MON}/publications`,
    });
  });

  it("place une séance au premier créneau libre quand l'après-midi est pris", () => {
    const p = construireProgramme(
      entrees({
        evenements: [evt('r1', 'Atelier Mandat A', a('14:00'), a('18:00'))],
        seances: [{ cle: 'mails', slug: MON, objectif: 2, minutes: 15 }],
      }),
    );
    expect(parId(p.elements, `seance:${MON}:mails`)?.debut).toBe(iso('08:30'));
  });

  it('donne des identifiants stables d’un calcul à l’autre', () => {
    const e = entrees({
      taches: [tache('t1'), action('a1')],
      sujets: [{ id: 's1', titre: 'Répondre', slug: MON }],
      evenements: [evt('r1', 'Point', a('11:00'), a('12:00'))],
      seances: [{ cle: 'mails', slug: MON, objectif: 2, minutes: 15 }],
    });
    const ids = (p: ReturnType<typeof construireProgramme>) =>
      [...p.elements, ...p.debordement].map((x) => x.id);
    const premier = ids(construireProgramme(e));
    const second = ids(construireProgramme({ ...e, maintenant: a('08:00') }));
    expect(second).toEqual(premier);
    expect(premier).toContain('tache:t1');
    expect(premier).toContain('sujet:s1');
    expect(premier).toContain('evenement:r1');
  });
});

const rythme = (contact: number): Rythme => ({
  mandatsNecessaires: 3,
  manque: 1,
  signaturesParMois: 1,
  parSemaine: { contact, reponse: 0, rdv: 0, proposition: 0, signe: 0 },
  entretien: false,
});

const OPTS = {
  joursOuvres: 5,
  partMails: 0.5,
  quotaSalesnav: 10,
  publicationsAArbitrer: 0,
  tempsUnitaire: { mail: 6, demande: 3, publication: 10 },
  jourChezMandat: true,
  enRetard: false,
  slug: MON,
};

describe('seancesDuJour', () => {
  it('réduit de moitié un jour chez un mandat, au minimum 15 min', () => {
    expect(seancesDuJour(rythme(20), OPTS)).toEqual([
      { cle: 'mails', slug: MON, objectif: 2, minutes: 15 },
      { cle: 'salesnav', slug: MON, objectif: 2, minutes: 15 },
    ]);
  });

  it('garde les durées pleines quand le rythme est en retard', () => {
    expect(seancesDuJour(rythme(20), { ...OPTS, enRetard: true })).toEqual([
      { cle: 'mails', slug: MON, objectif: 2, minutes: 12, prioritaire: true },
      { cle: 'salesnav', slug: MON, objectif: 2, minutes: 6, prioritaire: true },
    ]);
  });

  it('plafonne les demandes au quota Sales Navigator', () => {
    const s = seancesDuJour(rythme(100), { ...OPTS, quotaSalesnav: 3, jourChezMandat: false });
    expect(s.find((x) => x.cle === 'salesnav')).toMatchObject({ objectif: 3, minutes: 9 });
  });

  it('ajoute la séance marketing quand des publications attendent', () => {
    const s = seancesDuJour(rythme(20), {
      ...OPTS,
      publicationsAArbitrer: 3,
      jourChezMandat: false,
    });
    expect(s.find((x) => x.cle === 'marketing')).toEqual({
      cle: 'marketing',
      slug: MON,
      objectif: 3,
      minutes: 30,
    });
    expect(seancesDuJour(rythme(20), OPTS).some((x) => x.cle === 'marketing')).toBe(false);
  });

  it('sans rythme, ne garde que la séance marketing éventuelle', () => {
    expect(seancesDuJour(null, OPTS)).toEqual([]);
    expect(seancesDuJour(null, { ...OPTS, publicationsAArbitrer: 1 })).toEqual([
      { cle: 'marketing', slug: MON, objectif: 1, minutes: 15 },
    ]);
  });
});
