import { describe, expect, it } from 'vitest';
import type { DecisionTri, SujetVue } from '../../../api.js';
import { entree } from './essais.js';
import {
  aRanger,
  attendu,
  clients,
  comptes,
  echeance,
  groupes,
  lireVueInbox,
  nature,
  qui,
  retours,
} from './regles.js';

// Un mercredi, à 10 h à Paris.
const MERCREDI = new Date('2027-01-06T09:00:00Z');
const midi = (jour: string) => `${jour}T11:00:00.000Z`;
const tri = (decision: DecisionTri): SujetVue['tri'] => ({
  decision,
  raison: 'Raison fictive',
  echeance: null,
  doublonDe: null,
});
const reponse = {
  objet: null,
  texte: 'Bonjour,',
  lienBrouillon: null,
  prepareeLe: midi('2027-01-05'),
};
const dossier = {
  sessionVisioId: 's',
  sourceRdvEventId: 'r',
  rdv: null,
  rdvCertain: false,
  candidats: [],
  interlocuteurs: [],
};

describe('nature et décision attendue', () => {
  const cas: [string, Partial<SujetVue>, string, string, boolean][] = [
    ['proposition', { type: 'a_valider' }, 'valider', 'Valider ou écarter', true],
    ['tâche proposée', { tri: tri('tache') }, 'note', 'Créer une tâche', true],
    ['classement proposé', { tri: tri('classer') }, 'note', 'Classer sans suite', true],
    ['doublon proposé', { tri: tri('doublon') }, 'note', 'Retirer le doublon', true],
    [
      'LinkedIn copié, même si Claude propose de le classer',
      {
        type: 'mail_a_repondre',
        origine: 'linkedin',
        reponseCopieeLe: midi('2027-01-06'),
        tri: tri('classer'),
      },
      'linkedin',
      'Confirmer l’envoi',
      true,
    ],
    [
      'réponse LinkedIn préparée',
      { type: 'mail_a_repondre', origine: 'linkedin', reponsePreparee: reponse },
      'linkedin',
      'Relire la réponse',
      true,
    ],
    [
      'réponse à un mail préparée',
      { type: 'mail_a_repondre', origine: 'messagerie', reponsePreparee: reponse },
      'mails',
      'Relire et envoyer',
      true,
    ],
    [
      'réponse à un partenaire préparée',
      { type: 'mail_a_repondre', origine: 'partenaire', reponsePreparee: reponse },
      'partenaire',
      'Relire la réponse',
      true,
    ],
    [
      'livre blanc demandé',
      {
        type: 'mail_a_repondre',
        origine: 'site',
        livreBlanc: { email: 'a@acme.example', nom: null },
      },
      'mails',
      'Envoyer le livre blanc',
      true,
    ],
    [
      'dossier de visio',
      {
        type: 'compte_rendu',
        compteRenduPrepare: { texte: 'x', prepareeLe: midi('2027-01-05'), dossier },
      },
      'rdv',
      'Choisir les suites',
      true,
    ],
    [
      'compte rendu préparé',
      { type: 'compte_rendu', compteRenduPrepare: { texte: 'x', prepareeLe: midi('2027-01-05') } },
      'rdv',
      'Relire et ranger',
      true,
    ],
    [
      'brouillon commencé',
      { type: 'mail_a_repondre', origine: 'messagerie', brouillon: 'Bonjour' },
      'mails',
      'Brouillon commencé',
      false,
    ],
    ['compte rendu', { type: 'compte_rendu' }, 'rdv', 'À écrire', false],
    [
      'LinkedIn sans son texte',
      { type: 'mail_a_repondre', origine: 'linkedin', messageALire: true },
      'linkedin',
      'À lire sur LinkedIn',
      false,
    ],
    ['mail', { type: 'mail_a_repondre', origine: 'messagerie' }, 'mails', 'À répondre', false],
    ['LinkedIn', { type: 'mail_a_repondre', origine: 'linkedin' }, 'linkedin', 'À répondre', false],
    [
      'partenaire',
      { type: 'mail_a_repondre', origine: 'partenaire' },
      'partenaire',
      'À répondre',
      false,
    ],
    [
      'brouillon resté dans la messagerie',
      { type: 'brouillon_non_envoye', origine: 'messagerie' },
      'mails',
      'À envoyer',
      false,
    ],
    ['devis', { type: 'devis' }, 'produire', 'À produire', false],
    ['diagnostic', { type: 'diagnostic' }, 'produire', 'À produire', false],
    ['mission d’un partenaire', { origine: 'partenaire' }, 'partenaire', 'À traiter', false],
    ['autre', {}, 'note', 'À traiter', false],
    ['ce que Claude ne sait pas ranger', { tri: tri('a_voir') }, 'note', 'À traiter', false],
  ];
  it.each(cas)('%s', (_nom, x, n, texte, pret) => {
    expect(nature(entree(x))).toBe(n);
    expect(attendu(entree(x))).toEqual({ texte, pret });
  });

  it('dit qui est concerné, et chez qui', () => {
    const contact = { id: 'c', nom: 'Camille Exemple' };
    const entreprise = { id: 'a', nom: 'Acme' };
    const mandat = { slug: 'mandat', nom: 'Mandat fictif', couleur: '#123456' };
    expect(qui(entree({ contact, entreprise }), 'simatis')).toEqual(['Camille Exemple', 'Acme']);
    expect(qui(entree({ contact, instance: mandat }), 'simatis')).toEqual([
      'Camille Exemple',
      'Mandat fictif',
    ]);
    expect(qui(entree({ entreprise, origine: 'site' }), 'simatis')).toEqual(['Acme', 'Site web']);
    expect(qui(entree({ origine: 'agenda' }), 'simatis')).toEqual(['Sans client', 'Agenda']);
  });
});

