import { describe, expect, it } from 'vitest';
import {
  ACCORD,
  convenuATort,
  dateFausse,
  demandeAccord,
  estConvenu,
  objet,
  rediger,
  suivre,
  visioATort,
  type Invitation,
} from './invitation.js';

const jeudi = { jour: '2027-01-07', de: 9 * 60, journee: false };
const base: Invitation = {
  nature: 'visio',
  prenom: 'Claire',
  quand: jeudi,
  leJourMeme: false,
  confirme: null,
  theme: '',
  lieu: '',
  rythme: null,
  jusquau: null,
  deja: null,
  convenu: null,
  accord: true,
};
const inv = (plus: Partial<Invitation> = {}): Invitation => ({ ...base, ...plus });
const lignes = (...l: string[]) => l.join('\n\n');

describe('rediger', () => {
  it('le jour même, ne dit pas « À jeudi »', () => {
    const tantot = inv({ leJourMeme: true });
    expect(rediger(tantot)).toContain('visio du jeudi 7 janvier à 9 h.');
    expect(rediger(tantot).endsWith('\n\nÀ tout à l’heure,')).toBe(true);
    // Retouché puis repoussé : la fin suit.
    const retouche = rediger(tantot).replace('Bonjour Claire,', 'Chère Claire,');
    expect(suivre(retouche, tantot, inv()).endsWith('\n\nÀ jeudi,')).toBe(true);
    expect(dateFausse(rediger(tantot), tantot)).toBeNull();
  });

  it('écrit le message convenu, avec la demande d’accord', () => {
    expect(rediger(inv())).toBe(
      lignes(
        'Bonjour Claire,',
        'Comme convenu ensemble, voici ci-dessous le lien pour notre visio du jeudi 7 janvier à 9 h.',
        'Avec votre accord, j’enregistrerai notre échange pour en écrire le compte rendu.',
        'À jeudi,',
      ),
    );
  });
  it('une série dit quand elle s’arrête', () => {
    const texte = rediger(inv({ rythme: 'semaine', jusquau: '2027-06-24' }));
    expect(texte).toContain('à 9 h, puis chaque semaine jusqu’au 24 juin 2027.');
    // Cette fin n'est pas une date fausse.
    expect(dateFausse(texte, inv({ rythme: 'semaine', jusquau: '2027-06-24' }))).toBeNull();
    expect(rediger(inv({ rythme: 'mois', jusquau: '2027-07-01' }))).toContain(
      'puis chaque mois jusqu’au 1er juillet 2027.',
    );
  });

  it('remplace une invitation déjà reçue, ou la renvoie', () => {
    const place = inv({ nature: 'rdv', convenu: true });
    expect(rediger({ ...place, deja: 'remplacee' })).toBe(
      lignes(
        'Bonjour Claire,',
        'Comme convenu ensemble, je vous confirme notre rendez-vous du jeudi 7 janvier à 9 h.',
        'Je change d’outil d’agenda : cette invitation remplace la précédente. Pouvez-vous l’accepter à nouveau, pour la garder dans votre agenda ?',
        'À jeudi,',
      ),
    );
    expect(rediger({ ...place, deja: 'renvoyee', rythme: 'semaine', accord: false })).toBe(
      lignes(
        'Bonjour Claire,',
        'Je vous renvoie l’invitation à notre rendez-vous du jeudi 7 janvier à 9 h, puis chaque semaine.',
        'Pouvez-vous l’accepter, pour la garder dans votre agenda ?',
        'À jeudi,',
      ),
    );
  });

  it('dit le thème, la répétition, la demi-heure et le premier du mois', () => {
    const texte = rediger(
      inv({
        prenom: null,
        accord: false,
        theme: ' Point d’étape ',
        rythme: 'quinzaine',
        quand: { jour: '2027-02-01', de: 14 * 60 + 30, journee: false },
      }),
    );
    expect(texte).toBe(
      lignes(
        'Bonjour,',
        'Comme convenu ensemble, voici ci-dessous le lien pour notre visio du lundi 1er février à 14 h 30, puis tous les quinze jours : point d’étape.',
        'À lundi,',
      ),
    );
    expect(rediger(inv({ theme: 'RGPD' }))).toContain(' : RGPD.');
  });
  it('confirme un rendez-vous sur place, sans parler d’enregistrement ni de lien', () => {
    expect(rediger(inv({ nature: 'rdv', lieu: 'Annecy' }))).toBe(
      lignes(
        'Bonjour Claire,',
        'Comme convenu ensemble, je vous confirme notre rendez-vous du jeudi 7 janvier à 9 h, Annecy.',
        'À jeudi,',
      ),
    );
    expect(rediger(inv({ nature: 'rdv', quand: { ...jeudi, journee: true } }))).toContain(
      'notre rendez-vous du jeudi 7 janvier.',
    );
  });
  it('propose au lieu d’affirmer quand le client avait confirmé autre chose', () => {
    const autre = inv({ confirme: { ...jeudi, de: 10 * 60 } });
    expect(estConvenu(autre)).toBe(false);
    expect(rediger(autre)).toBe(
      lignes(
        'Bonjour Claire,',
        'Je vous propose plutôt le jeudi 7 janvier à 9 h pour notre visio. Est-ce possible pour vous ?',
        'Voici ci-dessous le lien pour nous connecter.',
        ACCORD,
        'Bien à vous,',
      ),
    );
    expect(estConvenu(inv({ confirme: jeudi }))).toBe(true);
    // Marc a le dernier mot.
    expect(rediger(inv({ convenu: false }))).toContain('Je vous propose le jeudi 7 janvier à 9 h');
    expect(estConvenu(inv({ confirme: { ...jeudi, de: 600 }, convenu: true }))).toBe(true);
    expect(rediger(inv({ nature: 'rdv', convenu: false, lieu: 'Annecy' }))).toContain(
      'Je vous propose le jeudi 7 janvier à 9 h, Annecy, pour notre rendez-vous. Est-ce possible pour vous ?',
    );
  });
});

