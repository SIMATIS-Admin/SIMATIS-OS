// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DecisionTri, SujetVue } from '../../../api.js';
import { Entrees } from './Entrees.js';
import { entree, serveur } from './essais.js';
import type { VueInbox } from './regles.js';

const midi = (jour: string) => `${jour}T11:00:00.000Z`;
const contact = (nom: string) => ({ id: nom, nom });
const tri = (decision: DecisionTri, echeance: string | null = null): SujetVue['tri'] => ({
  decision,
  raison: 'Raison fictive',
  echeance,
  doublonDe: null,
});

const ouvrir = (entrees: SujetVue[], vue: VueInbox = 'decider') => {
  const s = serveur(entrees);
  vi.stubGlobal('fetch', vi.fn(s.fetch));
  const rendu = render(<Entrees slug="simatis" vue={vue} />);
  return Object.assign(s, {
    aller: (v: VueInbox) => rendu.rerender(<Entrees slug="simatis" vue={v} />),
  });
};
const ligne = async (titre: string) =>
  (await screen.findByRole('link', { name: new RegExp(titre) })).closest('li')!;
const bouton = (nom: string | RegExp, dans: HTMLElement = document.body) =>
  within(dans).getByRole('button', { name: nom });
const lignes = () =>
  [...document.querySelectorAll('[data-ligne]')].map((l) => l.getAttribute('data-ligne'));
const touche = (key: string, sur: Element = document.activeElement ?? document.body) =>
  fireEvent.keyDown(sur, { key });

