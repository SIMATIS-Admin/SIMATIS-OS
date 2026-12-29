import { describe, expect, it } from 'vitest';
import type { AttenteCockpit, CandidatCockpit } from '../../api.js';
import {
  adresseDe,
  aFaire,
  aPreparer,
  lots,
  lotsFinis,
  tachesDuLot,
  type LigneCockpit,
} from './lots.js';

const carte = (id: string, c: Partial<CandidatCockpit> = {}): CandidatCockpit => ({
  id: `tache:${id}`,
  genre: 'tache',
  sourceId: id,
  espace: 'propre',
  titre: id,
  minutes: 30,
  estimee: false,
  urgence: null,
  echeance: null,
  ...c,
});
const mail = (id: string, c: Partial<CandidatCockpit> = {}) =>
  carte(id, { mail: 'relance', personne: id, minutes: 5, ...c });
const RIEN: AttenteCockpit = {
  inbox: { n: 0, natures: {}, proposees: 0 },
  mails: { n: 0, noms: [] },
  campagnes: [],
};
const faireLots = (candidats: CandidatCockpit[], attente: Partial<AttenteCockpit> = {}) =>
  lots(
    candidats,
    { ...RIEN, ...attente },
    {
      slug: 'propre',
      dansBoite: 'dans l’Inbox',
      nomEspace: (s) => (s === 'propre' ? 'Mon activité' : 'Mandat Alpha'),
    },
  );

describe('lots', () => {
  it('réunit les relances prêtes de tous les espaces ; une personne compte une fois', () => {
    const [lot, ...autres] = faireLots([
      mail('m1', { mail: 'prete', minutes: 2 }),
      mail('m2', { mail: 'prete', minutes: 2, espace: 'mandat' }),
      mail('m3', { mail: 'prete', minutes: 2, personne: 'm1' }),
      mail('ailleurs'),
      carte('t'),
    ]);
    expect(lot).toMatchObject({
      id: 'relances',
      titre: '2 relances à relire',
      detail: 'Mon activité et Mandat Alpha',
      minutes: 4,
      lien: '#/propre/cockpit/enchainer/relances',
    });
    expect(lot?.taches.map((c) => c.sourceId)).toEqual(['m1', 'm2', 'm3']);
    expect(autres).toEqual([]);
  });

  it('une ligne par campagne à relire, même sans tâche qui la rappelle', () => {
    const r = faireLots([mail('a', { mail: 'campagne', campagne: 'k1', ecran: '#/k1' })], {
      campagnes: [
        { id: 'k1', espace: 'mandat', n: 12 },
        { id: 'k2', espace: 'propre', n: 1 },
      ],
    });
    expect(r.map((l) => [l.titre, l.detail, l.lien, l.minutes])).toEqual([
      ['12 mails de campagne à relire', 'Mandat Alpha', '#/mandat/prospection/ouvrir/k1', 24],
      ['1 mail de campagne à relire', 'Mon activité', '#/propre/prospection/ouvrir/k2', 2],
    ]);
    expect(new Set(r.map((l) => l.id)).size).toBe(2);
  });

  it('nomme ceux qui attendent un mail', () => {
    const mails = (n: number, noms: string[]) => faireLots([], { mails: { n, noms } })[0];
    expect(mails(1, ['Camille Exemple'])).toMatchObject({
      titre: '1 mail à répondre',
      detail: 'Camille Exemple',
      lien: '#/propre/messages/onglet/mails',
      minutes: 5,
    });
    expect(mails(3, ['Camille', 'Louis', 'Nadia'])?.detail).toBe('Camille, Louis et Nadia');
    expect(mails(6, ['Camille', 'Louis', 'Nadia'])?.detail).toBe(
      'Camille, Louis, Nadia et 3 autres mails',
    );
    // Trois mails de la même personne : elle est nommée une fois.
    expect(mails(3, ['Camille'])?.detail).toBe('Camille');
  });

  it('détaille l’Inbox par nature, la plus nombreuse d’abord, et ce que Claude propose', () => {
    const inbox = (i: AttenteCockpit['inbox']) => faireLots([], { inbox: i })[0];
    expect(
      inbox({
        n: 8,
        natures: { autre: 2, linkedin: 2, compte_rendu: 3, visio: 1 },
        proposees: 3,
      }),
    ).toMatchObject({
      id: 'inbox',
      titre: '8 entrées dans l’Inbox',
      detail:
        '3 comptes rendus à écrire, 2 messages LinkedIn, 1 visio enregistrée et 2 autres. 3 peuvent être rangées tout de suite.',
      // Une entrée déjà triée se valide en une minute.
      minutes: 28,
      lien: '#/propre/messages/onglet/inbox',
    });
    expect(inbox({ n: 1, natures: { autre: 1 }, proposees: 0 })).toMatchObject({
      titre: '1 entrée dans l’Inbox',
      detail: '1 à lire',
    });
  });

  it('au-delà de trois natures, réunit les plus petites', () => {
    const natures = { devis: 1, linkedin: 4, compte_rendu: 3, visio: 2, a_valider: 1 };
    expect(faireLots([], { inbox: { n: 11, natures, proposees: 0 } })[0]?.detail).toBe(
      '4 messages LinkedIn, 3 comptes rendus à écrire, 2 visios enregistrées et 2 autres',
    );
  });

  it('respecte l’ordre, et tait ce qui est vide', () => {
    expect(faireLots([])).toEqual([]);
    expect(
      faireLots([mail('b', { mail: 'prete' })], {
        campagnes: [{ id: 'k', espace: 'propre', n: 1 }],
        inbox: { n: 1, natures: { devis: 1 }, proposees: 0 },
        mails: { n: 1, noms: ['Camille'] },
      }).map((l) => l.genre),
    ).toEqual(['relances', 'campagne', 'mails', 'inbox']);
  });
});

