// @vitest-environment jsdom
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it } from 'vitest';
import {
  banc,
  champ,
  cliquer,
  colonne,
  envoyes,
  glisser,
  installer,
  jourMontre,
  laisser,
  ouvrir,
  pave,
  periodes,
  point,
  ranger,
  touche,
  type Appel,
} from './banc.js';
import { agendaFictif, BOREAL, evenement, MARC } from './essais.js';

beforeEach(installer);
afterEach(ranger);

const MERCREDI = '2027-01-06';
const JEUDI = '2027-01-07';
const NOM = { name: 'Prévenir les invités' };
const question = () => screen.findByRole('group', NOM);
const questions = () => screen.queryAllByRole('group', NOM);
const annonces = () => document.querySelector('.mails-annonces')!.textContent;
const versJeudi = () => glisser(pave('boreal'), [MERCREDI, 680], [JEUDI, 680]);
const deplace = (plus: object = {}) => ({
  ...BOREAL,
  version: 'v2',
  debut: '2027-01-07T10:00:00.000Z',
  fin: '2027-01-07T11:00:00.000Z',
  ...plus,
});
// Chaque déplacement demande s'il faut prévenir Léa.
const demander =
  (plus: object = {}) =>
  (a: Appel) =>
    a.methode === 'PATCH'
      ? {
          corps: {
            id: 'boreal',
            jeton: `j${envoyes('PATCH').length}`,
            prevenir: ['Léa Dupont'],
            dansLOs: false,
            ...plus,
          },
        }
      : undefined;

it('changer de semaine pendant qu’un déplacement s’enregistre ne vide pas l’écran', async () => {
  let finir = () => {};
  banc.evenements = [
    BOREAL,
    evenement('suivant', { debut: '2027-01-13T10:00:00.000Z', fin: '2027-01-13T11:00:00.000Z' }),
  ];
  banc.couper = (a) => a.methode === 'PATCH' && new Promise<void>((r) => (finir = r));
  await ouvrir();
  versJeudi();
  await laisser(5);
  cliquer('Semaine suivante');
  await waitFor(() => expect(pave('suivant')).toBeTruthy());
  finir();
  await screen.findByText(/^V - Boréal Énergie x SIMATIS - Point d’étape : /);
  expect(pave('suivant')).toBeTruthy();
  expect(champ('Marc')).toBeTruthy();
});

it('annuler le second déplacement rend la question du premier', async () => {
  banc.repondre = demander();
  await ouvrir();
  versJeudi();
  await question();
  glisser(pave('boreal'), [MERCREDI, 680], ['2027-01-08', 680]);
  await waitFor(() => expect(questions()[0]?.textContent).toContain('vendredi 8 janvier'));
  expect(questions()).toHaveLength(1);
  cliquer('Annuler', within(questions()[0]!));
  await waitFor(() => expect(questions()[0]?.textContent).toContain('jeudi 7 janvier'));
  expect(envoyes('POST').map((a) => a.chemin)).toEqual(['agenda/gestes/j2/annuler']);
  expect(annonces()).toContain('C’est annulé.');
  // Ce message s'efface tout seul : la question, dessous, ne bouge pas sous la souris.
  expect(questions()[0]!.nextElementSibling).toBeNull();
});

it('une question laissée sans réponse est encore là en revenant sur l’écran', async () => {
  banc.questions = [
    {
      jeton: 'j9',
      id: 'boreal',
      qui: ['Léa Dupont'],
      titre: 'Point fictif',
      debut: '2027-01-08T13:00:00.000Z',
      fin: '2027-01-08T14:00:00.000Z',
      journee: false,
      supprime: false,
      dansLOs: false,
    },
  ];
  await ouvrir();
  const q = await question();
  expect(q.textContent).toMatch(/Point fictif, vendredi 8 janvier, 14\sh à 15\sh/);
  cliquer('Ne pas prévenir', within(q));
  await waitFor(() => expect(questions()).toHaveLength(0));
  expect(envoyes('POST')[0]?.chemin).toBe('agenda/gestes/j9/sans-prevenir');
});

it('« Prévenir » n’envoie qu’une fois, et ne sert à rien le temps de l’envoi', async () => {
  banc.repondre = (a) =>
    a.chemin.endsWith('/prevenir')
      ? { corps: { id: 'm1', envoyerLe: new Date(Date.now() + 9000).toISOString() } }
      : demander()(a);
  banc.couper = (a) => a.chemin.endsWith('/prevenir') && new Promise((r) => setTimeout(r, 30));
  await ouvrir();
  versJeudi();
  const q = await question();
  cliquer('Prévenir', within(q));
  expect(within(q).getByRole<HTMLButtonElement>('button', { name: 'Prévenir' }).disabled).toBe(
    true,
  );
  cliquer('Prévenir', within(q));
  await screen.findByText(/il part dans 10 secondes/);
  expect(envoyes('POST')).toHaveLength(1);
});

