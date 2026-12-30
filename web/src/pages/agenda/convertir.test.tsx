// @vitest-environment jsdom
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { FicheEvenement } from '../../agenda.js';
import {
  banc,
  champ,
  CLAIRE,
  cliquer,
  ecrire,
  envoyes,
  installer,
  laisser,
  ouvrir,
  pave,
  ranger,
} from './banc.js';
import { evenement } from './essais.js';

beforeEach(installer);
afterEach(ranger);

const MEET = 'https://meet.google.com/abc-defg-hij';
const TITRE = 'V - Boréal Fictive x Simatis - Point d’étape';
// Une série hebdomadaire, le jeudi 7 janvier 2027 à 14 h.
const SERIE = evenement('ancien', {
  titre: TITRE,
  debut: '2027-01-07T13:00:00.000Z',
  fin: '2027-01-07T14:00:00.000Z',
  lienVisio: MEET,
  serie: true,
});
const AVEC_CLAIRE: Partial<FicheEvenement> = {
  aConvertir: true,
  organise: true,
  repetition: { rythme: 'semaine', jusquau: '2027-06-24' },
  description: 'Ordre du jour\n\nInvités (copie Google) : Claire Dumont',
  participants: [
    { adresse: CLAIRE.adresse, nom: 'Claire Dumont', reponse: 'attente', contact: null },
  ],
};
const poser = (fiche: Partial<FicheEvenement>, e = SERIE) => {
  banc.evenements = [e];
  banc.fiche = fiche;
};
const gestes = (acte: string) => envoyes('POST').filter((a) => a.chemin.endsWith(`/${acte}`));
const repondreA = (acte: string, corps: object = {}) => {
  const fait = { id: 'neuf', jeton: 'j1', prevenir: ['Claire Dumont'], ...corps };
  banc.repondre = (a) => (a.chemin.endsWith(`/${acte}`) ? { corps: fait } : undefined);
};
const ouvrirFiche = async () => {
  await ouvrir();
  fireEvent.click(pave('ancien'));
  await waitFor(() => expect(screen.queryByText('Lecture…')).toBeNull());
};
const mail = () => champ('Message').value;
const annonces = () => document.querySelector('.mails-annonces')!.textContent.replace(/\s/g, ' ');
const ouvrirConversion = async () => {
  await ouvrirFiche();
  cliquer('Convertir en rendez-vous OS');
  await waitFor(() => expect(mail()).toMatch(/^Bonjour Claire,/));
};

/* ---------- Convertir ---------- */
it('sans invité : un clic convertit toute la série, et s’annule', async () => {
  poser({ aConvertir: true });
  await ouvrirFiche();
  expect(screen.getByText('Cette série vient de Google Agenda.')).toBeTruthy();
  cliquer('Convertir en rendez-vous OS');
  await waitFor(() => expect(gestes('convertir')).toHaveLength(1));
  expect(gestes('convertir')[0]).toMatchObject({
    chemin: 'agenda/evenements/ancien/convertir',
    corps: { version: 'v-ancien', saisie: {} },
  });
  await waitFor(() =>
    expect(annonces()).toContain(`${TITRE} : toute la série est dans votre agenda OS.`),
  );
  cliquer('Annuler');
  await waitFor(() => expect(gestes('annuler')).toHaveLength(1));
});

it('avec un invité : l’invitation est déjà remplie, et reprend l’ancienne', async () => {
  poser(AVEC_CLAIRE);
  await ouvrirConversion();
  expect(gestes('convertir')).toHaveLength(0);
  const fenetre = within(screen.getByRole('dialog'));
  expect(fenetre.getByRole('heading', { name: 'Convertir en rendez-vous OS' })).toBeTruthy();
  expect(champ('Nom dans l’agenda').value).toBe(TITRE);
  expect(champ('Thème').value).toBe('Point d’étape');
  expect(champ('Répétition').value).toBe('semaine');
  expect(champ('Jusqu’au (facultatif)').value).toBe('2027-06-24');
  expect(champ(/^Description/).value).toBe('Ordre du jour');
  expect(mail()).toContain('puis chaque semaine jusqu’au 24 juin 2027');
  expect(mail()).toContain('cette invitation remplace la précédente');
  expect(fenetre.getByText(/Une salle kMeet remplace Google Meet/)).toBeTruthy();
  // L'agenda d'arrivée et l'accord sur l'heure ne se demandent pas.
  expect(screen.queryByText('Ce créneau est')).toBeNull();
  expect(fenetre.queryByLabelText('Agenda')).toBeNull();
});

