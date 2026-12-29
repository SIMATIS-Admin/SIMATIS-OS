import { describe, expect, it } from 'vitest';
import { heureConfirmee } from './heure-confirmee.js';
import { ecritDe } from './texte-cite.js';

// Lundi 4 janvier 2027, 9 h à Paris.
const LUNDI = new Date('2027-01-04T08:00:00Z');
const JEUDI = '2027-01-07T09:00:00.000Z';
const PROPOSES = ['2027-01-06T13:00:00Z', JEUDI, '2027-01-12T14:30:00Z'].map((d) => new Date(d));
const lu = (texte: string, proposes: Date[] = [], ecritLe = LUNDI) =>
  heureConfirmee(texte, { ecritLe, proposes })?.toISOString() ?? null;

describe('L’heure qu’un client confirme dans son mail', () => {
  it.each([
    'Bonjour Marc,\n\nJeudi à 10 h me convient.\n\nInès',
    'Bonjour Marc, jeudi à 10h me convient très bien, merci.',
    'OK pour jeudi 7 janvier à 10h00 !',
    'Parfait, va pour le jeudi 7 à 10 heures',
    'Le 7 janvier à 10 h, c’est noté.',
    'Je vous confirme le 7/01 à 10:00.',
    'Parfait pour nous. Jeudi à 10 h donc.',
    'Jeudi 7 janvier 2027, 10 h. Avec plaisir !',
    'Pas de souci pour jeudi à\n10 h, n’hésitez pas à inviter Paul.',
    'Jeudi à 10h c’est parfait, pouvez-vous m’envoyer le lien ?',
    'Je ne suis pas là mercredi à 14 h. Jeudi à 10 h me va.',
    'Mercredi à 14 h je ne peux pas, en revanche jeudi à 10 h me convient.',
    'Je suis disponible jeudi de 10 h à 11 h.',
    'Je suis disponible jeudi de 10h00 à 11h30.',
    'À jeudi 10 h, bonne journée',
    'Nous sommes d’accord pour le jeudi 07/01/2027 à 10h',
  ])('« %s »', (texte) => expect(lu(texte)).toBe(JEUDI));

  it('demain, et l’heure de Paris en été', () => {
    expect(lu('Demain à 14h30, ça me va.')).toBe('2027-01-05T13:30:00.000Z');
    expect(lu('Entendu pour le 6 juillet à 9 h.')).toBe('2027-07-06T07:00:00.000Z');
    expect(lu('OK pour lundi 4 janvier à 9h.', [], new Date('2026-12-28T08:00:00Z'))).toBe(
      '2027-01-04T08:00:00.000Z',
    );
  });

  it.each([
    'Jeudi à 10 h, ça vous va ?',
    'Seriez-vous disponible jeudi à 10 h ?',
    'Jeudi à 10 h ne me convient pas.',
    'Malheureusement je suis pris jeudi à 10 h.',
    'J’ai un rendez-vous jeudi à 10 h.',
    'Merci de reporter jeudi à 10 h, c’est noté.',
    'Suite à notre échange de jeudi dernier à 10 h, c’est noté.',
    'Jeudi à 10 h ou 14 h me convient.',
    'Jeudi à 10 h ou vendredi à 14 h, parfait pour moi.',
    'Je suis disponible jeudi à partir de 10 h.',
    'Je suis libre jeudi entre 10 h et 12 h.',
    'Jeudi prochain à 10 h me convient.',
    'Jeudi à 10 h la semaine prochaine me convient.',
    'Lundi à 10 h me convient.',
    'OK pour mercredi 7 janvier à 10 h.',
    'Le salon ouvre jeudi 7 janvier à 10 h.',
    'Jeudi me convient.',
    'Parfait, à bientôt.',
    'Merci de me confirmer jeudi à 10 h.',
    'Dites-moi si vous êtes libre jeudi à 10 h.',
    'Parfait. Jeudi à 10 h, ça vous va ?',
    'Après-demain à 10 h me convient peut-être.',
    'Je suis disponible jeudi de 10 à 12 h.',
    'Jeudi à 10 h me convient, sous réserve de mon associé.',
    'Je vous confirme le 32 janvier à 10 h.',
    'Je vous confirme jeudi à 27 h.',
    '',
  ])('rien de sûr : « %s »', (texte) => expect(lu(texte)).toBeNull());

  it('un des créneaux proposés se reconnaît à moins', () => {
    for (const texte of [
      'Jeudi à 10 h',
      'Jeudi me convient.',
      '10 h me convient',
      'Le 7 me va très bien.',
      'Jeudi prochain à 10 h me convient.',
    ])
      expect(lu(texte, PROPOSES)).toBe(JEUDI);
    expect(lu('Mardi à 15h30 me va', PROPOSES)).toBe('2027-01-12T14:30:00.000Z');
  });

  it('une autre heure que celles proposées compte si elle est dite clairement', () => {
    expect(lu('Je préfère vendredi à 11 h.', PROPOSES)).toBe('2027-01-08T10:00:00.000Z');
    expect(lu('Vendredi me conviendrait mieux.', PROPOSES)).toBeNull();
    expect(lu('Jeudi me convient.', [...PROPOSES, new Date('2027-01-07T13:00:00Z')])).toBeNull();
  });
});

describe('Ce que l’auteur d’un mail a écrit lui-même', () => {
  it.each([
    'Le mar. 5 janv. 2027 à 09:12, Marc Fictif <marc@exemple.example> a écrit :\n> Jeudi à 10 h',
    'Le mar. 5 janv. 2027 à 09:12, Marc Fictif <marc@exemple.example> a\nécrit :\nJeudi à 10 h',
    'Le mar. 5 janv. 2027 à 09:12, Marc Fictif\n<marc@exemple.example> a écrit :\nJeudi à 10 h',
    'On Tue, Jan 5, 2027, Marc wrote:\nJeudi à 10 h',
    '-----Message d’origine-----\nJeudi à 10 h',
    '________________________________\nDe : Marc\nJeudi à 10 h',
    'De : Marc Fictif <marc@exemple.example>\nEnvoyé : mardi 5 janvier 2027 09:12\nJeudi à 10 h',
  ])('sans la réponse citée : %s', (cite) =>
    expect(ecritDe(`D’accord.\n\n${cite}`)).toBe('D’accord.'),
  );
  it('tout, quand rien n’est cité', () => {
    const texte = 'Le devis est prêt. De : rien.\nIl a écrit son accord.';
    expect(ecritDe(texte)).toBe(texte);
  });
});