describe('échéances', () => {
  const le = (jour: string | null, groupe: string | null = null) =>
    echeance(entree({ echeance: jour && midi(jour) }), groupe, MERCREDI);
  it('dit « 2 jours de retard », « Demain », « Jeudi », « 12 janv. »', () => {
    expect(le('2027-01-05')).toEqual({ texte: '1 jour de retard', ton: 'retard' });
    expect(le('2027-01-04')).toEqual({ texte: '2 jours de retard', ton: 'retard' });
    expect(le('2027-01-06')).toEqual({ texte: 'Aujourd’hui', ton: 'proche' });
    expect(le('2027-01-07')).toEqual({ texte: 'Demain', ton: '' });
    expect(le('2027-01-08')).toEqual({ texte: 'Vendredi', ton: '' });
    expect(le('2027-01-12')).toEqual({ texte: 'Mardi', ton: '' });
    expect(le('2027-01-13')).toEqual({ texte: '13 janv.', ton: '' });
    expect(le('2028-02-01')).toEqual({ texte: '1er févr. 2028', ton: '' });
    expect(le(null)).toEqual({ texte: '', ton: '' });
  });
  it('ne répète pas une date que le titre du groupe donne déjà', () => {
    expect(le('2027-01-06', 'Aujourd’hui').texte).toBe('');
    expect(le('2027-01-04', 'En retard').texte).toBe('2 jours de retard');
  });
  it('compte les jours à l’heure de Paris', () => {
    // 23 h 30 UTC le 5 : déjà le 6 à Paris.
    expect(echeance(entree({ echeance: '2027-01-05T23:30:00Z' }), null, MERCREDI).texte).toBe(
      'Aujourd’hui',
    );
  });
});

describe('retours', () => {
  it('propose cet après-midi, demain et lundi, à l’heure de Paris', () => {
    expect(retours(MERCREDI).map((r) => [r.nom, r.date.toISOString()])).toEqual([
      ['Cet après-midi', '2027-01-06T13:00:00.000Z'],
      ['Demain', '2027-01-07T07:00:00.000Z'],
      ['Lundi', '2027-01-11T07:00:00.000Z'],
    ]);
  });
  it('lundi proposé un lundi veut dire le suivant ; « cet après-midi » disparaît après 13 h', () => {
    const noms = (d: string) => retours(new Date(d)).map((r) => [r.nom, r.date.toISOString()]);
    expect(noms('2027-01-11T12:00:00Z')).toEqual([
      ['Demain', '2027-01-12T07:00:00.000Z'],
      ['Lundi', '2027-01-18T07:00:00.000Z'],
    ]);
    // Le dimanche, demain est déjà lundi.
    expect(noms('2027-01-10T09:00:00Z').map((r) => r[0])).toEqual(['Cet après-midi', 'Demain']);
  });
  it('suit le changement d’heure', () => {
    expect(retours(new Date('2027-03-27T09:00:00Z'))[1]?.date.toISOString()).toBe(
      '2027-03-28T06:00:00.000Z',
    );
  });
});

