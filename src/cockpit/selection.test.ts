import { describe, expect, it } from 'vitest';
import { trierCandidats, type EntreesSelection, type TacheCandidate } from './selection.js';

const JOUR = '2027-01-12';
const le = (jour: string, heure = '11:00') => new Date(`${jour}T${heure}:00Z`);
const tache = (id: string, t: Partial<TacheCandidate> = {}): TacheCandidate => ({
  id,
  titre: `Tâche ${id}`,
  type: 'tache',
  echeance: le(JOUR),
  creeeLe: le(JOUR),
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
const trier = (e: Partial<EntreesSelection>) =>
  trierCandidats({
    jour: JOUR,
    espaceDuJour: 'propre',
    slugMonActivite: 'propre',
    theme: null,
    taches: [],
    sujets: [],
    seances: [],
    ...e,
  });
const ids = (e: Partial<EntreesSelection>) => trier(e).map((c) => c.sourceId);
const seance = { cle: 'mails' as const, slug: 'propre', objectif: 12, minutes: 36 };

describe('trierCandidats', () => {
  it('range : heure fixée, semaine validée, retard, prospection en retard, mandat du jour, reste', () => {
    expect(
      ids({
        espaceDuJour: 'mandat',
        taches: [
          tache('reste'),
          tache('mandat', { slug: 'mandat' }),
          tache('retard', { echeance: le('2027-01-11') }),
          tache('semaine', { planifiee: true }),
          tache('heure', { avecHeure: true }),
        ],
        seances: [{ ...seance, prioritaire: true }],
      }),
    ).toEqual(['heure', 'semaine', 'retard', 'mails', 'mandat', 'reste']);
  });

  it('un mail en retard n’est pas une urgence : il remonte seulement par son échéance', () => {
    const r = trier({
      taches: [
        tache('jour'),
        tache('mail', { type: 'email', echeance: le('2027-01-05') }),
        tache('semaine', { planifiee: true }),
      ],
    });
    expect(r.map((c) => c.sourceId)).toEqual(['semaine', 'mail', 'jour']);
    expect(r.every((c) => c.urgence === null)).toBe(true);
  });

  it('pendant un créneau commerce, relances et prospection passent après les urgences', () => {
    const e = {
      taches: [
        tache('fond'),
        tache('mail', { type: 'email' as const }),
        tache('appel', { type: 'appel' as const }),
        tache('retard', { echeance: le('2027-01-11') }),
      ],
      seances: [seance, { ...seance, cle: 'marketing' as const }],
    };
    expect(ids({ ...e, theme: 'commerce' })).toEqual([
      'retard',
      'mail',
      'appel',
      'mails',
      'fond',
      'marketing',
    ]);
  });

  it('applique les durées d’usage, la durée saisie l’emporte', () => {
    const r = trier({
      taches: [
        tache('mail', { type: 'email' }),
        tache('appel', { type: 'appel' }),
        tache('autre'),
        tache('saisie', { dureeMinutes: 45 }),
      ],
      sujets: [{ id: 's', titre: 'Sujet', slug: 'propre', echeance: null }],
    });
    expect(r.map((c) => [c.sourceId, c.minutes, c.estimee])).toEqual([
      ['mail', 5, true],
      ['appel', 10, true],
      ['autre', 30, true],
      ['saisie', 45, false],
      ['s', 5, true],
    ]);
  });

  it('relire un mail déjà rédigé prend moins de temps que l’écrire, sauf durée saisie', () => {
    const mail = { type: 'email' as const, personneId: 'p' };
    const r = trier({
      taches: [
        tache('a-ecrire', mail),
        tache('attendue', { ...mail, relance: 'attendue' }),
        tache('prete', { ...mail, relance: 'prete' }),
        tache('campagne', { ...mail, campagneId: 'k' }),
        tache('saisie', { ...mail, relance: 'prete', dureeMinutes: 15 }),
      ],
    });
    expect(Object.fromEntries(r.map((c) => [c.sourceId, c.minutes]))).toEqual({
      'a-ecrire': 5,
      attendue: 5,
      prete: 2,
      campagne: 2,
      saisie: 15,
    });
  });

  it('un appel lié à une personne s’ouvre sur sa fiche d’appel, pas une mission', () => {
    const appel = { type: 'appel' as const, personneId: 'p' };
    const r = trier({
      taches: [
        tache('appel', appel),
        tache('sans-personne', { type: 'appel' }),
        tache('mission', { ...appel, mission: true }),
        tache('autre', { personneId: 'p' }),
      ],
    });
    expect(r.filter((c) => c.appel).map((c) => [c.sourceId, c.personne])).toEqual([['appel', 'p']]);
  });

  it('un mail à heure fixée garde sa ligne, mais s’écrit sur place', () => {
    const mail = {
      type: 'email' as const,
      personneId: 'p',
      avecHeure: true,
      echeance: new Date(`${JOUR}T14:00:00Z`),
    };
    const r = trier({
      taches: [
        tache('mail', mail),
        tache('sans-personne', { ...mail, personneId: null }),
        tache('campagne', { ...mail, campagneId: 'k' }),
        tache('mission', { ...mail, mission: true }),
        tache('appel', { ...mail, type: 'appel' }),
      ],
    });
    expect(r.every((c) => c.urgence === 'heure' && !c.mail)).toBe(true);
    expect(r.filter((c) => c.ecrire).map((c) => [c.sourceId, c.personne])).toEqual([['mail', 'p']]);
  });

  it('une tâche de devis ouvre le devis en brouillon de l’affaire', () => {
    const devis = { opportuniteId: 'o1', devisId: 'd1', slug: 'mandat' };
    const r = trier({
      taches: [
        tache('devis', { ...devis, titre: 'Finir le devis' }),
        tache('proposition', { ...devis, titre: 'Envoyer la PROPOSITION' }),
        tache('autre', { ...devis, titre: 'Préparer la visite' }),
        tache('sans-brouillon', { opportuniteId: 'o1', titre: 'Finir le devis' }),
      ],
    });
    expect(r.map((c) => c.ecran)).toEqual([
      '#/mandat/devis/ouvrir/d1',
      '#/mandat/devis/ouvrir/d1',
      undefined,
      undefined,
    ]);
  });

  it('écarte réunions et déjeuners, et donne le lien vers la fiche', () => {
    const r = trier({
      taches: [
        tache('reunion', { type: 'reunion' }),
        tache('dejeuner', { type: 'dejeuner' }),
        tache('contact', { slug: 'mandat', contactId: 'c1', opportuniteId: 'o1' }),
        tache('affaire', { opportuniteId: 'o1', entrepriseId: 'e1' }),
        tache('seule'),
      ],
    });
    expect(r.map((c) => c.fiche)).toEqual([
      '#/mandat/fiche/contact/c1',
      '#/propre/fiche/affaire/o1',
      undefined,
    ]);
  });

  it('signale les mails à regrouper, sauf à heure fixée ou porteurs d’une mission', () => {
    const r = trier({
      taches: [
        tache('mail', { type: 'email' }),
        tache('semaine', { type: 'email', planifiee: true }),
        tache('heure', { type: 'email', avecHeure: true }),
        tache('mission', { type: 'email', mission: true }),
        tache('appel', { type: 'appel' }),
      ],
      sujets: [{ id: 's', titre: 'Sujet', slug: 'propre', echeance: null }],
    });
    expect(r.filter((c) => c.mail).map((c) => c.sourceId)).toEqual(['semaine', 'mail']);
  });

  it('un mail sans personne garde sa note même à heure fixée', () => {
    const r = trier({ taches: [tache('a', { type: 'email', notes: 'Note', avecHeure: true })] });
    expect(r.map((c) => [c.urgence, c.mail, c.note])).toEqual([['heure', undefined, 'Note']]);
  });

  it('sans personne liée, un mail n’est pas une relance, et sa note dit quoi faire', () => {
    const r = trier({
      taches: [
        tache('a', { type: 'email', contactId: 'c1', personneId: 'c1', notes: 'Privé' }),
        tache('b', { type: 'email', opportuniteId: 'o1', personneId: 'c1' }),
        tache('c', { type: 'email', entrepriseId: 'e1' }),
        tache('d', { type: 'email', notes: 'Écrire à accueil@exemple.test' }),
      ],
    });
    expect(r.map((c) => [c.mail, c.personne, c.note])).toEqual([
      ['relance', 'c1', undefined],
      ['relance', 'c1', undefined],
      ['autre', undefined, undefined],
      ['autre', undefined, 'Écrire à accueil@exemple.test'],
    ]);
  });

  it('un mail déjà rédigé par une campagne mène à sa relecture, avec ou sans personne liée', () => {
    const r = trier({
      taches: [
        tache('a', { type: 'email', campagneId: 'k1', notes: 'Envoyé le 3' }),
        tache('b', { type: 'email', campagneId: 'k2', personneId: 'c1', contactId: 'c1' }),
        tache('c', { type: 'email', campagneId: 'k1', avecHeure: true }),
      ],
    });
    const lu = r.map((c) => [c.sourceId, c.mail, c.campagne, c.ecran, c.note, c.personne]);
    expect(lu).toEqual([
      // Une heure fixée garde sa carte, qui mène aussi à la campagne.
      ['c', undefined, 'k1', '#/propre/prospection/ouvrir/k1', undefined, undefined],
      ['a', 'campagne', 'k1', '#/propre/prospection/ouvrir/k1', undefined, undefined],
      ['b', 'campagne', 'k2', '#/propre/prospection/ouvrir/k2', undefined, undefined],
    ]);
  });

  it('garde l’ordre d’arrivée à égalité, sans échéance compris', () => {
    const sans = { echeance: null };
    expect(ids({ taches: [tache('a', sans), tache('b', sans), tache('c')] })).toEqual([
      'c',
      'a',
      'b',
    ]);
  });
});
