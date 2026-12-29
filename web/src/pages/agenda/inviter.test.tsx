// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it } from 'vitest';
import {
  banc,
  champ,
  CLAIRE,
  cliquer,
  colonne,
  ecrire,
  envoyes,
  installer,
  laisser,
  ouvrir,
  ranger,
  touche,
} from './banc.js';

beforeEach(installer);
afterEach(ranger);

const fenetre = () => screen.getByRole('dialog');
const mail = () => champ('Message').value;
const nom = () => champ('Nom dans l’agenda').value;
const annonces = () => document.querySelector('.mails-annonces')!.textContent.replace(/\s/g, ' ');
const creations = () => envoyes('POST').filter((a) => a.chemin === 'agenda/evenements');
const saisieCreee = () => creations()[0]!.corps.saisie as Record<string, unknown>;
const envois = () => envoyes('POST').filter((a) => a.chemin.endsWith('/prevenir'));
const inviter = (adresse = CLAIRE.adresse) => {
  ecrire('Avec', adresse);
  fireEvent.keyDown(champ('Avec'), { key: 'Enter' });
};
// Jeudi 7 janvier 2027, 10 h.
const ouvrirVisio = async (avecClaire = true) => {
  await ouvrir();
  fireEvent.click(colonne('2027-01-07'), { clientY: 600 });
  cliquer('En visio');
  if (!avecClaire) return;
  inviter();
  await waitFor(() => expect(nom()).toBe('V - Boréal Fictive x Simatis'));
};
const prevenir = (corps: object = { id: 'neuf', jeton: 'j1', prevenir: ['Claire Dumont'] }) => {
  banc.repondre = (a) =>
    a.methode === 'POST' && a.chemin === 'agenda/evenements' ? { corps } : undefined;
};

/* ---------- Remplir ---------- */
it('le menu Créer ouvre la visio ; choisir une personne remplit le nom et le mail', async () => {
  await ouvrir();
  cliquer('Créer');
  fireEvent.click(screen.getByText('Visio'));
  expect(within(fenetre()).getByRole('heading', { name: 'Nouvelle visio' })).toBeTruthy();
  expect(screen.queryByLabelText('Lieu')).toBeNull();
  expect(screen.getByText('à choisir une personne')).toBeTruthy();
  await waitFor(() => expect(champ('Nom dans l’agenda').placeholder).toBe('V - Client x Simatis'));
  ecrire('Avec', 'cla');
  fireEvent.click(await screen.findByRole('option', { name: /Claire Dumont/ }));
  await waitFor(() => expect(nom()).toBe('V - Boréal Fictive x Simatis'));
  expect(mail()).toMatch(/^Bonjour Claire,/);
  expect(screen.getByRole('heading', { name: 'Le mail que Claire recevra' })).toBeTruthy();
  expect(screen.getByText('à claire@boreal.example')).toBeTruthy();
  cliquer('Liste des clients');
  expect(champ('Thème').value).toBe('Liste des clients');
  expect(nom()).toBe('V - Boréal Fictive x Simatis - Liste des clients');
  expect(champ('Objet').value).toBe('Notre visio : liste des clients');
});

it('le nom écrit par Marc n’est plus touché ; vidé, il se remplit à nouveau', async () => {
  await ouvrirVisio();
  ecrire('Nom dans l’agenda', 'À ma façon');
  ecrire('Thème', 'Point d’étape');
  expect(nom()).toBe('À ma façon');
  ecrire('Nom dans l’agenda', '');
  expect(nom()).toBe('');
  fireEvent.blur(champ('Nom dans l’agenda'));
  expect(nom()).toBe('V - Boréal Fictive x Simatis - Point d’étape');
});

