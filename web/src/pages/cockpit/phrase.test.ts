import { describe, expect, it } from 'vitest';
import type { CandidatCockpit, CreneauCockpit } from '../../api.js';
import type { Lot } from './lots.js';
import { phrase, type EntreesPhrase } from './phrase.js';

const a = (heure: string) => `2027-01-12T${heure}:00.000Z`;
const t = (heure: string) => Date.parse(a(heure));
const rdv = (debut: string, fin: string, titre = 'V - Nordalis x Marc - Diagnostic') =>
  ({
    titre,
    debut: a(debut),
    fin: a(fin),
    reserve: false,
    lien: `#/rdv/${debut}`,
  }) as CreneauCockpit;
const lot = (titre: string, minutes: number): Lot => ({
  id: titre,
  genre: 'relances',
  icone: 'send',
  titre,
  detail: '',
  minutes,
  lien: '#/lot',
  taches: [],
});
const carte = (
  titre: string,
  minutes: number,
  c: Partial<CandidatCockpit> = {},
): CandidatCockpit => ({
  id: titre,
  genre: 'tache',
  sourceId: titre,
  espace: 'propre',
  titre,
  minutes,
  estimee: false,
  urgence: null,
  echeance: null,
  ...c,
});
// 9 h UTC, 10 h à Paris.
const dire = (e: Partial<EntreesPhrase>) =>
  phrase({
    agenda: [],
    agendaLu: true,
    maintenant: t('09:00'),
    lots: [],
    priorites: [],
    aPreparer: 0,
    faits: 0,
    enCours: false,
    ...e,
  });
const RELANCES = lot('5 relances à relire', 10);
const INBOX = lot("12 entrées dans l'Inbox", 40);

describe('phrase : le temps', () => {
  it.each([
    [[rdv('09:40', '10:00')], '40 minutes devant vous avant Nordalis'],
    [[rdv('11:20', '12:00')], '2 h 20 devant vous avant Nordalis'],
    // Arrondi vers le bas : le titre ne change pas chaque minute, et ne promet jamais trop.
    [[rdv('10:14', '11:00')], '1 h 10 devant vous avant Nordalis'],
    [[rdv('09:15', '10:00')], 'Nordalis dans 15 minutes'],
    [[rdv('09:01', '10:00')], 'Nordalis dans 1 minute'],
    [[rdv('08:30', '09:30')], "Nordalis, jusqu'à 10 h 30"],
    [[rdv('07:00', '08:00')], "Plus de rendez-vous aujourd'hui"],
    [[], "Aucun rendez-vous aujourd'hui"],
  ])('%#', (agenda, titre) => {
    expect(dire({ agenda, lots: [RELANCES] }).titre).toBe(titre);
  });

  it('un créneau réservé n’est pas un rendez-vous', () => {
    const reserve = { ...rdv('09:30', '10:00', 'B - Marc'), reserve: true, lien: null };
    expect(dire({ agenda: [reserve], lots: [RELANCES] }).titre).toBe(
      "Aucun rendez-vous aujourd'hui",
    );
  });

  it('un agenda illisible ne promet aucun temps', () => {
    const r = dire({ agendaLu: false, lots: [INBOX] });
    expect(r.titre).toBe('Votre journée');
    expect(r.bouton?.geste).toEqual({ genre: 'lot', lot: INBOX });
  });
});

