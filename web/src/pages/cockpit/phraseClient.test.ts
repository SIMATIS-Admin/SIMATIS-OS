import { describe, expect, it } from 'vitest';
import type { ActionDuPlan, CandidatCockpit, CockpitClient } from '../../api.js';
import {
  aRelancer,
  detailAction,
  messageDeRelance,
  phraseDuClient,
  quandDate,
} from './phraseClient.js';
import type { Lot } from './lots.js';

// Mardi 12 janvier 2027, 10 h à Paris. Données fictives.
const JOUR = '2027-01-12';
const MAINTENANT = Date.parse('2027-01-12T09:00:00Z');
const rdv = (titre: string, h = '13') => ({
  titre,
  debut: `${JOUR}T${h}:00:00.000Z`,
  fin: `${JOUR}T${h}:45:00.000Z`,
  lien: '#/simatis/fiche/rdv/e1',
});
const action = (a: Partial<ActionDuPlan> = {}): ActionDuPlan => ({
  id: 'a1',
  ref: '1.1',
  titre: 'Écrire les règles de relance des devis',
  fin: '2026-12-31',
  retard: 12,
  bloquee: false,
  qui: { nom: 'Léa Fontaine', prenom: 'Léa', camp: 'client' },
  ...a,
});
const plan = (actions: ActionDuPlan[]): NonNullable<CockpitClient['plan']> => ({
  id: 'p1',
  faites: 9,
  total: 14,
  retards: actions.filter((a) => a.retard > 0).length,
  actions,
  indicateurs: [],
});
const lot = (titre: string, minutes = 10): Lot => ({
  id: titre,
  genre: 'relances',
  icone: 'send',
  titre,
  detail: '',
  minutes,
  lien: '#/mandat-a/cockpit/enchainer/relances',
  taches: [],
});
const tache = (titre: string): CandidatCockpit => ({
  id: `tache:${titre}`,
  genre: 'tache',
  sourceId: titre,
  espace: 'mandat-a',
  titre,
  minutes: 30,
  estimee: false,
  urgence: null,
  echeance: `${JOUR}T11:00:00.000Z`,
});
const dire = (x: Partial<Parameters<typeof phraseDuClient>[0]> = {}) =>
  phraseDuClient({
    slug: 'mandat-a',
    nom: 'Mandat Alpha',
    maintenant: MAINTENANT,
    rdv: [],
    plan: null,
    lots: [],
    lignes: [],
    aPreparer: 0,
    ...x,
  });