it('sur place : un lieu, pas de lien ; la visio revient avec le sien', async () => {
  await ouvrirVisio();
  cliquer('Sur place ou par téléphone');
  expect(within(fenetre()).getByRole('heading', { name: 'Nouveau rendez-vous' })).toBeTruthy();
  ecrire('Lieu', 'par téléphone');
  expect(mail()).toContain('notre rendez-vous du jeudi 7 janvier à 10 h, par téléphone.');
  expect(screen.queryByText('Rejoindre la visio')).toBeNull();
  expect(screen.queryByLabelText('Demander l’accord pour enregistrer')).toBeNull();
  cliquer('En visio');
  expect(screen.getByText('Rejoindre la visio')).toBeTruthy();
  expect(document.querySelector('.inviter-lien')?.textContent.replace(/\s/g, ' ')).toBe(
    'Rejoindre la visioJeudi 7 janvier, 10 h à 11 h',
  );
});

it('déjà convenu ou une proposition, et l’accord pour enregistrer', async () => {
  await ouvrirVisio();
  expect(mail()).toContain('Comme convenu ensemble');
  cliquer('Une proposition');
  expect(mail()).toContain('Je vous propose le jeudi 7 janvier à 10 h');
  const accord = () => champ('Demander l’accord pour enregistrer');
  expect(accord().checked).toBe(true);
  ecrire('Message', mail().replace(/\n\nAvec votre accord[^\n]*/, ''));
  expect(accord().checked).toBe(false);
  expect(screen.getByText(/à voix haute/)).toBeTruthy();
  fireEvent.click(accord());
  expect(mail()).toContain('Avec votre accord, j’enregistrerai');
});

it('la signature par défaut accompagne le mail, et se change', async () => {
  const signature = { lien: null, alt: '', typeMime: 'image/png', largeur: 300 };
  banc.signatures = [
    { id: 's1', nom: 'Complète', defaut: true, defautReponse: false, ...signature },
    { id: 's2', nom: 'Courte', defaut: false, defautReponse: true, ...signature },
  ];
  prevenir();
  await ouvrirVisio();
  expect(screen.getByAltText('Signature Complète')).toBeTruthy();
  cliquer('Changer de signature');
  fireEvent.click(screen.getByText('Courte'));
  expect(screen.getByAltText('Signature Courte')).toBeTruthy();
  cliquer('Envoyer l’invitation');
  await waitFor(() => expect(envois()).toHaveLength(1));
  expect(envois()[0]!.corps.mail).toMatchObject({ signatureId: 's2' });
});

/* ---------- Envoyer ---------- */
it('envoyer crée le rendez-vous puis son mail, qui s’annule en rouvrant la fenêtre', async () => {
  prevenir();
  await ouvrirVisio();
  ecrire('Message', mail().replace('Bonjour Claire,', 'Chère Claire,'));
  cliquer('Envoyer l’invitation');
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(saisieCreee()).toMatchObject({
    titre: 'V - Boréal Fictive x Simatis',
    debut: '2027-01-07T09:00:00.000Z',
    invites: [{ adresse: CLAIRE.adresse }],
    lienVisio: expect.stringMatching(/^https:\/\/kmeet\.infomaniak\.com\/simatis-/) as string,
  });
  expect(envois()[0]!.chemin).toBe('agenda/gestes/j1/prevenir');
  expect(envois()[0]!.corps.mail).toMatchObject({
    objet: 'Notre visio du jeudi 7 janvier',
    texte: expect.stringMatching(/^Chère Claire,/) as string,
    signatureId: null,
  });
  await waitFor(() =>
    expect(annonces()).toMatch(/V - Boréal Fictive x Simatis, jeudi 7 janvier.*part dans 10 sec/),
  );
  expect(screen.queryByRole('button', { name: 'Prévenir' })).toBeNull();
  cliquer('Annuler');
  await waitFor(() => expect(mail()).toMatch(/^Chère Claire,/));
  expect(envoyes('POST').at(-1)!.chemin).toBe('agenda/gestes/j1/annuler');
  // Celui qui vient d'être annulé n'existe plus : c'est un autre rendez-vous qui se prépare.
  cliquer('Envoyer l’invitation');
  await waitFor(() => expect(creations()).toHaveLength(2));
  expect(creations()[1]!.corps.id).not.toBe(creations()[0]!.corps.id);
});