describe('aFaire', () => {
  const vue = (l: LigneCockpit) =>
    l.genre === 'mails' ? [l.mail, l.espace, l.personnes, l.minutes] : l.sourceId;

  it('garde cinq lignes dans l’ordre du serveur, quelle que soit leur durée', () => {
    const r = aFaire(Array.from({ length: 8 }, (_, n) => carte(`c${n}`, { minutes: 240 })));
    expect(r.priorites.map(vue)).toEqual(['c0', 'c1', 'c2', 'c3', 'c4']);
    expect(r.plusTard.map(vue)).toEqual(['c5', 'c6', 'c7']);
  });

  it('laisse aux lots ce qui est préparé, et à l’Inbox ses entrées', () => {
    const r = aFaire([
      carte('sujet', { genre: 'sujet' }),
      mail('p', { mail: 'prete' }),
      mail('k', { mail: 'campagne' }),
      mail('a', { mail: 'attendue' }),
      carte('t'),
      carte('s', { genre: 'seance' }),
    ]);
    expect(r.priorites.map(vue)).toEqual(['t', 's']);
  });

  it('réunit les mails d’un espace à la place du premier, sans mêler les espaces ni les genres', () => {
    const r = aFaire([
      mail('m1'),
      carte('t'),
      mail('m2'),
      mail('x1', { mail: 'autre', personne: undefined }),
      mail('m3', { espace: 'mandat' }),
      mail('m4', { personne: 'm1', minutes: 20 }),
      mail('x2', { mail: 'autre', personne: undefined }),
    ]);
    expect(r.priorites.map(vue)).toEqual([
      ['relance', 'propre', 2, 10],
      't',
      ['autre', 'propre', 2, 10],
      'm3',
    ]);
    expect(new Set(r.priorites.map((l) => l.id)).size).toBe(4);
  });
});

describe('aPreparer', () => {
  const attendue = (id: string, espace = 'propre') => mail(id, { mail: 'attendue', espace });
  it('dit où en est Claude, espace par espace', () => {
    const relances = (max: number, preparation: 'demandee' | 'en_cours' | null) => ({
      propre: { max, preparation },
    });
    const candidats = [
      attendue('a'),
      attendue('b'),
      mail('c', { mail: 'attendue', personne: 'a' }),
      mail('p', { mail: 'prete' }),
    ];
    const etat = (r: ReturnType<typeof relances>) => aPreparer(candidats, r)[0]?.etat;
    expect(aPreparer(candidats, relances(5, null))).toEqual([
      { espace: 'propre', n: 2, max: 5, etat: 'possible' },
    ]);
    expect(etat(relances(1, null))).toBe('plein');
    expect(etat(relances(5, 'demandee'))).toBe('demandee');
    expect(etat(relances(5, 'en_cours'))).toBe('en_cours');
    expect(aPreparer([attendue('a', 'mandat')], relances(5, null))).toEqual([]);
  });
});