describe('Inbox : la liste et le rangement', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-06T09:00:00Z') });
    localStorage.clear();
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('range par échéance et met en gras ce qui n’a jamais été ouvert', async () => {
    ouvrir([
      entree({ id: 'a', titre: 'Plus tard', echeance: midi('2027-02-01') }),
      entree({ id: 'b', titre: 'En retard', echeance: midi('2027-01-04'), jamaisOuverte: true }),
      entree({ id: 'c', titre: 'Du jour', echeance: midi('2027-01-06') }),
    ]);
    const l = await ligne('En retard');
    expect(lignes()).toEqual(['b', 'c', 'a']);
    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual([
      'En retard 1',
      'Aujourd’hui 1',
      'Plus tard 1',
    ]);
    expect(l.className).toContain('non-lu');
    expect(l.textContent).toContain('2 jours de retard');
    expect((await ligne('Du jour')).className).not.toContain('non-lu');
    expect(within(l).getByRole('link').getAttribute('href')).toBe('#/simatis/messages/entree/b');
    expect(bouton(/Passer en revue/)).toBeTruthy();
  });

  it('classe sans suite au survol, le dit, puis annule', async () => {
    const s = ouvrir([
      entree({ id: 'a', titre: 'À classer', contact: contact('Camille Exemple') }),
    ]);
    fireEvent.click(bouton('Classer sans suite', await ligne('À classer')));
    expect(screen.queryByRole('link', { name: /À classer/ })).toBeNull();
    expect(await screen.findByText('Camille Exemple : classée sans suite.')).toBeTruthy();
    expect(s.vers('/ranger')[0]?.corps).toEqual({
      lignes: [{ id: 'a', rangement: 'sans_suite' }],
    });
    fireEvent.click(bouton(/^Annuler/));
    await ligne('À classer');
    expect(s.vers('/remettre')[0]?.corps).toEqual({ lot: 'lot-1' });
  });

  it('fait revenir demain et prévient si c’est après la date promise', async () => {
    const s = ouvrir([
      entree({
        id: 'a',
        titre: 'Promise',
        echeance: midi('2027-01-06'),
        contact: contact('Camille Exemple'),
      }),
    ]);
    fireEvent.click(bouton('Mettre en attente', await ligne('Promise')));
    expect(bouton(/^Cet après-midi/).textContent).not.toContain('Après la date promise');
    expect(bouton(/^Demain/).textContent).toContain('Après la date promise');
    fireEvent.click(bouton(/^Demain/));
    expect(
      await screen.findByText(
        'Camille Exemple : revient demain à 8 h, après la date promise (aujourd’hui).',
      ),
    ).toBeTruthy();
    expect(s.vers('/attente')[0]?.corps).toEqual({
      ids: ['a'],
      jusqua: '2027-01-07T07:00:00.000Z',
    });
    fireEvent.click(bouton(/^Annuler/));
    await ligne('Promise');
    expect(s.vers('/attente')[1]?.corps).toEqual({ ids: ['a'], jusqua: null });
  });

  it('crée une tâche sur place, avec son titre et sa date', async () => {
    const s = ouvrir([entree({ id: 'a', titre: 'À faire', contact: contact('Camille Exemple') })]);
    fireEvent.click(bouton('En faire une tâche', await ligne('À faire')));
    const titre = screen.getByLabelText<HTMLInputElement>('Tâche pour Camille Exemple');
    expect(titre.value).toBe('À faire');
    fireEvent.change(titre, { target: { value: 'Rappeler vendredi' } });
    fireEvent.change(screen.getByLabelText(/^Pour quand/), { target: { value: '2027-01-08' } });
    fireEvent.click(bouton('Créer la tâche'));
    expect(await screen.findByText('Camille Exemple : tâche créée, pour vendredi.')).toBeTruthy();
    expect(s.vers('/ranger')[0]?.corps).toEqual({
      lignes: [
        {
          id: 'a',
          rangement: 'tache',
          titre: 'Rappeler vendredi',
          echeance: '2027-01-08T11:00:00.000Z',
        },
      ],
    });
  });

  it('agit sur la sélection, et sur elle seule', async () => {
    const s = ouvrir([
      entree({ id: 'a', titre: 'Numéro un' }),
      entree({ id: 'b', titre: 'Numéro deux' }),
      entree({ id: 'c', titre: 'Numéro trois' }),
      entree({ id: 'v', titre: 'Une proposition', type: 'a_valider' }),
    ]);
    await ligne('Numéro un');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Sélectionner : Numéro un' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Sélectionner : Numéro trois' }));
    // Une proposition se valide ou s'écarte, elle ne se range pas avec les autres.
    expect(screen.queryByRole('checkbox', { name: 'Sélectionner : Une proposition' })).toBeNull();
    expect(screen.getByText('2 entrées')).toBeTruthy();
    fireEvent.click(bouton(/^Classer sans suite/, document.querySelector('.mails-outils')!));
    expect(await screen.findByText('2 entrées classées sans suite.')).toBeTruthy();
    expect(s.vers('/ranger')[0]?.corps.lignes).toHaveLength(2);
    expect(lignes().sort()).toEqual(['b', 'v']);
    expect(screen.queryByText('2 entrées')).toBeNull();
  });

  it('montre une fois ce que Claude propose : voir, décocher, changer, valider', async () => {
    const s = ouvrir([
      entree({ id: 'a', titre: 'En tâche', tri: tri('tache', midi('2027-01-07')) }),
      entree({ id: 'b', titre: 'À classer', tri: tri('classer') }),
      entree({ id: 'c', titre: 'À garder', tri: tri('classer') }),
      entree({ id: 'd', titre: 'Autre chose' }),
    ]);
    const bandeau = await screen.findByRole('region', { name: 'Claude propose d’en ranger 3' });
    expect(bandeau.textContent).toContain('1 tâche à créer, 2 à classer sans suite');
    expect(lignes()).toEqual(['d']);
    fireEvent.click(bouton('Voir les 3', bandeau));
    fireEvent.click(within(bandeau).getByRole('checkbox', { name: /À garder/ }));
    expect(bandeau.textContent).toContain('1 reste dans la liste');
    // La tâche devient un classement.
    fireEvent.click(bouton(/changer pour : En tâche/, bandeau));
    fireEvent.click(
      bouton('Classer sans suite', screen.getByRole('group', { name: /changer pour/ })),
    );
    fireEvent.click(bouton('Valider 2 sur 3', bandeau));
    expect(await screen.findByText('2 classées sans suite, 1 reste dans la liste.')).toBeTruthy();
    expect(s.vers('/ranger').map((a) => a.corps)).toEqual([
      {
        lignes: [
          { id: 'a', rangement: 'sans_suite' },
          { id: 'b', rangement: 'sans_suite' },
          { id: 'c', rangement: 'garder' },
        ],
      },
    ]);
    await waitFor(() => expect(lignes().sort()).toEqual(['c', 'd']));
  });

  it('au-delà de huit lignes, valide par sorte de décision', async () => {
    const s = ouvrir([
      ...Array.from({ length: 7 }, (_, i) => entree({ id: `t${i}`, tri: tri('tache') })),
      entree({ id: 'c1', tri: tri('classer') }),
      entree({ id: 'c2', tri: tri('classer') }),
    ]);
    const bandeau = await screen.findByRole('region', { name: 'Claude propose d’en ranger 9' });
    fireEvent.click(bouton('Voir les 9', bandeau));
    const sorte = within(bandeau).getByRole('region', { name: 'Classer sans suite' });
    // Rien ne se valide sans avoir été montré.
    expect(within(sorte).queryByRole('button', { name: /Valider/ })).toBeNull();
    fireEvent.click(bouton('Voir les 2', sorte));
    expect(within(sorte).getAllByRole('link')).toHaveLength(2);
    fireEvent.click(bouton('Valider les 2', sorte));
    await screen.findByText('2 classées sans suite.');
    expect((s.vers('/ranger')[0]!.corps.lignes as { id: string }[]).map((l) => l.id)).toEqual([
      'c1',
      'c2',
    ]);
    expect(
      await screen.findByRole('region', { name: 'Claude propose d’en ranger 7' }),
    ).toBeTruthy();
  });

  it('annuler une remise en attente rend à chacune sa date', async () => {
    const avant = '2027-01-09T07:00:00.000Z';
    const s = ouvrir(
      [
        entree({ id: 'a', titre: 'Déjà en attente', revientLe: avant }),
        entree({ id: 'b', titre: 'Aussi', revientLe: '2027-01-20T07:00:00.000Z' }),
      ],
      'attente',
    );
    fireEvent.click(within(await ligne('Déjà en attente')).getByRole('checkbox'));
    fireEvent.click(within(await ligne('Aussi')).getByRole('checkbox'));
    fireEvent.click(
      bouton('Mettre en attente', document.querySelector<HTMLElement>('.mails-outils')!),
    );
    fireEvent.click(bouton(/^Demain/));
    await screen.findByText(/2 entrées reviennent demain/);
    fireEvent.click(bouton('Annuler'));
    await waitFor(() =>
      expect(s.ouvertes.map((e) => e.revientLe)).toEqual([avant, '2027-01-20T07:00:00.000Z']),
    );
  });

  it('ne propose pas d’annuler ce qui n’a pas été fait', async () => {
    const s = ouvrir([entree({ id: 'a', titre: 'Prise ailleurs' })]);
    s.refuser.set('a', 'Entrée déjà traitée.');
    fireEvent.click(bouton('Mettre en attente', await ligne('Prise ailleurs')));
    fireEvent.click(bouton(/^Demain/));
    await screen.findByRole('alert');
    expect(screen.queryByRole('button', { name: 'Annuler' })).toBeNull();
  });

  it('ne range pas la ligne d’après au second clic d’un double-clic', async () => {
    const s = ouvrir([
      entree({ id: 'a', titre: 'Première' }),
      entree({ id: 'b', titre: 'Seconde' }),
    ]);
    fireEvent.click(bouton('Classer sans suite', await ligne('Première')), { detail: 1 });
    fireEvent.click(bouton('Classer sans suite', await ligne('Seconde')), { detail: 2 });
    await waitFor(() => expect(s.vers('/ranger')).toHaveLength(1));
    await ligne('Seconde');
  });

  it('rend la ligne et dit pourquoi quand le serveur refuse', async () => {
    const s = ouvrir([entree({ id: 'a', titre: 'Disputée' }), entree({ id: 'b', titre: 'Libre' })]);
    s.refuser.set('a', 'Entrée déjà traitée.');
    fireEvent.click(bouton('Classer sans suite', await ligne('Disputée')));
    expect((await screen.findByRole('alert')).textContent).toContain('Entrée déjà traitée.');
    await ligne('Disputée');
    s.enPanne = true;
    fireEvent.click(bouton('Classer sans suite', await ligne('Libre')));
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toContain('Le serveur ne répond pas.'),
    );
    await ligne('Libre');
  });

  it('garde la ligne désignée et la sélection quand la liste se relit', async () => {
    const s = ouvrir([
      entree({ id: 'a', titre: 'Première' }),
      entree({ id: 'b', titre: 'Seconde' }),
    ]);
    const l = await ligne('Seconde');
    within(l).getByRole('link').focus();
    fireEvent.click(within(l).getByRole('checkbox'));
    s.ouvertes = [
      entree({ id: 'neuve', titre: 'Neuve', recuLe: midi('2027-01-06') }),
      ...s.ouvertes,
    ];
    act(() => void document.dispatchEvent(new Event('visibilitychange')));
    await ligne('Neuve');
    expect(document.activeElement?.closest('li')?.getAttribute('data-ligne')).toBe('b');
    expect(screen.getByText('1 entrée')).toBeTruthy();
  });

  it('sans rien à décider, dit la prochaine à revenir', async () => {
    ouvrir([entree({ titre: 'Plus tard', revientLe: '2027-01-07T07:00:00Z' })]);
    expect(await screen.findByText('Plus rien à décider')).toBeTruthy();
    expect(screen.getByText(/Prochaine à revenir : « Plus tard », demain à 8\sh\./)).toBeTruthy();
  });

  it('dit que la liste ne se charge pas, et réessaie', async () => {
    const s = serveur([entree({ titre: 'Enfin' })]);
    s.enPanne = true;
    vi.stubGlobal('fetch', vi.fn(s.fetch));
    render(<Entrees slug="simatis" vue="decider" />);
    await screen.findByText('Vos entrées ne se chargent pas');
    s.enPanne = false;
    fireEvent.click(bouton('Réessayer'));
    await ligne('Enfin');
  });

  it('j, k, o, x, e, b, t, s, c, z ; aucune touche dans un champ', async () => {
    const s = ouvrir([
      entree({ id: 'a', titre: 'Première', recuLe: midi('2027-01-05') }),
      entree({ id: 'b', titre: 'Seconde', recuLe: midi('2027-01-04') }),
      entree({ id: 'c', titre: 'Troisième', recuLe: midi('2027-01-03') }),
    ]);
    await ligne('Première');
    const ici = () => document.activeElement?.closest('li')?.getAttribute('data-ligne');
    touche('j');
    expect(ici()).toBe('a');
    touche('j');
    expect(ici()).toBe('b');
    touche('k');
    expect(ici()).toBe('a');
    touche('s');
    await waitFor(() => expect(s.vers('/corriger')[0]?.corps).toEqual({ suivi: true }));
    touche('x');
    expect(screen.getByText('1 entrée')).toBeTruthy();
    touche('x');
    expect(screen.queryByText('1 entrée')).toBeNull();
    touche('e');
    await screen.findByText('« Première » : classée sans suite.');
    // Le clavier continue sur la ligne qui a pris la place.
    expect(ici()).toBe('b');
    touche('z');
    await ligne('Première');
    touche('b');
    expect(bouton(/^Demain/)).toBeTruthy();
    // Menu ouvert : les touches sont à lui.
    touche('e');
    expect(s.vers('/ranger')).toHaveLength(1);
    touche('Escape');
    expect(screen.queryByRole('button', { name: /^Demain/ })).toBeNull();
    expect(ici()).toBe('b');
    touche('t');
    const champ = screen.getByRole('textbox', { name: 'Tâche' });
    touche('e', champ);
    expect(s.vers('/ranger')).toHaveLength(1);
    touche('Escape', champ);
    touche('o');
    await waitFor(() => expect(location.hash).toBe('#/simatis/messages/entree/b'));
    touche('c');
    expect(location.hash).toBe('#/simatis/messages/entree/nouvelle');
  });
});

