import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  alertes,
  ecrireTexte,
  heureReprise,
  inviter,
  objetDuMail,
  regler,
  texteDuMail,
  titreAuto,
  type Connus,
} from './courrier.js';
import { estCommencee, nouvelleSaisie, versEvenement } from './saisie.js';

const CLAIRE = { adresse: 'claire@boreal.example', nom: 'Claire Dumont' };
const HUGO = { adresse: 'hugo@verdance.example', nom: 'Hugo Fictif' };
const CONNUS: Connus = {
  hote: 'Simatis',
  gens: [
    { ...CLAIRE, prenom: 'Claire', entreprise: 'Boréal Fictive' },
    { ...HUGO, prenom: 'Hugo', entreprise: null },
  ],
  themes: [],
};
const MAINTENANT = new Date('2027-01-06T08:30:00Z');
const visio = () => nouvelleSaisie('rdv', { jour: '2027-01-07', de: 540, nature: 'visio' });
const avecClaire = () => regler(visio(), { invites: [CLAIRE] }, { connus: CONNUS });
beforeEach(() => void vi.useFakeTimers({ now: MAINTENANT, toFake: ['Date'] }));
afterEach(() => void vi.useRealTimers());

it('la fin du mail suit le jour : « à tout à l’heure » pour aujourd’hui', () => {
  expect(texteDuMail(avecClaire())).toMatch(/À jeudi,$/);
  expect(texteDuMail(regler(avecClaire(), { jour: '2027-01-06' }))).toMatch(/À tout à l’heure,$/);
});

it('le nom dans l’agenda suit la personne et le thème, jusqu’à ce que Marc l’écrive', () => {
  expect(titreAuto(visio())).toBe('');
  expect(versEvenement(visio()).titre).toBe('Visio');
  const s = avecClaire();
  expect(titreAuto(s)).toBe('V - Boréal Fictive x Simatis');
  const deux = regler(s, {}, { theme: ' Point d’étape ' });
  expect(versEvenement(deux).titre).toBe('V - Boréal Fictive x Simatis - Point d’étape');
  // Sans entreprise connue, la personne ; sur place ou au téléphone, une autre lettre.
  expect(titreAuto(regler(s, { invites: [HUGO] }))).toBe('V - Hugo Fictif x Simatis');
  const surPlace = regler(deux, {}, { nature: 'rdv' });
  expect(titreAuto(surPlace)).toBe('P - Boréal Fictive x Simatis - Point d’étape');
  expect(titreAuto(regler(surPlace, { lieu: 'Par téléphone' }))).toMatch(/^T - Boréal Fictive x/);
  expect(titreAuto(regler(surPlace, { lieu: '4 rue du Télégraphe' }))).toMatch(/^P - /);
  expect(versEvenement(regler(deux, { titre: 'À ma façon' })).titre).toBe('À ma façon');
  // L'hôte n'a pas pu être lu.
  expect(titreAuto(regler(s, {}, { connus: { ...CONNUS, hote: '' } }))).toBe('V - Boréal Fictive');
});

it('une visio a une salle, toujours la même, sauf si Marc donne un autre lien', () => {
  const s = avecClaire();
  const { lienVisio } = versEvenement(s);
  expect(lienVisio).toMatch(/^https:\/\/kmeet\.infomaniak\.com\/simatis-[a-z0-9]{24}$/);
  expect(versEvenement(regler(s, { de: 600 })).lienVisio).toBe(lienVisio);
  expect(versEvenement(visio()).lienVisio).not.toBe(lienVisio);
  const teams = regler(s, { lienVisio: ' https://teams.example/1 ', lieu: 'Salle du haut' });
  expect(versEvenement(teams)).toMatchObject({ lienVisio: 'https://teams.example/1', lieu: null });
  // Sur place, le lien laissé dans le champ caché ne part pas.
  expect(versEvenement(regler(teams, {}, { nature: 'rdv' }))).toMatchObject({
    lienVisio: null,
    lieu: 'Salle du haut',
  });
});