it('sans réseau, la question reste posée et l’écran le dit', async () => {
  banc.repondre = demander();
  banc.couper = (a) => a.methode === 'POST';
  await ouvrir();
  versJeudi();
  for (const bouton of ['Annuler', 'Ne pas prévenir']) {
    cliquer(bouton, within(await question()));
    expect((await screen.findByRole('alert')).textContent).toMatch(/L’OS ne répond pas/);
    expect(questions()).toHaveLength(1);
    cliquer('Fermer ce message');
  }
});

it('la question dit aussi quand rien n’est parti vers l’agenda en ligne', async () => {
  banc.repondre = demander({ dansLOs: true });
  await ouvrir();
  versJeudi();
  expect((await question()).textContent).toContain('dans l’OS seulement');
});

it('un déplacement fait reste montré, même si l’agenda ne se relit pas tout de suite', async () => {
  let panne = false;
  banc.repondre = (a) => {
    if (a.methode !== 'PATCH') return undefined;
    panne = true;
    return demander()(a);
  };
  banc.couper = (a) => panne && a.chemin.startsWith('agenda?');
  await ouvrir();
  versJeudi();
  expect((await question()).textContent).toContain('jeudi 7 janvier');
  expect(jourMontre('boreal')).toBe(JEUDI);
  // La lecture suivante fait foi.
  panne = false;
  banc.evenements = [
    deplace({ debut: '2027-01-08T10:00:00.000Z', fin: '2027-01-08T11:00:00.000Z' }),
  ];
  cliquer('Réessayer');
  await waitFor(() => expect(jourMontre('boreal')).toBe('2027-01-08'));
  expect(questions()).toHaveLength(1);
});

it('une réponse perdue en route : l’agenda se relit, et l’écran le dit', async () => {
  banc.couper = (a) => {
    if (a.methode !== 'PATCH') return false;
    banc.evenements = [deplace()];
    return true;
  };
  await ouvrir();
  const avant = periodes().length;
  versJeudi();
  expect((await screen.findByRole('alert')).textContent).toMatch(/vient d’être relu/);
  expect(periodes().length).toBe(avant + 1);
  expect(jourMontre('boreal')).toBe(JEUDI);
});

it('deux rendez-vous déplacés coup sur coup : le premier ne revient pas en arrière', async () => {
  const attentes: (() => void)[] = [];
  let suivre = false;
  const autre = { debut: '2027-01-06T13:00:00.000Z', fin: '2027-01-06T14:00:00.000Z' };
  banc.evenements = [BOREAL, evenement('b', autre)];
  banc.couper = (a) =>
    suivre && a.chemin.startsWith('agenda?') && new Promise<void>((r) => attentes.push(r));
  banc.repondre = (a) => {
    if (a.methode !== 'PATCH') return undefined;
    const id = a.chemin.split('/').at(-1);
    banc.evenements = banc.evenements.map((e) =>
      e.id === id ? { ...e, ...(a.corps.saisie as object) } : e,
    );
    return undefined;
  };
  await ouvrir();
  suivre = true;
  versJeudi();
  await waitFor(() => expect(attentes).toHaveLength(1));
  glisser(pave('b'), [MERCREDI, 860], ['2027-01-08', 860]);
  await waitFor(() => expect(attentes).toHaveLength(2));
  attentes[0]!();
  await laisser();
  expect(jourMontre('boreal')).toBe(JEUDI);
  attentes[1]!();
  await laisser();
  expect([jourMontre('boreal'), jourMontre('b')]).toEqual([JEUDI, '2027-01-08']);
});

it('Échap pendant un tracé : relâcher la souris n’ouvre rien, le clic suivant si', async () => {
  await ouvrir();
  const c = colonne(JEUDI);
  fireEvent.pointerDown(c, point(JEUDI, 840));
  fireEvent.pointerMove(window, point(JEUDI, 930));
  fireEvent.keyDown(window, { key: 'Escape' });
  fireEvent.pointerUp(window, point(JEUDI, 930));
  fireEvent.click(c, point(JEUDI, 930));
  expect(screen.queryByRole('dialog')).toBeNull();
  await laisser(5);
  fireEvent.click(c, point(JEUDI, 930));
  expect(screen.getByRole('dialog')).toBeTruthy();
});

it('un agenda qui ne peut pas revenir le dit', async () => {
  banc.agendas = [
    MARC,
    agendaFictif('salle', { nom: 'Salle', sorte: 'os', fournisseur: 'os', supprimable: true }),
  ];
  banc.couper = (a) => a.chemin === 'agendas/salle/retour';
  await ouvrir();
  cliquer('Réglages de l’agenda Salle');
  cliquer('Supprimer');
  await screen.findByText('Salle est retiré.');
  touche('z');
  expect((await screen.findByRole('alert')).textContent).toMatch(/L’OS ne répond pas/);
});