describe('groupes et vues', () => {
  const titres = (g: ReturnType<typeof groupes>) => g.map((x) => [x.titre, x.lignes.length]);
  const DEMAIN = '2027-01-07T07:00:00.000Z';

  it('range par tranche, puis échéance, puis ce qui est prêt, puis le plus récent', () => {
    const l = [
      entree({ id: 'sans' }),
      entree({ id: 'tard', echeance: midi('2027-01-11') }),
      entree({ id: 'dimanche', echeance: midi('2027-01-10') }),
      entree({ id: 'vieux', echeance: midi('2027-01-06'), recuLe: midi('2027-01-01') }),
      entree({ id: 'recent', echeance: midi('2027-01-06'), recuLe: midi('2027-01-05') }),
      entree({
        id: 'pret',
        type: 'mail_a_repondre',
        origine: 'messagerie',
        reponsePreparee: reponse,
        echeance: midi('2027-01-06'),
        recuLe: midi('2027-01-01'),
      }),
      entree({ id: 'retard', echeance: midi('2027-01-04') }),
    ];
    const g = groupes(l, 'decider', 'echeance', MERCREDI);
    expect(titres(g)).toEqual([
      ['En retard', 1],
      ['Aujourd’hui', 3],
      ['Cette semaine', 1],
      ['Plus tard', 1],
      ['Sans date', 1],
    ]);
    expect(g[1]!.lignes.map((s) => s.id)).toEqual(['pret', 'recent', 'vieux']);
    const r = groupes(l, 'decider', 'arrivee', MERCREDI);
    expect(titres(r)).toEqual([['Les plus récentes d’abord', 7]]);
    expect(r[0]!.lignes.map((s) => s.recuLe)).toEqual(
      l
        .map((s) => s.recuLe)
        .sort()
        .reverse(),
    );
  });

  it('ne met jamais une entrée à la fois dans le bandeau et dans la liste', () => {
    // Tirage à graine fixe : toujours les mêmes soixante entrées.
    let graine = 7;
    const de = <T>(choix: T[]): T => {
      graine = (graine * 1103515245 + 12345) % 2 ** 31;
      return choix[graine % choix.length]!;
    };
    const l = Array.from({ length: 60 }, () =>
      entree({
        tri: de([
          null,
          tri('tache'),
          tri('classer'),
          tri('doublon'),
          tri('repondre'),
          tri('a_voir'),
        ]),
        revientLe: de([null, null, DEMAIN, midi('2027-01-05')]),
        echeance: de([null, midi('2027-01-04'), midi('2027-01-06'), midi('2027-02-01')]),
        type: de(['autre', 'mail_a_repondre', 'a_valider'] as const),
        reponseCopieeLe: de([null, null, midi('2027-01-05')]),
      }),
    );
    const bandeau = aRanger(l, MERCREDI).map((s) => s.id);
    const liste = groupes(l, 'decider', 'echeance', MERCREDI).flatMap((g) => g.lignes);
    expect(bandeau.length).toBeGreaterThan(5);
    expect(liste.filter((s) => bandeau.includes(s.id))).toEqual([]);
    const attente = groupes(l, 'attente', 'echeance', MERCREDI).flatMap((g) => g.lignes);
    expect(bandeau.length + liste.length + attente.length).toBe(60);
    expect(comptes(l, MERCREDI)).toMatchObject({
      decider: bandeau.length + liste.length,
      attente: attente.length,
    });
  });

  it('classe ce qui attend par retour, et rend ce qui est revenu', () => {
    const l = [
      entree({ id: 'b', revientLe: '2027-01-11T07:00:00Z' }),
      entree({ id: 'a', revientLe: DEMAIN }),
      entree({ id: 'revenue', revientLe: '2027-01-06T07:00:00Z' }),
    ];
    const g = groupes(l, 'attente', 'echeance', MERCREDI);
    expect(g).toHaveLength(1);
    expect(g[0]!.lignes.map((s) => s.id)).toEqual(['a', 'b']);
    expect(groupes(l, 'decider', 'echeance', MERCREDI)[0]!.lignes.map((s) => s.id)).toEqual([
      'revenue',
    ]);
  });

  it('montre tout ce qui concerne une nature, un client ou un suivi', () => {
    const acme = { id: 'acme', nom: 'Acme' };
    const mandat = { slug: 'mandat', nom: 'Mandat fictif', couleur: '#123456' };
    const l = [
      entree({ entreprise: acme, suivi: true, type: 'devis' }),
      entree({ entreprise: acme, tri: tri('classer') }),
      entree({ entreprise: acme, revientLe: DEMAIN }),
      entree({ entreprise: { id: 'x', nom: 'Ailleurs' }, instance: mandat }),
      entree(),
    ];
    expect(titres(groupes(l, 'e:acme', 'echeance', MERCREDI))).toEqual([
      ['Sans date', 1],
      ['Claude propose de ranger', 1],
      ['En attente', 1],
    ]);
    expect(titres(groupes(l, 'i:mandat', 'echeance', MERCREDI))).toEqual([['Sans date', 1]]);
    expect(titres(groupes(l, 'suivis', 'echeance', MERCREDI))).toEqual([['Sans date', 1]]);
    expect(titres(groupes(l, 'n:produire', 'echeance', MERCREDI))).toEqual([['Sans date', 1]]);
    expect(clients(l, 'simatis', MERCREDI)).toEqual([
      { cle: 'e:acme', nom: 'Acme', couleur: null, n: 2 },
      { cle: 'i:mandat', nom: 'Mandat fictif', couleur: '#123456', n: 1 },
    ]);
  });

  it('compte dans « À décider » ce que Claude propose de ranger, pas ce qui attend', () => {
    const l = [
      entree({ tri: tri('classer') }),
      entree({ suivi: true, revientLe: DEMAIN }),
      entree({ type: 'devis' }),
    ];
    expect(comptes(l, MERCREDI)).toMatchObject({
      decider: 2,
      suivis: 1,
      attente: 1,
      produire: 1,
      note: 1,
      rdv: 0,
    });
  });

  it('lit la vue de l’adresse, et retombe sur « À décider »', () => {
    for (const v of ['suivis', 'attente', 'traitees', 'claude', 'n:rdv', 'e:a-1', 'i:mandat'])
      expect(lireVueInbox(v)).toBe(v);
    for (const v of [null, undefined, '', 'x', 'n:x', 'e:', 'i:a b'])
      expect(lireVueInbox(v)).toBe('decider');
  });
});