describe('objet', () => {
  it('donne le thème, sinon la date', () => {
    expect(objet(inv({ theme: 'Point d’étape' }))).toBe('Notre visio : point d’étape');
    expect(objet(inv({ nature: 'rdv' }))).toBe('Notre rendez-vous du jeudi 7 janvier');
  });
});

describe('suivre', () => {
  const mardi = inv({ quand: { jour: '2027-01-12', de: 14 * 60, journee: false } });
  it('réécrit un message que Marc n’a pas touché', () => {
    const autre = inv({ prenom: 'Paul', theme: 'Bilan', convenu: false });
    expect(suivre(rediger(inv()), inv(), autre)).toBe(rediger(autre));
  });
  it('dans un message retouché, ne change que la date, le thème, le prénom et la fin', () => {
    const retouche = rediger(inv()).replace(
      'Comme convenu ensemble, voici ci-dessous le lien',
      () => 'Voici le lien promis (à garder : $& et $1)',
    );
    const apres = suivre(retouche, inv(), { ...mardi, prenom: 'Paul', theme: 'Bilan' });
    expect(apres).toBe(
      lignes(
        'Bonjour Paul,',
        'Voici le lien promis (à garder : $& et $1) pour notre visio du mardi 12 janvier à 14 h : bilan.',
        ACCORD,
        'À mardi,',
      ),
    );
    // Lettre après lettre, le thème suit encore, puis disparaît.
    const long = suivre(apres, { ...mardi, theme: 'Bilan' }, { ...mardi, theme: 'Bilan annuel' });
    expect(long).toContain('14 h : bilan annuel.');
    expect(suivre(long, { ...mardi, theme: 'Bilan annuel' }, mardi)).toContain('à 14 h.');
  });
  it('garde un message entièrement réécrit', () => {
    const texte = 'Salut Claire,\n\nOn se retrouve en ligne.\n\nMarc';
    expect(suivre(texte, inv(), mardi)).toBe(texte);
  });
  it('retire et remet la demande d’accord, avant la formule de fin', () => {
    const retouche = rediger(inv()).replace('voici ci-dessous', 'voici');
    const sans = suivre(retouche, inv(), inv({ accord: false }));
    expect(sans).not.toContain('enregistrerai');
    expect(suivre(sans, inv({ accord: false }), inv())).toBe(retouche);
    const libre = 'Bonjour Claire,\n\nÀ bientôt';
    expect(suivre(libre, inv({ accord: false }), inv())).toBe(`${libre}\n\n${ACCORD}`);
    // Déjà demandé avec d'autres mots : pas deux fois.
    const sien = 'Je souhaite enregistrer notre échange, est-ce d’accord ?';
    expect(suivre(sien, inv({ accord: false }), inv())).toBe(sien);
  });
  it('ne coupe pas une heure que Marc a écrite lui-même', () => {
    for (const ecrit of ['à 9 h 30', 'à 9h30', 'à 9 h 15', 'à 9 heures 30']) {
      const texte = rediger(inv()).replace('à 9 h', ecrit);
      const juste = inv({ quand: { ...jeudi, de: 9 * 60 + 30 } });
      expect(suivre(texte, inv(), juste), ecrit).toBe(texte);
    }
    const demie = inv({ quand: { ...jeudi, de: 9 * 60 + 30 } });
    const sien = rediger(demie).replace('Bonjour', 'Chère');
    expect(suivre(sien, demie, inv())).toContain('du jeudi 7 janvier à 9 h.');
  });

  it('change le lieu, ou l’ajoute', () => {
    const avant = inv({ nature: 'rdv', lieu: 'Annecy' });
    const retouche = rediger(avant).replace('Comme convenu ensemble, je', 'Je');
    const apres = { ...avant, lieu: 'Chambéry' };
    expect(suivre(retouche, avant, apres)).toContain('à 9 h, Chambéry.');
    expect(suivre(retouche, avant, { ...avant, lieu: '' })).toContain('à 9 h.');
  });
});