describe('phrase : ce que « Commencer » ouvre', () => {
  const avant = (minutes: number) => [
    { ...rdv('09:00', '12:00'), debut: new Date(t('09:00') + minutes * 60_000).toISOString() },
  ];

  it('le premier lot qui tient en entier, avec 3 minutes de marge', () => {
    const lots = [INBOX, RELANCES];
    expect(dire({ agenda: avant(13), lots })).toMatchObject({
      sous: 'Commencez par 5 relances à relire, 10 min environ.',
      bouton: { texte: 'Commencer', geste: { genre: 'lot', lot: RELANCES } },
    });
    expect(dire({ agenda: avant(12), lots: [RELANCES] }).bouton?.texte).toBe('Ouvrir la fiche');
  });

  it('tout tient : le dit, et nomme le premier', () => {
    expect(dire({ agenda: avant(60), lots: [RELANCES, INBOX] }).sous).toBe(
      'Tout valider prend 50 minutes environ, en commençant par 5 relances à relire.',
    );
    expect(dire({ lots: [RELANCES] }).sous).toBe(
      'Commencez par 5 relances à relire, 10 min environ.',
    );
  });

  it('aucun ne tient : il entame le premier s’il reste 10 minutes utiles', () => {
    expect(dire({ agenda: avant(20), lots: [INBOX] })).toMatchObject({
      sous: "Le temps d'avancer sur 12 entrées dans l'Inbox.",
      bouton: { geste: { genre: 'lot', lot: INBOX } },
    });
  });

  it('une heure fixée dans le quart d’heure passe devant les lots', () => {
    const appel = carte('Appeler Camille', 10, { urgence: 'heure', echeance: a('09:15') });
    expect(dire({ lots: [RELANCES], priorites: [appel] })).toMatchObject({
      sous: 'À 10 h 15 : « Appeler Camille ».',
      bouton: { geste: { genre: 'ligne', ligne: appel } },
    });
    const loin = { ...appel, echeance: a('09:16') };
    expect(dire({ lots: [RELANCES], priorites: [loin] }).bouton?.geste.genre).toBe('lot');
  });

  it('sans lot, la première tâche qui tient ; une liste de mails sans personne ne s’ouvre pas', () => {
    const long = carte('Fond de dossier', 90);
    const court = carte('Relire le contrat', 15);
    expect(dire({ agenda: avant(30), priorites: [long, court] })).toMatchObject({
      sous: 'Commencez par « Relire le contrat », 15 min environ.',
      bouton: { geste: { genre: 'ligne', ligne: court } },
    });
    const autres = { ...long, genre: 'mails', mail: 'autre', taches: [], personnes: 2 } as never;
    expect(dire({ priorites: [autres, court] }).bouton?.geste).toEqual({
      genre: 'ligne',
      ligne: court,
    });
  });

  it('aucune tâche ne tient en entier : il entame la première', () => {
    const long = carte('Fond de dossier', 90);
    expect(dire({ agenda: avant(40), priorites: [long] })).toMatchObject({
      sous: "Le temps d'avancer sur « Fond de dossier ».",
      bouton: { geste: { genre: 'ligne', ligne: long } },
    });
  });

  it('trop court pour tout : la fiche du rendez-vous', () => {
    expect(dire({ agenda: avant(8), lots: [RELANCES] })).toMatchObject({
      sous: 'Trop court pour commencer autre chose.',
      bouton: { texte: 'Ouvrir la fiche', geste: { genre: 'lien', lien: '#/rdv/09:00' } },
    });
    expect(dire({ agenda: avant(40) }).sous).toBe("Plus rien à faire d'ici là.");
  });

  it('pendant un rendez-vous : sa fiche, et le temps qui suivra', () => {
    const agenda = [rdv('08:30', '09:30'), rdv('10:30', '11:00', 'Suivant')];
    expect(dire({ agenda, lots: [RELANCES] })).toMatchObject({
      sous: 'Ensuite, 1 h devant vous.',
      bouton: { texte: 'Ouvrir la fiche', geste: { genre: 'lien', lien: '#/rdv/08:30' } },
    });
    expect(dire({ agenda: [rdv('08:30', '09:30')] }).sous).toBe(
      "Ensuite, plus de rendez-vous aujourd'hui.",
    );
  });

  it('deux rendez-vous qui s’enchaînent : nomme le second avant de compter le temps', () => {
    const agenda = [rdv('08:30', '09:30'), rdv('09:30', '10:30', 'Suivant')];
    expect(dire({ agenda }).sous).toBe('Ensuite, Suivant. Libre à partir de 11 h 30.');
    // Ils se chevauchent, et un troisième arrive plus tard.
    expect(
      dire({
        agenda: [rdv('08:30', '09:30'), rdv('09:15', '10:00', 'Suivant'), rdv('13:00', '14:00')],
      }).sous,
    ).toBe('Ensuite, Suivant. Libre à partir de 11 h.');
  });

  it('une tâche en cours : le bandeau suffit', () => {
    expect(dire({ lots: [RELANCES], enCours: true })).toMatchObject({ sous: null, bouton: null });
  });

  it('plus rien à faire ni à préparer', () => {
    expect(dire({ faits: 3 })).toEqual({
      titre: "C'est terminé pour aujourd'hui",
      sous: '3 choses faites.',
      bouton: null,
      termine: true,
    });
    expect(dire({ faits: 1 }).sous).toBe('Une chose faite.');
    expect(dire({})).toEqual({
      titre: "Rien ne vous attend aujourd'hui",
      sous: null,
      bouton: null,
      termine: true,
    });
    // Sans agenda, l'écran ne sait pas si la journée est finie.
    expect(dire({ agendaLu: false, faits: 3 })).toMatchObject({
      titre: 'Votre journée',
      sous: 'Plus rien à faire dans vos listes.',
    });
  });

  it('ne dit pas « terminé » quand Claude doit encore écrire des relances', () => {
    expect(dire({ aPreparer: 3, faits: 2 })).toMatchObject({
      titre: "Aucun rendez-vous aujourd'hui",
      sous: 'Il ne reste que 3 relances à préparer par Claude.',
      bouton: null,
    });
    expect(dire({ aPreparer: 1 }).sous).toBe("Il ne reste qu'une relance à préparer par Claude.");
  });
});