it('envoyer convertit avec une nouvelle salle, puis écrit à l’invité', async () => {
  poser(AVEC_CLAIRE);
  repondreA('convertir');
  await ouvrirConversion();
  cliquer('Envoyer l’invitation');
  await waitFor(() => expect(gestes('prevenir')).toHaveLength(1));
  expect(gestes('convertir')[0]!.corps).toEqual({
    version: 'v-ancien',
    saisie: {
      lienVisio: expect.stringMatching(/^https:\/\/kmeet\.infomaniak\.com\/simatis-/) as string,
    },
  });
  expect(gestes('prevenir')[0]!.corps.mail).toMatchObject({
    texte: expect.stringContaining('remplace la précédente') as string,
  });
  await waitFor(() => expect(annonces()).toContain('Mail à Claire Dumont, il part dans 10'));
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('convertir sans envoyer garde Google Meet et ne prévient personne', async () => {
  poser(AVEC_CLAIRE);
  repondreA('convertir');
  await ouvrirConversion();
  cliquer('Convertir sans envoyer');
  await waitFor(() => expect(gestes('sans-prevenir')).toHaveLength(1));
  expect(gestes('convertir')[0]!.corps).toEqual({ version: 'v-ancien', saisie: {} });
  expect(gestes('prevenir')).toHaveLength(0);
});

it('sur place avec un lien Meet : le mail donne l’adresse, pas une visio', async () => {
  const surPlace = { titre: 'P - Simatis x Boréal Fictive', lieu: '12 rue Fictive, Valence' };
  poser(AVEC_CLAIRE, { ...SERIE, ...surPlace });
  repondreA('convertir');
  await ouvrirConversion();
  expect(mail()).toContain('notre rendez-vous du');
  expect(mail()).toContain('12 rue Fictive, Valence');
  expect(mail()).not.toContain('visio');
  cliquer('Convertir sans envoyer');
  await waitFor(() => expect(gestes('convertir')).toHaveLength(1));
  expect(gestes('convertir')[0]!.corps.saisie).toEqual({});
});

it('une visio dont le lieu dit « Google Meet » reste une visio', async () => {
  poser(AVEC_CLAIRE, { ...SERIE, lieu: 'Google Meet' });
  await ouvrirConversion();
  expect(mail()).toContain('visio');
  expect(screen.getByText(/remplace Google Meet/)).toBeTruthy();
});

it('un lien Teams reste le même, avec ou sans envoi', async () => {
  poser(AVEC_CLAIRE, { ...SERIE, lienVisio: 'https://teams.exemple.example/reunion' });
  repondreA('convertir');
  await ouvrirConversion();
  expect(screen.queryByText(/remplace Google Meet/)).toBeNull();
  cliquer('Envoyer l’invitation');
  await waitFor(() => expect(gestes('prevenir')).toHaveLength(1));
  expect(gestes('convertir')[0]!.corps.saisie).toEqual({});
});

it('changé ailleurs : la saisie reste, et repart de la version à jour', async () => {
  poser(AVEC_CLAIRE);
  await ouvrirConversion();
  ecrire('Thème', 'Revue du plan');
  expect(champ('Nom dans l’agenda').value).toBe('V - Boréal Fictive x Simatis - Revue du plan');
  banc.evenements = [{ ...SERIE, version: 'v-2' }];
  banc.repondre = (a) =>
    a.chemin.endsWith('/convertir') && a.corps.version === 'v-ancien'
      ? { statut: 409, corps: { error: 'Ce rendez-vous a changé.' } }
      : undefined;
  cliquer('Convertir sans envoyer');
  expect(await screen.findByText(/a changé ailleurs entre-temps\. Vérifiez-le/)).toBeTruthy();
  expect(champ('Thème').value).toBe('Revue du plan');
  cliquer('Convertir sans envoyer');
  await waitFor(() => expect(gestes('convertir')).toHaveLength(2));
  expect(gestes('convertir')[1]!.corps).toMatchObject({
    version: 'v-2',
    saisie: { titre: 'V - Boréal Fictive x Simatis - Revue du plan' },
  });
});

it('fermée puis rouverte, la saisie revient ; sans changement, elle ne se dit pas reprise', async () => {
  poser(AVEC_CLAIRE);
  await ouvrirConversion();
  cliquer('Fermer');
  fireEvent.click(pave('ancien'));
  fireEvent.click(await screen.findByRole('button', { name: 'Convertir en rendez-vous OS' }));
  expect(screen.queryByText(/saisie précédente est revenue/)).toBeNull();
  await laisser();
  ecrire('Message', 'Bonjour Claire, voici la nouvelle invitation.');
  cliquer('Fermer');
  fireEvent.click(pave('ancien'));
  fireEvent.click(await screen.findByRole('button', { name: 'Convertir en rendez-vous OS' }));
  expect(screen.getByText(/saisie précédente est revenue/)).toBeTruthy();
  expect(mail()).toBe('Bonjour Claire, voici la nouvelle invitation.');
});

/* ---------- Renvoyer ---------- */
it('renvoyer : le mail seul, sans rien changer au rendez-vous', async () => {
  poser({ ...AVEC_CLAIRE, aConvertir: false });
  repondreA('renvoyer', { id: 'ancien' });
  await ouvrirFiche();
  cliquer('Renvoyer l’invitation');
  await waitFor(() => expect(mail()).toMatch(/^Bonjour Claire,/));
  expect(mail()).toContain('Je vous renvoie l’invitation');
  expect(mail()).not.toContain('Avec votre accord');
  expect(screen.getByText(/Rien ne change dans l’agenda/)).toBeTruthy();
  expect(document.querySelector<HTMLElement>('.inviter-details')!.hidden).toBe(true);
  expect(screen.queryByRole('button', { name: /sans envoyer/ })).toBeNull();
  cliquer('Renvoyer l’invitation');
  await waitFor(() => expect(gestes('prevenir')).toHaveLength(1));
  expect(gestes('renvoyer')[0]).toMatchObject({
    chemin: 'agenda/evenements/ancien/renvoyer',
    corps: { version: 'v-ancien' },
  });
});

it('sur un téléphone, renvoyer montre le mail tout de suite', async () => {
  banc.etroit = true;
  // Le téléphone montre un jour : aujourd'hui.
  const ce = { debut: '2027-01-06T13:00:00.000Z', fin: '2027-01-06T14:00:00.000Z' };
  poser({ ...AVEC_CLAIRE, aConvertir: false }, { ...SERIE, ...ce });
  await ouvrirFiche();
  cliquer('Renvoyer l’invitation');
  await waitFor(() => expect(mail()).toMatch(/^Bonjour Claire,/));
  expect(document.querySelector<HTMLElement>('.inviter-mail')!.hidden).toBe(false);
  expect(screen.queryByRole('group', { name: 'Partie affichée' })).toBeNull();
});

it.each([
  ['un rendez-vous reçu', { organise: false }],
  ['un rendez-vous à convertir d’abord', { aConvertir: true }],
  ['un rendez-vous sans invité', { participants: [] }],
  ['un rendez-vous passé', { fin: '2027-01-05T14:00:00.000Z' }],
  ['un agenda en lecture', { modifiable: false }],
])('%s ne propose pas de renvoyer', async (_, plus) => {
  poser({ ...AVEC_CLAIRE, aConvertir: false, ...plus });
  await ouvrirFiche();
  expect(screen.queryByRole('button', { name: 'Renvoyer l’invitation' })).toBeNull();
});
