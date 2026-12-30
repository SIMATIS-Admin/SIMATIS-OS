import { describe, expect, it } from 'vitest';
import { sansDanger } from '../mail/sans-danger.js';
import { corpsDuPilote, mailDe, type Horaire } from './prevenir.js';

const horaire = (debut: string, fin: string, plus: Partial<Horaire> = {}): Horaire => ({
  debut: new Date(debut),
  fin: new Date(fin),
  journee: false,
  lieu: null,
  lienVisio: null,
  ...plus,
});
const mardi = horaire('2027-01-05T09:00:00Z', '2027-01-05T10:00:00Z');
const jeudi = horaire('2027-01-07T13:30:00Z', '2027-01-07T14:30:00Z');
const nouveau = (apres: Horaire, serie = false) => ({ avant: null, apres, serie });
const texte = (html: string) => html.replace(/<[^>]+>/g, '|').replace(/\|+/g, '|');

describe('Le mail qui prévient d’un changement', () => {
  it('déplacé : l’ancien et le nouvel horaire, rien d’autre', () => {
    const m = mailDe({ avant: mardi, apres: jeudi, serie: false }, 'Bonjour Léa,');
    expect(m.objet).toBe('Rendez-vous déplacé au jeudi 7 janvier à 14 h 30');
    expect(texte(m.corps)).toBe(
      '|Bonjour Léa,|Notre rendez-vous du mardi 5 janvier à 10 h est déplacé au jeudi 7 janvier à 14 h 30.|Bien à vous,|',
    );
  });

  it('même jour, durée seule, journée entière, série', () => {
    const phrase = (avant: Horaire, apres: Horaire, serie = false) =>
      texte(mailDe({ avant, apres, serie }, 'Bonjour,').corps).split('|')[2];
    expect(phrase(mardi, { ...mardi, debut: new Date('2027-01-05T08:00:00Z') })).toBe(
      'Notre rendez-vous du mardi 5 janvier à 10 h est avancé à 9 h le même jour.',
    );
    expect(phrase(mardi, horaire('2027-01-05T14:00:00Z', '2027-01-05T15:00:00Z'))).toBe(
      'Notre rendez-vous du mardi 5 janvier à 10 h est repoussé à 15 h le même jour.',
    );
    expect(phrase(mardi, { ...mardi, fin: new Date('2027-01-05T10:30:00Z') })).toBe(
      'Notre rendez-vous du mardi 5 janvier à 10 h se terminera à 11 h 30.',
    );
    expect(phrase(mardi, { ...mardi, fin: new Date('2027-01-06T14:00:00Z') })).toBe(
      'Notre rendez-vous du mardi 5 janvier à 10 h se terminera le mercredi 6 janvier à 15 h.',
    );
    const salon = horaire('2027-01-04T23:00:00Z', '2027-01-05T23:00:00Z', { journee: true });
    expect(phrase(salon, { ...salon, fin: new Date('2027-01-07T23:00:00Z') })).toBe(
      'Notre rendez-vous du mardi 5 janvier durera jusqu’au jeudi 7 janvier.',
    );
    expect(
      phrase(mardi, horaire('2027-01-06T23:00:00Z', '2027-01-07T23:00:00Z', { journee: true })),
    ).toBe('Notre rendez-vous du mardi 5 janvier à 10 h est déplacé au jeudi 7 janvier.');
    expect(phrase(mardi, jeudi, true)).toBe(
      'Notre rendez-vous régulier du mardi 5 janvier à 10 h est déplacé au jeudi 7 janvier à 14 h 30, et les suivants avec lui.',
    );
  });

  it('annulé, et nouveau avec son lieu ou sa visio', () => {
    expect(mailDe({ avant: mardi, apres: null, serie: false }, 'Bonjour,')).toMatchObject({
      objet: 'Rendez-vous du mardi 5 janvier à 10 h annulé',
      corps: expect.stringContaining(
        'Notre rendez-vous du mardi 5 janvier à 10 h est annulé.',
      ) as string,
    });
    const visio = { ...mardi, lieu: '3 rue <Fictive>', lienVisio: 'https://kmeet.example/x' };
    const m = mailDe({ avant: null, apres: visio, serie: false }, 'Bonjour,');
    expect(m.objet).toBe('Rendez-vous du mardi 5 janvier à 10 h');
    expect(m.corps).toContain('Je vous confirme notre rendez-vous du mardi 5 janvier à 10 h.');
    expect(m.corps).toContain('Lieu : 3 rue &lt;Fictive&gt;');
    expect(m.corps).toContain('<a href="https://kmeet.example/x">https://kmeet.example/x</a>');
  });

  it('régulier : le rythme et la fin', () => {
    const regle = 'FREQ=WEEKLY;UNTIL=20270624T215959Z';
    const m = mailDe(nouveau({ ...mardi, regle }, true), 'Bonjour,');
    expect(m.corps).toContain(
      'Je vous confirme notre rendez-vous régulier du mardi 5 janvier à 10 h, puis chaque semaine jusqu’au 24 juin 2027.',
    );
    expect(corpsDuPilote('Bonjour,', nouveau({ ...mardi, regle }, true))).toContain(
      '<p>Mardi 5 janvier, 10 h à 11 h, puis chaque semaine jusqu’au 24 juin 2027</p>',
    );
    // Une répétition que l'OS ne sait pas dire ; une seule date d'une série.
    const rare = { ...mardi, regle: 'FREQ=WEEKLY;BYDAY=TU,TH' };
    expect(corpsDuPilote('Bonjour,', nouveau(rare, true))).toContain(
      '10 h à 11 h, puis les dates suivantes',
    );
    expect(corpsDuPilote('Bonjour,', nouveau({ ...mardi, regle }))).toContain('10 h à 11 h</p>');
  });

  it('le 1er, et une autre année : écrits comme on les dit', () => {
    const premier = horaire('2028-02-01T08:05:00Z', '2028-02-01T09:00:00Z');
    expect(mailDe({ avant: null, apres: premier, serie: false }, 'Bonjour,').objet).toBe(
      'Rendez-vous du mardi 1er février à 9 h 05',
    );
  });
});