it('enregistrer sans envoyer ne demande plus s’il faut prévenir', async () => {
  prevenir();
  await ouvrirVisio();
  cliquer('Enregistrer sans envoyer');
  await waitFor(() =>
    expect(envoyes('POST').at(-1)!.chemin).toBe('agenda/gestes/j1/sans-prevenir'),
  );
  await waitFor(() => expect(annonces()).toMatch(/V - Boréal Fictive x Simatis, jeudi 7 janvier/));
  expect(envois()).toHaveLength(0);
  expect(screen.queryByRole('button', { name: 'Prévenir' })).toBeNull();
});

it('sans personne : l’envoi le dit sous le champ, l’enregistrement reste possible', async () => {
  await ouvrirVisio(false);
  cliquer('Envoyer l’invitation');
  expect(screen.getByRole('alert').textContent).toBe(
    'Choisissez qui inviter, ou enregistrez sans envoyer.',
  );
  expect(document.activeElement).toBe(champ('Avec'));
  inviter('claire@');
  cliquer('Envoyer l’invitation');
  expect(screen.getByRole('alert').textContent).toContain('claire@ n’est pas complète');
  expect(creations()).toHaveLength(0);
  // Un rendez-vous pour soi n'a personne à prévenir.
  cliquer('Retirer claire@');
  cliquer('Sur place ou par téléphone');
  expect(screen.queryByRole('button', { name: 'Envoyer l’invitation' })).toBeNull();
  ecrire('Nom dans l’agenda', 'Dentiste');
  cliquer('Enregistrer');
  await waitFor(() => expect(saisieCreee()).toMatchObject({ titre: 'Dentiste', lienVisio: null }));
});

it('une date contredite retient le premier envoi, et se corrige d’un clic', async () => {
  prevenir();
  await ouvrirVisio();
  ecrire('Message', mail().replace('jeudi 7 janvier à 10 h', 'mardi 5 à 10 h'));
  const alerte = () => document.querySelector('.inviter-alerte')?.textContent;
  expect(alerte()).toContain('Le mail dit « mardi 5 à 10 h », le créneau est jeudi 7 janvier');
  cliquer('Envoyer l’invitation');
  await laisser();
  expect(creations()).toHaveLength(0);
  expect(document.activeElement?.closest('.inviter-alerte')).toBeTruthy();
  cliquer('Corriger le mail');
  expect(alerte()).toBeUndefined();
  expect(mail()).toContain('jeudi 7 janvier à 10 h');
  ecrire('Message', mail().replace('jeudi 7 janvier à 10 h', 'mardi 5 à 10 h'));
  await laisser(650);
  cliquer('Envoyer l’invitation');
  // Le second clic d'un double clic n'a pas eu le temps de lire.
  cliquer('Envoyer l’invitation');
  await laisser();
  expect(creations()).toHaveLength(0);
  // Prévenu, Marc décide.
  await laisser(650);
  cliquer('Envoyer l’invitation');
  await waitFor(() => expect(envois()).toHaveLength(1));
});

it('une heure passée est dite avant de partir', async () => {
  prevenir();
  await ouvrirVisio();
  ecrire('Jour', '2027-01-05');
  cliquer('Envoyer l’invitation');
  expect(document.querySelector('.inviter-alerte')?.textContent).toContain(
    'Ce créneau est déjà passé : aucun mail ne partira.',
  );
  expect(creations()).toHaveLength(0);
});

