// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it } from 'vitest';
import {
  banc,
  champ,
  cliquer,
  colonne,
  ecrire,
  envoyes,
  installer,
  laisser,
  ouvrir,
  pave,
  ranger,
  touche,
  type Appel,
} from './banc.js';
import { Agenda } from './Agenda.js';
import { agendaFictif, BOREAL, evenement, MARC, PIERRE, semaineTaches, tache } from './essais.js';

beforeEach(installer);
afterEach(ranger);

const JEUDI = '2027-01-07';
const dispo = () => document.querySelector('.agenda-dispo p')?.textContent ?? '';
const annonces = () => document.querySelector('.mails-annonces')!.textContent;
const fermer = () => fireEvent.keyDown(document, { key: 'Escape' });
const modifier = async (id = 'boreal') => {
  fireEvent.click(pave(id));
  const bouton = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Modifier' });
  await waitFor(() => expect(bouton().disabled).toBe(false));
  fireEvent.click(bouton());
};
const estCreation = (a: Appel) => a.methode === 'POST' && a.chemin === 'agenda/evenements';
const promis = () => {
  let tenir!: () => void;
  const p = new Promise<void>((r) => (tenir = r));
  return { p, tenir };
};

/* ---------- Enregistrer ---------- */
it('une réponse perdue puis un nouvel essai ne créent pas deux rendez-vous', async () => {
  let n = 0;
  banc.couper = (a) => estCreation(a) && n++ === 0;
  await ouvrir();
  touche('c');
  ecrire('Nom dans l’agenda', 'Point fictif');
  cliquer('Enregistrer');
  expect((await screen.findByRole('alert')).textContent).toMatch(/ne sera pas créé deux fois/);
  cliquer('Enregistrer');
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  const [un, deux] = envoyes('POST').map((a) => a.corps.id);
  expect(deux).toBe(un);
  touche('c');
  ecrire('Nom dans l’agenda', 'Un autre');
  cliquer('Enregistrer');
  await waitFor(() => expect(envoyes('POST')).toHaveLength(3));
  expect(envoyes('POST')[2]!.corps.id).not.toBe(un);
});

it('formulaire fermé pendant l’envoi, puis refus : c’est dit, et la saisie revient', async () => {
  const { p, tenir } = promis();
  banc.couper = (a) => estCreation(a) && p;
  banc.repondre = (a) =>
    a.methode === 'POST' ? { statut: 502, corps: { error: 'Google ne répond pas.' } } : undefined;
  await ouvrir();
  touche('c');
  ecrire('Nom dans l’agenda', 'Point fictif');
  cliquer('Enregistrer');
  fermer();
  tenir();
  expect((await screen.findByRole('alert')).textContent).toMatch(
    /« Point fictif » n’est pas enregistré\. Google ne répond pas\./,
  );
  touche('c');
  expect(champ('Nom dans l’agenda').value).toBe('Point fictif');
});

it('un envoi qui aboutit ne ferme pas le formulaire commencé depuis', async () => {
  const { p, tenir } = promis();
  banc.couper = (a) => estCreation(a) && p;
  await ouvrir();
  touche('c');
  ecrire('Nom dans l’agenda', 'Premier');
  cliquer('Enregistrer');
  fermer();
  fireEvent.click(colonne('2027-01-08'), { clientY: 600 });
  // Ce qui est en train de partir n'est pas une saisie laissée en plan.
  expect(champ('Nom dans l’agenda').value).toBe('');
  ecrire('Nom dans l’agenda', 'Deuxième');
  tenir();
  await screen.findByText(/^Premier, /);
  expect(champ('Nom dans l’agenda').value).toBe('Deuxième');
  fermer();
  fireEvent.click(colonne('2027-01-08'), { clientY: 600 });
  expect(champ('Nom dans l’agenda').value).toBe('Deuxième');
});

it('une modification fermée sans enregistrer revient, sur ce rendez-vous seulement', async () => {
  const autre = { debut: '2027-01-06T13:00:00.000Z', fin: '2027-01-06T14:00:00.000Z' };
  banc.evenements = [BOREAL, evenement('b', autre)];
  await ouvrir();
  await modifier();
  ecrire('Description', 'Long ordre du jour');
  fireEvent.click(document.querySelector('.scrim')!);
  await modifier('b');
  expect(champ('Description').value).toBe('');
  fermer();
  // Entre-temps, le lieu a changé ailleurs : il n'est pas écrasé.
  banc.fiche = { lieu: 'Salle fictive' };
  await modifier();
  expect(champ('Description').value).toBe('Long ordre du jour');
  expect(champ('Lieu').value).toBe('Salle fictive');
  expect(screen.getByText(/Vos changements précédents sont revenus/)).toBeTruthy();
  cliquer('Enregistrer');
  await waitFor(() =>
    expect(envoyes('PATCH')[0]?.corps.saisie).toEqual({ description: 'Long ordre du jour' }),
  );
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  await modifier();
  expect(champ('Description').value).toBe('');
});

it('des changements revenus s’abandonnent', async () => {
  await ouvrir();
  await modifier();
  ecrire('Description', 'À oublier');
  fermer();
  await modifier();
  cliquer('Les abandonner');
  expect(champ('Description').value).toBe('');
  expect(screen.queryByText(/sont revenus/)).toBeNull();
  fermer();
  await modifier();
  expect(champ('Description').value).toBe('');
});