it('passer en visio retire « toute la journée »', () => {
  const s = regler(visio(), {}, { nature: 'rdv' });
  const journee = regler(s, { journee: true, rappelMin: null });
  expect(regler(journee, {}, { nature: 'visio' })).toMatchObject({ journee: false, rappelMin: 30 });
});

it('le mail suit les réglages ; ce que Marc a écrit reste', () => {
  const s = avecClaire();
  expect(objetDuMail(s)).toBe('Notre visio du jeudi 7 janvier');
  expect(texteDuMail(s)).toContain('Bonjour Claire,');
  expect(texteDuMail(s)).toContain('notre visio du jeudi 7 janvier à 9 h.');
  const sien = ecrireTexte(s, texteDuMail(s).replace('Bonjour Claire,', 'Chère Claire,'));
  const plusTard = regler(sien, { jour: '2027-01-08', de: 870 });
  expect(texteDuMail(plusTard)).toMatch(
    /^Chère Claire,[^]*du vendredi 8 janvier à 14 h 30\.[^]*À vendredi,$/,
  );
  // Revenu au texte de l'OS, le mail le suit à nouveau.
  expect(ecrireTexte(sien, texteDuMail(s)).courrier!.texte).toBeNull();
  // Deux personnes : aucun prénom.
  expect(texteDuMail(regler(s, { invites: [CLAIRE, HUGO] }))).toMatch(/^Bonjour,\n/);
  // La personne n'est connue qu'après coup.
  const avant = regler(visio(), { invites: [CLAIRE] });
  const retouche = ecrireTexte(avant, `${texteDuMail(avant)}\n\nMarc`);
  expect(texteDuMail(regler(retouche, {}, { connus: CONNUS }))).toMatch(/^Bonjour Claire,/);
});

it('l’accord et sa phrase se suivent dans les deux sens', () => {
  const s = avecClaire();
  const phrase = /Avec votre accord, j’enregistrerai/;
  expect(s.courrier!.accord).toBe(true);
  expect(texteDuMail(s)).toMatch(phrase);
  expect(texteDuMail(regler(s, {}, { accord: false }))).not.toMatch(phrase);
  const sans = ecrireTexte(s, texteDuMail(s).replace(/\n\nAvec votre accord[^\n]*/, ''));
  expect(sans.courrier!.accord).toBe(false);
  expect(ecrireTexte(sans, `${texteDuMail(sans)} Puis-je enregistrer ?`).courrier!.accord).toBe(
    true,
  );
  const sien = ecrireTexte(sans, `${texteDuMail(sans)}\nMarc`);
  expect(texteDuMail(regler(sien, {}, { accord: true }))).toMatch(phrase);
  // Un rendez-vous sur place n'en parle pas, et le choix revient avec la visio.
  const place = regler(s, {}, { nature: 'rdv' });
  expect(texteDuMail(place)).not.toMatch(phrase);
  expect(ecrireTexte(place, 'Bonjour').courrier!.accord).toBe(true);
});

it('ce qui se contredit est dit, avec de quoi le corriger', () => {
  const s = avecClaire();
  expect(alertes(s, MAINTENANT)).toEqual([]);
  const faux = ecrireTexte(s, texteDuMail(s).replace('jeudi 7 janvier à 9 h', 'mardi 5 à 10 h'));
  const [a] = alertes(faux, MAINTENANT);
  expect(a!.texte).toBe('Le mail dit « mardi 5 à 10 h », le créneau est jeudi 7 janvier à 9 h.');
  expect(a!.corrections.map((c) => c.nom)).toEqual(['Corriger le mail']);
  const corrige = a!.corrections[0]!.saisie;
  expect(texteDuMail(corrige)).toContain('notre visio du jeudi 7 janvier à 9 h.');
  expect(alertes(corrige, MAINTENANT)).toEqual([]);

  const mien = ecrireTexte(s, 'Bonjour Claire,\n\nComme convenu, voici le lien.');
  const propose = regler(mien, {}, { convenu: false });
  const [b] = alertes(propose, MAINTENANT);
  expect(b!.texte).toBe('Le mail dit « comme convenu », mais ce créneau est une proposition.');
  expect(b!.corrections.map((c) => c.nom)).toEqual(['Il est convenu', 'Réécrire le mail']);
  expect(b!.corrections.map((c) => alertes(c.saisie, MAINTENANT))).toEqual([[], []]);
  expect(texteDuMail(b!.corrections[1]!.saisie)).toContain('Est-ce possible pour vous ?');

  expect(alertes(regler(s, { jour: '2027-01-06' }), MAINTENANT)).toEqual([
    { texte: 'Ce créneau est déjà passé.', corrections: [] },
  ]);
});