describe('la phrase du Cockpit d’un client', () => {
  const tout = {
    rdv: [rdv('V - Alpha x Marc - Comité commercial')],
    plan: plan([action()]),
    lots: [lot('6 relances à relire')],
    lignes: [tache('Préparer le comité')],
  };

  it('le rendez-vous du jour passe devant, le plan en retard vient ensuite', () => {
    expect(dire(tout)).toEqual({
      titre: 'Comité commercial à 14 h',
      sous: 'Une action du plan a pris du retard.',
      bouton: {
        texte: 'Ouvrir la fiche',
        geste: { genre: 'lien', lien: '#/simatis/fiche/rdv/e1' },
      },
    });
  });

  it('sans fiche à ouvrir, le rendez-vous se dit sans bouton', () => {
    const atelier = { ...rdv('V - Alpha x Marc - Atelier'), lien: null };
    expect(dire({ rdv: [atelier] })).toEqual({
      titre: 'Atelier à 14 h',
      sous: null,
      bouton: null,
    });
  });

  it('un rendez-vous en cours dit sa fin, un rendez-vous fini se tait', () => {
    expect(dire({ rdv: [rdv('V - Alpha x Marc - Comité', '08')] }).titre).toBe(
      'Rien ne vous attend chez Mandat Alpha',
    );
    const enCours = {
      ...rdv('V - Alpha x Marc'),
      debut: `${JOUR}T08:30:00.000Z`,
      fin: `${JOUR}T09:30:00.000Z`,
    };
    expect(dire({ rdv: [enCours] }).titre).toBe("Rendez-vous, jusqu'à 10 h 30");
    expect(dire({ rdv: [rdv('Point sur les relances')] }).titre).toBe(
      'Point sur les relances à 14 h',
    );
  });

  it('un seul retard tenu par le client propose de le relancer', () => {
    const seul = action();
    expect(dire({ ...tout, rdv: [] })).toEqual({
      titre: 'Une action du plan a pris du retard',
      sous: '6 relances à relire.',
      bouton: { texte: 'Relancer Léa', geste: { genre: 'action', id: 'a1' } },
    });
    const autre = {
      texte: 'Voir le plan',
      geste: { genre: 'lien', lien: '#/mandat-a/plan-action/ouvrir/p1' },
    };
    expect(dire({ plan: plan([seul, action({ id: 'a2' })]) })).toMatchObject({
      titre: '2 actions du plan ont pris du retard',
      sous: null,
      bouton: autre,
    });
    expect(dire({ plan: plan([seul]) }).sous).toBe(
      '« Écrire les règles de relance des devis », Léa Fontaine, pour le 31 décembre.',
    );
    const aMoi = action({ qui: { nom: 'Marc', prenom: null, camp: 'pilote' } });
    expect(dire({ plan: plan([aMoi]) }).bouton).toEqual(autre);
  });

  it('puis ce qui est à valider, puis les tâches du jour', () => {
    const lots = [lot('6 relances à relire', 12), lot("4 entrées dans l'Inbox", 15)];
    expect(dire({ lots, lignes: tout.lignes })).toEqual({
      titre: '6 relances à relire',
      sous: "Une tâche à faire aujourd'hui.",
      bouton: { texte: 'Commencer', geste: { genre: 'lot', lot: lots[0] } },
    });
    expect(dire({ lots }).sous).toBe('Tout valider prend 25 min environ.');
    expect(dire({ rdv: tout.rdv, lots }).sous).toBe(
      '6 relances à relire, et une autre chose à valider.',
    );
    const [une] = tout.lignes;
    expect(dire({ lignes: tout.lignes })).toEqual({
      titre: 'Une tâche vous attend',
      sous: '« Préparer le comité », 30 min.',
      bouton: { texte: 'Commencer', geste: { genre: 'ligne', ligne: une } },
    });
    expect(dire({ lignes: [une!, tache('Envoyer le compte rendu')] }).titre).toBe(
      '2 tâches vous attendent',
    );
  });

  it('sans rien, le dit ; ce que Claude prépare encore aussi', () => {
    expect(dire()).toEqual({
      titre: 'Rien ne vous attend chez Mandat Alpha',
      sous: null,
      bouton: null,
    });
    expect(dire({ aPreparer: 3 }).sous).toBe('Claude doit encore préparer 3 relances.');
  });

  it('un groupe de mails sans personne connue ne s’ouvre pas d’un bouton', () => {
    const mails = [tache('Mail A'), tache('Mail B')].map((t) => ({ ...t, mail: 'autre' as const }));
    const groupe = {
      genre: 'mails' as const,
      mail: 'autre' as const,
      id: 'mails:autre:mandat-a',
      espace: 'mandat-a',
      taches: mails,
      personnes: 2,
      minutes: 10,
    };
    expect(dire({ lignes: [groupe] })).toMatchObject({
      titre: '2 tâches vous attendent',
      bouton: null,
    });
  });
});

describe('une action du plan', () => {
  it('dit qui la tient et sa date', () => {
    expect(detailAction(action())).toBe('Léa Fontaine, pour le 31 décembre');
    expect(
      detailAction(
        action({ qui: { nom: 'Marc', prenom: null, camp: 'pilote' }, fin: '2027-02-01' }),
      ),
    ).toBe('Vous, pour le 1er février');
    expect(detailAction(action({ qui: null, fin: null }))).toBe('Sans responsable, sans date');
  });

  it('ne se relance que chez le client, en retard ou bloquée', () => {
    expect(aRelancer(action())).toBe(true);
    expect(aRelancer(action({ retard: 0 }))).toBe(false);
    expect(aRelancer(action({ retard: 0, bloquee: true }))).toBe(true);
    expect(aRelancer(action({ qui: { nom: 'Cabinet', prenom: null, camp: 'autre' } }))).toBe(false);
  });

  it('écrit un message à relire, avec le prénom seul', () => {
    expect(messageDeRelance(action())).toBe(
      [
        'Bonjour Léa,',
        '',
        // Espaces insécables : un « ? » ne se retrouve pas seul à la ligne.
        'Nous avions prévu «\u00a0Écrire les règles de relance des devis\u00a0» pour le 31 décembre. Où en êtes-vous\u00a0?',
        '',
        'Si quelque chose vous bloque, dites-le-moi et nous regardons ensemble.',
        '',
        'Bonne journée,',
      ].join('\n'),
    );
    const service = action({ fin: null, qui: { nom: 'Direction', prenom: null, camp: 'client' } });
    expect(messageDeRelance(service)).toMatch(
      /^Bonjour,\n\nNous avions prévu «\u00a0Écrire les règles de relance des devis\u00a0»\. Où en êtes-vous\u00a0\?/,
    );
  });
});

it('une date dit l’heure aujourd’hui, le jour ensuite', () => {
  expect(quandDate(`${JOUR}T13:00:00.000Z`, JOUR)).toBe('14 h');
  expect(quandDate('2027-01-26T08:00:00.000Z', JOUR)).toBe('mar. 26 janv.');
  expect(quandDate('2027-02-01', JOUR)).toBe('lun. 1er févr.');
  expect(quandDate(JOUR, JOUR)).toBe("aujourd'hui");
});
