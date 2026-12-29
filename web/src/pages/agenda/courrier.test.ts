import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  alertes,
  ecrireTexte,
  heureReprise,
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
  // Sans entreprise connue, la personne ; sur place, le client seul.
  expect(titreAuto(regler(s, { invites: [HUGO] }))).toBe('V - Hugo Fictif x Simatis');
  expect(titreAuto(regler(deux, {}, { nature: 'rdv' }))).toBe('Boréal Fictive - Point d’étape');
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
