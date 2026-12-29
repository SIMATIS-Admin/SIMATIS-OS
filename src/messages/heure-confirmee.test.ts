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

  // Un mot que l'OS ne comprend pas suffit à le faire taire.
  it.each([
    'Je suis disponible jeudi à 10 h chez un client, on se voit vendredi.',
    'Je garde jeudi à 10 h pour mon dentiste.',
    'C’est noté pour notre réunion interne jeudi à 10 h, je reviens vers vous.',
    'Jeudi à 10 h je serai chez un client.',
    'Jeudi à 10 h je serai en réunion.',
    'Nous serons en séminaire jeudi à 10 h.',
    'Jeudi à 10 h je serai absent.',
    'Jeudi à 10 h c’est bon pour Paul mais je dois vérifier de mon côté.',
    'Jeudi à 10 h me conviendrait mais je dois voir avec Paul.',
    'Jeudi à 10 h me conviendrait si Paul est disponible.',
    'Jeudi à 10 h me convient a priori, je vous confirme demain.',
    'Jeudi à 10 h ? Je vous confirme cela rapidement.',
    'Jeudi à 10 h ? Parfait pour vous ?',
    'Je préfère éviter jeudi à 10 h.',
    'Je préférerais éviter jeudi à 10 h.',
    'Jeudi à 10 h est complet, je suis disponible ensuite.',
    'Jeudi à 10 h, cela me semble compliqué. Je suis disponible la semaine suivante.',
    'Jeudi à 10 h c’est trop tôt pour moi. Vendredi c’est parfait.',
    'Je suis débordé jeudi à 10 h. Avec plaisir plus tard.',
    'OK. La livraison aura lieu jeudi à 10 h.',
    'Bien noté. Le chantier démarre jeudi à 10 h, je vous rappelle ensuite.',
    'C’est parfait. Le webinaire est jeudi à 10 h, vous venez ?',
    'Merci, c’est entendu. Nos bureaux ferment vendredi à 17 h.',
    'D’accord, je vous rappelle jeudi à 10 h.',
    'Ok je vous envoie le document jeudi à 10 h au plus tard.',
    'OK, je vous fais un retour demain à 18 h au plus tard.',
    'Parfait, je vous envoie ça demain avant 18 h.',
    'D’accord, réponse demain à 12 h.',
    'Je vous confirme la réception de votre mail de lundi 4 janvier à 9 h 30.',
    'Je vous confirme la réception du colis jeudi à 10 h.',
    'Mon train arrive jeudi à 10 h, je suis disponible après.',
    'Je suis disponible après jeudi à 10 h.',
    'Jeudi à 10 h, plus possible.',
    'Jeudi à 10 h ce serait bien mais plutôt 11 h.',
    'Jeudi à 10 h ou bien vendredi, je suis disponible.',
    'Jeudi à 10 h ou vendredi 11 h : les deux me vont.',
    'Jeudi à 10 h me va, vendredi aussi.',
    'Plutôt jeudi que vendredi, à 10 h de préférence.',
    'Horaires d’ouverture : lundi au vendredi 9h-18h',
    'OK, merci.\n\nInès Fictive\nOuvert du lundi au vendredi de 9 h à 18 h',
    'Parfait, merci.\nInès\nBoutique ouverte le samedi à 10 h',
    'C’est noté !\n\nInès Fictive\nPermanence téléphonique : mardi 9h - 12h',
    'D’accord.\n--\nInès\nRendez-vous du mardi : 14 h',
    'Merci c’est noté.\n\nCabinet Fictif - Accueil jeudi 10h-12h',
    'OK\nAccueil le mercredi de 14h à 17h',
    'Disponible du lundi au jeudi à 10 h',
    'Je suis disponible du mardi 5 à 14 h au jeudi 7 à 10 h.',
    'Tous les jeudis à 10 h me conviennent.',
    'Un jeudi à 10 h me conviendrait.',
    'Chaque jeudi à 10 h je suis disponible.',
    'Jeudi en 15 à 10 h, ok.',
    'Jeudi 14 à 10 h c’est ok pour la semaine prochaine.',
    'Jeudi soir vers 18 h, c’est ok.',
    'Jeudi à 10 h heure de Montréal, ok.',
    'Jeudi à 10 h (heure de Londres) me convient.',
    'Jeudi à 10h GMT me convient.',
    'Jeudi à 10 h me convient moyennement.',
    'Jeudi à 10 h me convient guère.',
    'Jeudi à 10 h me convient plus du tout.',
    'Jeudi 10h convient pas trop',
    'Jeudi à 10 h m’aurait convenu, j’ai un empêchement.',
    'Jeudi à 10 h m’aurait convenu parfaitement, dommage.',
    'Dommage, jeudi à 10 h c’était parfait.',
    'Hier vous disiez jeudi à 10 h, c’est noté mais je dois décaler.',
    'Jeudi à 10 h, je note mais vous confirme plus tard.',
    'Jeudi à 10 h : à voir avec Paul. OK sur le principe.',
    'OK sur le principe. Jeudi à 10 h à caler avec Paul.',
    'Je bloque jeudi à 10 h en attendant votre retour.',
    'Auriez-vous un créneau ? Jeudi à 10 h serait parfait.',
    'Quand êtes-vous libre ? Moi jeudi à 10 h je suis dispo.',
    'Jeudi à 10 h je suis avec mon expert-comptable, je serai libre à 11 h.',
    'Je serai libre jeudi à 10 h 30 au plus tôt.',
    'Jeudi à 10 h : Parfait Dupont vous recevra.',
    'Jeudi à 10 h je devrais être disponible.',
    'Je pense être disponible jeudi à 10 h.',
    'Normalement jeudi à 10 h me convient, à valider.',
    'Il faudrait que je valide jeudi à 10 h avec ma direction.',
    'Je vous confirme dès que possible pour jeudi à 10 h.',
    'Je vous confirme demain pour jeudi à 10 h.',
    'Je valide avec Paul jeudi à 10 h et je reviens vers vous.',
    'Jeudi 7 janvier à 10 h 00, votre commande est confirmée. Parfait !',
    'Votre rendez-vous de jeudi à 10 h avec le Dr Fictif est confirmé.',
    'OK pour jeudi à 9h du soir.',
    'OK jeudi à 2 h de l’après-midi.',
    'OK pour jeudi à 10h moins le quart.',
    'OK pour jeudi à 10h et demie.',
    'OK pour jeudi 3 h pm.',
  ])('trop peu sûr : « %s »', (texte) => {
    expect(lu(texte)).toBeNull();
    expect(lu(texte, PROPOSES)).toBeNull();
  });

  it.each([
    'Jeudi ou mardi, je vous confirme.',
    'Je vous confirme avant jeudi.',
    'Ok, je vous réponds jeudi.',
    'D’accord, je regarde et je vous réponds mercredi.',
    'Merci, c’est noté. Je reviens vers vous mardi.',
    'Parfait, je vois avec Paul et reviens vers vous mercredi.',
    'Ok je serai en déplacement jeudi, je reviens vers vous.',
    'Ok pour le devis. Je serai absent jeudi.',
    'Aucun de ces créneaux. Je suis disponible jeudi après-midi.',
    'Jeudi après-midi me convient.',
    'Mardi matin me convient.',
    'Mercredi en fin de journée me convient.',
    'Mercredi 13 me convient.',
    'Je suis disponible jeudi vers midi.',
    'Jeudi à midi me convient.',
    'Jeudi midi me convient.',
    'Jeudi à 10 h je suis en rendez-vous.',
    'Jeudi à 10 h, j’ai déjà quelque chose.',
    'Jeudi à 10 h c’est complet.',
    'Jeudi à 10 h trop tôt. ',
    'Bonjour, jeudi 10 h, je suis en formation. Désolé.',
    'Le 6 je suis en formation, c’est noté pour la suite.',
    'J’ai une réunion jeudi à 10 h.',
  ])('ne prend pas un des créneaux proposés : « %s »', (texte) =>
    expect(lu(texte, PROPOSES)).toBeNull(),
  );

  it.each([
    'Bonjour Marc\nJeudi à 10 h me convient\nCordialement\nInès Fictive',
    'Oui, jeudi à 10 h.',
    'Très bien pour jeudi 10h, merci Marc.',
    'Parfait Marc, à jeudi 10 h alors !',
    'Je confirme notre rendez-vous de jeudi à 10 h.',
    'C’est bon pour moi jeudi 7 janvier à 10 h.',
    'Je vous confirme notre rendez-vous du jeudi 7 janvier à 10h.',
    'OK pour jeudi 10h en visio.',
    'Partante pour jeudi à 10h !',
    'Jeudi 10h, ça marche',
    'Jeudi 10 h c’est tout bon',
    'Le créneau de jeudi 10h me convient',
    'Je serai là jeudi à 10 h.',
    'Jeudi matin à 10 h me convient.',
    'Jeudi à 10 h me convient, je vous envoie le dossier avant.',
    'Jeudi à 10 h me convient.\n\nInès\nDu lundi au vendredi de 9h à 18h',
  ])('courant, et compris : « %s »', (texte) => expect(lu(texte)).toBe(JEUDI));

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
    expect(lu('Va pour mardi !', PROPOSES)).toBe('2027-01-12T14:30:00.000Z');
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
    'De\u00a0: Marc Fictif <marc@exemple.example>\nEnvoyé\u00a0: mardi 5 janvier 2027\nJeudi à 10 h',
    '*De :* Marc Fictif <marc@exemple.example>\n*Envoyé :* mardi 5 janvier 2027\nJeudi à 10 h',
    'De : Marc Fictif\nÀ : Inès\nEnvoyé : mardi 5 janvier 2027\nJeudi à 10 h',
    'De: Marc Fictif\nObjet: Visio\nDate: 5 janvier 2027 à 09:12\nJeudi à 10 h',
    'Marc Fictif a écrit :\nJeudi à 10 h',
    'Début du message réexpédié :\n\nDe: Marc Fictif\nJeudi à 10 h',
    'Début du message transféré :\n\nDe: Marc Fictif\nJeudi à 10 h',
  ])('sans la réponse citée : %s', (cite) => {
    const mail = `D’accord.\n\n${cite}`;
    expect(ecritDe(mail)).toBe('D’accord.');
    // Tels qu'ils arrivent, les mails finissent leurs lignes autrement.
    expect(ecritDe(mail.replaceAll('\n', '\r\n'))).toBe('D’accord.');
  });
  it('tout, quand rien n’est cité', () => {
    const texte = 'Le devis est prêt. De : rien.\nIl a écrit son accord.';
    expect(ecritDe(texte)).toBe(texte);
  });
});