describe('la page où l’on enchaîne', () => {
  const m1 = mail('m1', { mail: 'prete', personne: 'p1' });
  const m2 = mail('m2', { mail: 'relance', personne: 'p1' });
  const m3 = mail('m3', { mail: 'relance', personne: 'p2' });
  const m4 = mail('m4', { mail: 'relance', personne: 'p1' });
  const ailleurs = mail('m5', { mail: 'relance', personne: 'p1', espace: 'autre' });
  const appel = carte('a1', { appel: true, personne: 'p1' });
  const candidats = [m1, m2, m3, m4, ailleurs, appel, carte('t1')];
  const ids = (lot: string, enCours: CandidatCockpit | null = null) =>
    tachesDuLot(lot, { candidats, enCours }).map((c) => c.sourceId);

  it('retrouve les tâches d’une adresse', () => {
    expect(ids('relances')).toEqual(['m1']);
    expect(ids('contacts-propre')).toEqual(['m2', 'm3', 'm4']);
    // Une personne ne reçoit qu'un mail pour ses deux tâches ; un appel reste seul.
    expect(ids('m4')).toEqual(['m2', 'm4']);
    expect(ids('a1')).toEqual(['a1']);
    expect(ids('inconnue')).toEqual([]);
  });

  it('la tâche en cours suit les mails de sa personne, ou s’ouvre seule', () => {
    const enCours = mail('m0', { mail: 'relance', personne: 'p2' });
    expect(ids('contacts-propre', enCours)).toEqual(['m0', 'm2', 'm3', 'm4']);
    expect(ids('m3', enCours)).toEqual(['m0', 'm3']);
    expect(ids('m2', enCours)).toEqual(['m2', 'm4']);
    expect(ids('m0', enCours)).toEqual(['m0', 'm3']);
  });

  it('donne l’adresse de ce qui s’y traite, et de rien d’autre', () => {
    const { priorites } = aFaire([m2, m3, mail('x', { mail: 'autre', personne: undefined })]);
    expect(priorites.map((l) => adresseDe('propre', l))).toEqual([
      '#/propre/cockpit/enchainer/contacts-propre',
      null,
    ]);
    expect(adresseDe('propre', appel)).toBe('#/propre/cockpit/enchainer/a1');
    expect(adresseDe('propre', carte('h1', { ecrire: true, personne: 'p' }))).toBe(
      '#/propre/cockpit/enchainer/h1',
    );
    expect(adresseDe('propre', carte('t1'))).toBeNull();
    expect(adresseDe('propre', mail('k', { mail: 'campagne' }))).toBeNull();
    expect(faireLots([m1])[0]?.lien).toBe('#/propre/cockpit/enchainer/relances');
  });
});

describe('lotsFinis', () => {
  const lot = (id: string, genre: 'relances' | 'campagne' | 'mails' | 'inbox') => ({ id, genre });
  it('garde ce qui a été vu aujourd’hui et n’est plus là ; le lendemain, oublie', () => {
    const cle = (jour: string) => `essai:${jour}`;
    expect(
      lotsFinis(cle('12'), [lot('relances', 'relances'), lot('campagne:a', 'campagne')]),
    ).toEqual([]);
    expect(lotsFinis(cle('12'), [lot('inbox', 'inbox')])).toEqual([
      'Relances relues',
      'Campagne relue',
    ]);
    // Un lot qui revient n'est plus terminé.
    expect(lotsFinis(cle('12'), [lot('relances', 'relances')])).toEqual([
      'Campagne relue',
      'Inbox à jour',
    ]);
    expect(lotsFinis(cle('13'), [])).toEqual([]);
    lotsFinis(cle('13'), [lot('campagne:a', 'campagne'), lot('campagne:b', 'campagne')]);
    expect(lotsFinis(cle('13'), [])).toEqual(['2 campagnes relues']);
    // Passer par le Cockpit d'un client n'efface pas ce qui est fini ici.
    lotsFinis('mandat-a:2027-01-13', [lot('relances', 'relances')]);
    expect(lotsFinis(cle('13'), [])).toEqual(['2 campagnes relues']);
  });
});