/* ---------- Libre ou pas ---------- */
it('tant que rien n’a été lu, l’OS ne dit pas que Marc est libre', async () => {
  banc.couper = (a) => a.chemin.startsWith('agenda?');
  banc.taches = semaineTaches({ sansEcheance: [tache('t')] });
  render(<Agenda slug="simatis" />);
  await screen.findByRole('alert');
  touche('c');
  await waitFor(() => expect(dispo()).toContain('n’a pas pu être relue'));
  expect(dispo()).not.toMatch(/libre/);
  expect(document.querySelector('.agenda-aussi')).toBeNull();
});

it('un salon de deux jours prend toute la journée', async () => {
  banc.evenements = [
    evenement('salon', {
      titre: 'Salon fictif',
      debut: '2027-01-06T08:00:00.000Z',
      fin: '2027-01-08T17:00:00.000Z',
    }),
  ];
  banc.taches = semaineTaches({ sansEcheance: [tache('t')] });
  await ouvrir();
  fireEvent.click(colonne(JEUDI), { clientY: 600 });
  expect(dispo()).toContain('En même temps que Salon fictif, toute la journée.');
  fermer();
  cliquer(/Tâches à placer/);
  // Mercredi avant 9 h est passé, et le salon dure jusqu'à vendredi 18 h.
  expect(document.querySelector('.placer')?.textContent).toMatch(/vendredi à 18\sh/);
});

it('l’heure proposée pour une tâche dit ce que l’OS ne regarde pas', async () => {
  banc.taches = semaineTaches({ sansEcheance: [tache('t')] });
  await ouvrir();
  cliquer(/Tâches à placer/);
  const aide = () => document.querySelector('.agenda-aide')?.textContent;
  expect(aide()).not.toMatch(/agendas affichés/);
  fireEvent.click(champ('Marc'));
  await waitFor(() => expect(aide()).toMatch(/d’après les agendas affichés/));
});

it('un jour lointain compte aussi ses tâches à heure dite, ou dit qu’il ne sait pas', async () => {
  const t = tache('t', {
    titre: 'Appel fictif',
    avecHeure: true,
    dureeMinutes: 60,
    echeance: '2027-01-13T09:00:00.000Z',
  });
  banc.repondre = (a) =>
    a.chemin.startsWith('taches?') && a.chemin.includes('2027-01-13')
      ? { corps: semaineTaches({ taches: [t] }) }
      : undefined;
  await ouvrir();
  touche('c');
  ecrire('Heure', '10:00');
  ecrire('Jour', '2027-01-13');
  await waitFor(() => expect(dispo()).toMatch(/En même temps que Appel fictif/));
  banc.couper = (a) => a.chemin.startsWith('taches?');
  ecrire('Jour', '2027-01-20');
  await waitFor(() =>
    expect(dispo()).toMatch(/Vous êtes libre.*Vos tâches n’ont pas pu être lues/),
  );
});

it('une salle : libre ou non, et Marc aussi', async () => {
  const salle = { sorte: 'os', fournisseur: 'os', genre: 'salle' } as const;
  banc.agendas = [MARC, PIERRE, agendaFictif('salle', { nom: 'Salle du haut', ...salle })];
  banc.evenements = [
    BOREAL,
    evenement('occupe', {
      agendaId: 'salle',
      titre: 'Formation',
      debut: '2027-01-06T11:00:00.000Z',
      fin: '2027-01-06T13:00:00.000Z',
    }),
  ];
  await ouvrir();
  fireEvent.click(colonne('2027-01-06'), { clientY: 680 });
  const dans = (value: string) =>
    fireEvent.change(within(screen.getByRole('dialog')).getByLabelText('Agenda'), {
      target: { value },
    });
  dans('salle');
  expect(dispo()).toMatch(
    /Salle du haut est libre .* Vous avez V - Boréal Énergie x SIMATIS.*, 11\sh – 12\sh\./,
  );
  const heures = within(document.querySelector<HTMLElement>('.agenda-aussi')!)
    .getAllByRole('button')
    .map((b) => b.textContent.replace(/\s/g, ' '));
  expect(heures).toEqual(['9 h 30', '14 h', '15 h']);
  ecrire('Heure', '12:00');
  expect(dispo()).toMatch(/Salle du haut est déjà pris[^.]*Formation.*Vous êtes libre\./);
  // Le créneau d'un collègue ne dépend pas de l'agenda de Marc.
  dans('pierre');
  expect(dispo()).toMatch(/^Pierre est libre[^.]*\.$/);
});

it('une journée entière n’a pas de rappel à 23 h 30 la veille', async () => {
  await ouvrir();
  touche('c');
  expect(champ('Rappel').value).toBe('30');
  fireEvent.click(champ('Toute la journée'));
  expect(champ('Rappel').value).toBe('');
  expect(
    within(champ('Rappel'))
      .getAllByRole('option')
      .map((o) => o.textContent),
  ).toEqual(['Aucun', '1\u00a0jour avant']);
  fireEvent.click(champ('Toute la journée'));
  expect(champ('Rappel').value).toBe('30');
  await laisser(5);
  expect(annonces()).toBe('');
});