describe('Inbox : la colonne', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-06T09:00:00Z') });
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('compte chaque vue, chaque client et chaque nature, et mène à chacune', async () => {
    const acme = { id: 'acme', nom: 'Acme' };
    const s = ouvrir([
      entree({ id: 'a', titre: 'Un devis', type: 'devis', entreprise: acme, suivi: true }),
      entree({ id: 'b', titre: 'Une note', tri: tri('classer') }),
      entree({ id: 'c', titre: 'Plus tard', entreprise: acme, revientLe: '2027-01-07T07:00:00Z' }),
    ]);
    await ligne('Un devis');
    const nav = screen.getByRole('navigation', { name: "Vues de l'Inbox" });
    const lien = (nom: RegExp) => within(nav).getByRole('link', { name: nom });
    expect(lien(/^À décider 2/).getAttribute('aria-current')).toBe('page');
    expect(lien(/^Suivis 1/).getAttribute('href')).toBe(
      '#/simatis/messages/onglet/inbox?vue=suivis',
    );
    expect(lien(/^En attente 1/)).toBeTruthy();
    expect(lien(/^Acme 1/).getAttribute('href')).toBe(
      '#/simatis/messages/onglet/inbox?vue=e%3Aacme',
    );
    expect(lien(/^À produire 1/)).toBeTruthy();
    expect(lien(/^LinkedIn$/)).toBeTruthy();
    expect(within(nav).getByRole('link', { name: 'Ajouter une entrée' }).getAttribute('href')).toBe(
      '#/simatis/messages/entree/nouvelle',
    );
    s.aller('attente');
    expect(await screen.findByRole('heading', { level: 2, name: 'En attente' })).toBeTruthy();
    expect(lignes()).toEqual(['c']);
    expect((await ligne('Plus tard')).textContent).toMatch(/Revient demain/);
    fireEvent.click(bouton('Remettre à décider', await ligne('Plus tard')));
    await screen.findByText('Acme : remise dans « À décider ».');
    s.aller('e:acme');
    expect(await screen.findByRole('heading', { level: 2, name: 'Acme' })).toBeTruthy();
    expect(lignes().sort()).toEqual(['a', 'c']);
  });
});