describe('Le mail écrit par Marc', () => {
  const salle = 'https://kmeet.example/salle?a=1&b=2';

  it('son texte tel quel, puis le bouton, l’adresse en clair et la date', () => {
    const corps = corpsDuPilote(
      'Bonjour Léa,\n\nÀ <jeudi> & merci,\nMarc\n\n\nFin\n',
      nouveau({ ...mardi, lienVisio: salle }),
    );
    expect(corps).toMatch(
      /^<p>Bonjour Léa,<\/p><p>À &lt;jeudi&gt; &amp; merci,<br>Marc<\/p><p>Fin<\/p><table/,
    );
    expect(texte(corps)).toContain('Rejoindre la visio');
    // Lisible même quand la messagerie retire le bouton.
    expect(corps.split('</table>')[1]).toBe(
      '<p>Mardi 5 janvier, 10 h à 11 h<br><a href="https://kmeet.example/salle?a=1&amp;b=2">https://kmeet.example/salle?a=1&amp;b=2</a></p>',
    );
    // Le bouton passe le filtre des mails envoyés.
    expect(sansDanger(corps)).toContain('background:#');
  });

  it('sans visio : ni bouton ni adresse ; journées entières', () => {
    // Une heure ne se coupe pas en fin de ligne.
    expect(corpsDuPilote('À 9 h, ou 14 h 30. 3 heures.', nouveau(mardi))).toContain(
      '<p>À 9\u00a0h, ou 14\u00a0h\u00a030. 3 heures.</p>',
    );
    expect(corpsDuPilote('Bonjour,', nouveau(mardi))).toBe(
      '<p>Bonjour,</p><p>Mardi 5 janvier, 10 h à 11 h</p>',
    );
    const salon = horaire('2027-01-04T23:00:00Z', '2027-01-05T23:00:00Z', { journee: true });
    expect(corpsDuPilote('Bonjour,', nouveau(salon))).toContain('<p>Mardi 5 janvier</p>');
    expect(
      corpsDuPilote('Bonjour,', nouveau({ ...salon, fin: new Date('2027-01-07T23:00:00Z') })),
    ).toContain('<p>Du mardi 5 janvier au jeudi 7 janvier</p>');
    expect(
      corpsDuPilote('Bonjour,', nouveau(horaire('2027-01-05T22:00:00Z', '2027-01-06T01:00:00Z'))),
    ).toContain('<p>Mardi 5 janvier, 23 h au mercredi 6 janvier, 2 h</p>');
  });
});