it('un formulaire à peine ouvert n’est pas une saisie commencée', () => {
  expect(estCommencee(visio())).toBe(false);
  expect(estCommencee(regler(visio(), {}, { connus: CONNUS, nature: 'rdv' }))).toBe(false);
  expect(estCommencee(regler(visio(), {}, { theme: 'Point' }))).toBe(true);
  expect(estCommencee(ecrireTexte(visio(), 'Bonjour'))).toBe(true);
  expect(estCommencee(avecClaire())).toBe(true);
});

it('en réponse à un mail : son objet, son auteur, et l’heure qu’il a confirmée', () => {
  const dix = { jour: '2027-01-07', de: 600, journee: false };
  const s = regler(
    nouvelleSaisie('rdv', {
      jour: dix.jour,
      de: dix.de,
      nature: 'visio',
      invites: [CLAIRE],
      confirme: dix,
      reponse: { messageId: 'm1', objet: 'Re: Étude du site', a: [CLAIRE.adresse] },
    }),
    {},
    { connus: CONNUS },
  );
  expect(s.invites).toEqual([CLAIRE]);
  expect(objetDuMail(s)).toBe('Re: Étude du site');
  expect(objetDuMail(regler(s, {}, { objet: 'À ma façon' }))).toBe('À ma façon');
  expect(texteDuMail(s)).toContain('Comme convenu ensemble');
  expect(heureReprise(s)).toBeNull();

  const plusTard = regler(s, { de: 660 });
  expect(texteDuMail(plusTard)).toContain('Je vous propose plutôt le jeudi 7 janvier à 11 h');
  expect(heureReprise(plusTard)).toEqual({
    texte: 'Claire avait confirmé jeudi 7 janvier à 10 h. Le mail propose donc le nouvel horaire.',
    nom: 'Reprendre 10\u00a0h',
    saisie: expect.objectContaining({ jour: '2027-01-07', de: 600 }) as unknown,
  });
  // Marc a dit que ce nouvel horaire est convenu : le mail ne propose plus rien.
  expect(heureReprise(regler(plusTard, {}, { convenu: true }))?.texte).toBe(
    'Claire avait confirmé jeudi 7 janvier à 10 h.',
  );
  expect(heureReprise(regler(plusTard, { jour: '2027-01-08' }))?.nom).toBe(
    'Reprendre jeudi 7 janvier à 10 h',
  );
  // Quelqu'un d'autre est invité : l'heure confirmée reste celle du mail.
  expect(heureReprise(regler(plusTard, { invites: [CLAIRE, HUGO] }))?.texte).toMatch(
    /^Votre client avait confirmé/,
  );
});

const dix = { jour: '2027-01-07', de: 600, journee: false };
const enReponse = () =>
  regler(
    nouvelleSaisie('rdv', {
      jour: dix.jour,
      de: dix.de,
      nature: 'visio',
      invites: [CLAIRE],
      confirme: dix,
      reponse: { messageId: 'm1', objet: 'Re: Étude du site', a: [CLAIRE.adresse] },
    }),
    {},
    { connus: CONNUS },
  );

it('une heure choisie par l’OS est une proposition', () => {
  const s = nouvelleSaisie('rdv', { jour: dix.jour, de: 600, nature: 'visio', propose: true });
  expect(texteDuMail(s)).toContain('Je vous propose le jeudi 7 janvier à 10 h pour notre visio');
  expect(texteDuMail(regler(s, {}, { convenu: true }))).toContain('Comme convenu ensemble');
});