describe('dateFausse', () => {
  it('voit une date écrite à la main qui contredit le créneau', () => {
    const texte = rediger(inv()).replace('jeudi 7 janvier à 9 h', 'jeudi 7 janvier à 10 h');
    expect(dateFausse(texte, inv())).toEqual({
      lu: 'jeudi 7 janvier à 10 h',
      juste: 'jeudi 7 janvier à 9 h',
    });
    expect(dateFausse('On se voit Mardi à 14 h.', inv())).toEqual({
      lu: 'Mardi à 14 h',
      juste: 'jeudi 7 janvier à 9 h',
    });
    expect(dateFausse('Rendez-vous vendredi 8 janvier.', inv())).toEqual({
      lu: 'vendredi 8 janvier',
      juste: 'jeudi 7 janvier',
    });
    expect(dateFausse('Le jeudi 7 février, donc.', inv())?.lu).toBe('jeudi 7 février');
    expect(dateFausse('Bonjour,\n\nÀ mardi,', inv())).toEqual({
      lu: 'À mardi,',
      juste: 'À jeudi,',
    });
  });
  it('lit les heures comme on les écrit, et la corrige en entier', () => {
    const mardi = inv({ quand: { jour: '2027-01-12', de: 14 * 60 + 30, journee: false } });
    for (const [ecrit, lu] of [
      ['Rendez-vous jeudi 7 janvier à 10 heures.', 'jeudi 7 janvier à 10 heures'],
      ['Donc jeudi 7 à 10:00.', 'jeudi 7 à 10:00'],
      [
        'Notre visio du jeudi 7 janvier 2027 de 10 h à 11 h.',
        'jeudi 7 janvier 2027 de 10 h à 11 h',
      ],
      ['Mardi 12 janvier vers 15h.', 'Mardi 12 janvier vers 15h'],
      ['Notre visio du 7 janvier à 10 h.', '7 janvier à 10 h'],
      ['Mardi 12 janvier à 14 h.', 'Mardi 12 janvier à 14 h'],
    ] as const)
      expect(dateFausse(ecrit, mardi), ecrit).toEqual({ lu, juste: 'mardi 12 janvier à 14 h 30' });
    for (const juste of [
      'Mardi 12 janvier à 14:30.',
      'Mardi 12 janvier 2027 de 14 h 30 à 15 h 30.',
      'le 12 janvier à 14h30',
      'Suite à notre échange du 3 janvier',
    ])
      expect(dateFausse(juste, mardi), juste).toBeNull();
  });
  it('laisse passer ce qui est juste, vague, ou ce que le client avait confirmé', () => {
    for (const texte of [
      rediger(inv()),
      'Jeudi 7 à 9h, comme prévu.',
      'jeudi 7 janvier à 9\u00a0h',
      'Merci pour votre accueil mardi dernier.',
      'À bientôt,',
    ])
      expect(dateFausse(texte, inv()), texte).toBeNull();
    const confirme = { jour: '2027-01-08', de: 10 * 60, journee: false };
    const texte =
      'Vous m’aviez confirmé vendredi 8 janvier à 10 h, mais jeudi 7 à 9 h m’irait mieux.';
    expect(dateFausse(texte, inv({ confirme }))).toBeNull();
    expect(
      dateFausse('jeudi 7 janvier à 9 h', inv({ quand: { ...jeudi, journee: true } })),
    ).toBeNull();
  });
});

describe('visioATort', () => {
  it('repère une visio annoncée pour un rendez-vous sur place', () => {
    const surPlace = inv({ nature: 'rdv' });
    expect(visioATort('Voici le lien pour notre visio.', surPlace)).toBe(true);
    expect(visioATort('Voici le lien pour notre visio.', inv())).toBe(false);
    expect(visioATort(rediger(surPlace), surPlace)).toBe(false);
  });
});

it('« bien enregistré » ne demande aucun accord', () => {
  expect(demandeAccord('J’ai bien enregistré votre demande.')).toBe(false);
  expect(demandeAccord('Puis-je enregistrer notre échange ?')).toBe(true);
  expect(demandeAccord(ACCORD)).toBe(true);
});

describe('convenuATort', () => {
  it('repère un « comme convenu » resté dans une proposition', () => {
    const autre = inv({ confirme: { ...jeudi, de: 600 } });
    expect(convenuATort(rediger(inv()), autre)).toBe(true);
    expect(convenuATort('Comme prévu, on se voit.', autre)).toBe(true);
    expect(convenuATort(rediger(inv()), inv())).toBe(false);
    expect(convenuATort(rediger(autre), autre)).toBe(false);
  });
});