it('l’envoi refusé laisse le rendez-vous, et réessayer ne le crée pas deux fois', async () => {
  let refuse = true;
  banc.repondre = (a) => {
    if (a.chemin === 'agenda/evenements' && a.methode === 'POST')
      return { corps: { id: 'neuf', jeton: 'j1', prevenir: ['Claire Dumont'] } };
    if (a.chemin.endsWith('/prevenir') && refuse)
      return { statut: 502, corps: { error: 'La messagerie ne répond pas.' } };
    return undefined;
  };
  await ouvrirVisio();
  ecrire('Message', `${mail()}\nMarc`);
  cliquer('Envoyer l’invitation');
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  const alerte = await screen.findByText(/l’invitation n’est pas partie/);
  expect(alerte.textContent).toContain('La messagerie ne répond pas.');
  refuse = false;
  cliquer('Réessayer');
  await waitFor(() => expect(envois()).toHaveLength(2));
  expect((envois()[1]!.corps.mail as { texte: string }).texte).toMatch(/\nMarc$/);
  expect(creations()).toHaveLength(1);
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Réessayer' })).toBeNull());
  // Annulé après coup, le mail relu revient.
  await waitFor(() => expect(annonces()).toContain('part dans 10 sec'));
  cliquer('Annuler');
  await waitFor(() => expect(mail()).toMatch(/\nMarc$/));
});

it('annuler une invitation refusée rend le mail que Marc avait écrit', async () => {
  prevenir();
  const repondre = banc.repondre;
  banc.repondre = (a) =>
    a.chemin.endsWith('/prevenir')
      ? { statut: 502, corps: { error: 'La messagerie ne répond pas.' } }
      : repondre(a);
  await ouvrirVisio();
  ecrire('Message', `${mail()}\nMarc`);
  cliquer('Envoyer l’invitation');
  await screen.findByText(/l’invitation n’est pas partie/);
  cliquer('Annuler');
  await waitFor(() => expect(mail()).toMatch(/\nMarc$/));
});

it('rien à envoyer pour l’OS : le rendez-vous est là, et l’absence de mail se dit', async () => {
  prevenir({ id: 'neuf', jeton: 'j1', prevenir: null });
  await ouvrirVisio();
  cliquer('Envoyer l’invitation');
  await waitFor(() => expect(annonces()).toContain('Aucun mail n’est parti.'));
  expect(envois()).toHaveLength(0);
  expect(screen.getByRole('button', { name: 'Annuler' })).toBeTruthy();
});

it('un message vide se dit avant de créer quoi que ce soit', async () => {
  await ouvrirVisio();
  ecrire('Message', '  ');
  cliquer('Envoyer l’invitation');
  expect(screen.getByRole('alert').textContent).toContain('Écrivez le message');
  expect(document.activeElement).toBe(champ('Message'));
  await laisser();
  expect(creations()).toHaveLength(0);
});

it('Entrée dans un champ n’envoie rien', async () => {
  await ouvrirVisio();
  // Faux : le navigateur ne fera pas partir le formulaire.
  expect(fireEvent.keyDown(champ('Thème'), { key: 'Enter' })).toBe(false);
  expect(fireEvent.keyDown(champ('Objet'), { key: 'Enter' })).toBe(false);
  expect(fireEvent.keyDown(champ('Message'), { key: 'Enter' })).toBe(true);
});

it('les signatures illisibles : l’OS mettra celle par défaut', async () => {
  prevenir();
  const repondre = banc.repondre;
  banc.repondre = (a) =>
    a.chemin === 'prospection/signatures' ? { statut: 500, corps: {} } : repondre(a);
  await ouvrirVisio();
  cliquer('Envoyer l’invitation');
  await waitFor(() => expect(envois()).toHaveLength(1));
  expect(envois()[0]!.corps.mail).not.toHaveProperty('signatureId');
});