it('l’heure confirmée par Claire ne dit rien à Hugo', () => {
  const s = regler(enReponse(), { invites: [HUGO] });
  expect(texteDuMail(s)).toMatch(/^Bonjour Hugo,\n\nJe vous propose le jeudi 7 janvier à 10 h/);
  expect(heureReprise(regler(s, { de: 660 }))).toBeNull();
  // Claire revient : son accord aussi.
  expect(texteDuMail(regler(s, { invites: [CLAIRE] }))).toContain('Comme convenu ensemble');
});

it('l’objet retouché suit la date, et se dit quand il la contredit', () => {
  const s = avecClaire();
  const sien = regler(s, {}, { objet: 'Visio du jeudi 7 janvier avec Boréal' });
  expect(objetDuMail(regler(sien, { jour: '2027-01-08' }))).toBe(
    'Visio du vendredi 8 janvier avec Boréal',
  );
  // Revenu à celui de l'OS, il n'est plus à Marc.
  expect(regler(sien, {}, { objet: objetDuMail(s) }).courrier!.objet).toBe('');
  const faux = regler(s, {}, { objet: 'Visio du mardi 5 janvier' });
  const [a] = alertes(faux, MAINTENANT);
  expect(a!.texte).toBe('L’objet dit « mardi 5 janvier », le créneau est jeudi 7 janvier à 9 h.');
  expect(a!.corrections.map((c) => c.nom)).toEqual(['Corriger l’objet']);
  expect(objetDuMail(a!.corrections[0]!.saisie)).toBe('Visio du jeudi 7 janvier');
});

it('le nom revenu à celui de l’OS le suit à nouveau', () => {
  const s = avecClaire();
  const sien = regler(s, { titre: titreAuto(s) });
  expect(sien.titre).toBe('');
  expect(regler(s, { titre: 'À ma façon' }).titre).toBe('À ma façon');
});

it('sur place, un mail retouché qui parle encore de visio se dit', () => {
  const s = avecClaire();
  const sien = ecrireTexte(s, 'Bonjour Claire,\n\nVoici le lien de notre visio.');
  expect(alertes(sien, MAINTENANT)).toEqual([]);
  const [a] = alertes(regler(sien, {}, { nature: 'rdv' }), MAINTENANT);
  expect(a!.texte).toBe('Le mail parle d’une visio, mais ce rendez-vous est sur place.');
  expect(a!.corrections.map((c) => c.nom)).toEqual(['Réécrire le mail']);
  // « Point visio » dans le thème est un choix de Marc.
  const theme = regler(s, {}, { nature: 'rdv', theme: 'Point visio' });
  expect(alertes(theme, MAINTENANT)).toEqual([]);
});

it('un créneau terminé prévient qu’aucun mail ne partira', () => {
  const s = regler(avecClaire(), { jour: '2027-01-05' });
  expect(alertes(s, MAINTENANT)[0]!.texte).toBe(
    'Ce créneau est déjà passé : aucun mail ne partira.',
  );
});

it('l’adresse écrite pour une fiche qui n’en avait pas prend son nom', () => {
  const s = nouvelleSaisie('rdv', {
    jour: dix.jour,
    de: 600,
    nature: 'visio',
    fiche: { nom: 'Paul Fictif', liens: { contact: 'c1' } },
  });
  const paul = { adresse: 'paul@acme.example', nom: null };
  const invite = inviter(s, [paul]);
  expect(invite.invites).toEqual([{ ...paul, nom: 'Paul Fictif' }]);
  const inconnu = { ...paul, prenom: null, entreprise: null };
  const connus = { ...CONNUS, gens: [inconnu] };
  expect(titreAuto(regler(invite, {}, { connus }))).toBe('V - Paul Fictif x Simatis');
  expect(inviter(s, [CLAIRE]).invites).toEqual([CLAIRE]);
  expect(inviter(avecClaire(), [paul]).invites).toEqual([paul]);
});