/* ---------- Fermer, reprendre ---------- */
it('une invitation fermée se reprend telle quelle', async () => {
  await ouvrirVisio();
  ecrire('Message', mail().replace('Bonjour Claire,', 'Chère Claire,'));
  cliquer('Fermer', within(fenetre()));
  expect(annonces()).toContain('Invitation fermée, rien n’est parti.');
  cliquer('La reprendre');
  await waitFor(() => expect(mail()).toMatch(/^Chère Claire,[^]*jeudi 7 janvier à 10 h/));
  expect(champ('Heure').value).toBe('10:00');
  // À une autre heure, le mail suit.
  cliquer('Fermer', within(fenetre()));
  fireEvent.click(colonne('2027-01-08'), { clientY: 840 });
  expect(mail()).toMatch(/^Chère Claire,[^]*vendredi 8 janvier à 14 h[^]*À vendredi,$/);
  cliquer('Repartir de zéro');
  expect(mail()).toMatch(/^Bonjour,/);
  cliquer('Fermer', within(fenetre()));
  await laisser(5);
  expect(annonces()).toBe('');
});

it('reprise par le menu Créer, une invitation garde sa date et son heure', async () => {
  await ouvrirVisio();
  cliquer('Fermer', within(fenetre()));
  cliquer('Créer');
  fireEvent.click(screen.getByText('Visio'));
  expect([champ('Jour').value, champ('Heure').value]).toEqual(['2027-01-07', '10:00']);
  expect(mail()).toContain('Comme convenu ensemble');
});

it('l’heure choisie par l’OS est une proposition, celle tracée par Marc est convenue', async () => {
  await ouvrir();
  cliquer('Créer');
  fireEvent.click(screen.getByText('Visio'));
  expect(mail()).toContain('Je vous propose');
});

it('l’invitation fermée survit au changement d’écran', async () => {
  await ouvrirVisio();
  ecrire('Message', mail().replace('Bonjour Claire,', 'Chère Claire,'));
  cliquer('Fermer', within(fenetre()));
  cleanup();
  await ouvrir();
  cliquer('Créer');
  fireEvent.click(screen.getByText('Visio'));
  expect(mail()).toMatch(/^Chère Claire,/);
});

it('« Ce qui se passe ensuite » s’ouvre par-dessus, et Échap ne ferme que cela', async () => {
  await ouvrirVisio();
  cliquer('Ce qui se passe ensuite');
  expect(screen.getByRole('dialog', { name: 'Ce que fait Claire' })).toBeTruthy();
  fireEvent.keyDown(document, { key: 'Escape' });
  expect(screen.getAllByRole('dialog')).toHaveLength(1);
  expect(mail()).toMatch(/^Bonjour Claire,/);
});

/* ---------- Téléphone, et ce qui garde son formulaire ---------- */
it('au téléphone, les réglages puis le mail', async () => {
  banc.etroit = true;
  prevenir();
  await ouvrir();
  touche('c');
  cliquer('En visio');
  inviter();
  await waitFor(() => expect(nom()).toBe('V - Boréal Fictive x Simatis'));
  expect(document.querySelector<HTMLElement>('.inviter-mail')!.hidden).toBe(true);
  expect(screen.queryByRole('button', { name: 'Envoyer l’invitation' })).toBeNull();
  cliquer('Voir le mail');
  expect(document.querySelector<HTMLElement>('.inviter-mail')!.hidden).toBe(false);
  // Au même endroit, le même doigt n'envoie pas.
  cliquer('Envoyer l’invitation');
  await laisser();
  expect(creations()).toHaveLength(0);
  await laisser(650);
  expect(document.querySelector<HTMLElement>('.inviter-details')!.hidden).toBe(true);
  cliquer('Détails');
  expect(document.querySelector<HTMLElement>('.inviter-details')!.hidden).toBe(false);
  cliquer('Mail');
  cliquer('Envoyer l’invitation');
  await waitFor(() => expect(envois()).toHaveLength(1));
});

it('un créneau réservé garde son formulaire', async () => {
  await ouvrir();
  cliquer('Créer');
  fireEvent.click(screen.getByText('Créneau réservé'));
  expect(champ('Titre')).toBeTruthy();
  expect(screen.queryByLabelText('Message')).toBeNull();
});
