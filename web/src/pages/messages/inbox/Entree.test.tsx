// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SujetVue } from '../../../api.js';
import { EcranEssai } from './EcranEssai.js';
import { entree, serveur } from './essais.js';

const midi = (jour: string) => `${jour}T11:00:00.000Z`;
const contact = (nom: string) => ({ id: nom, nom });

const ouvrir = (entrees: SujetVue[], id?: string) => {
  const s = serveur(entrees);
  vi.stubGlobal('fetch', vi.fn(s.fetch));
  history.replaceState(null, '', `#/simatis/messages/${id ? `entree/${id}` : 'onglet/inbox'}`);
  render(<EcranEssai />);
  return s;
};
const bouton = (nom: string | RegExp, dans: HTMLElement = document.body) =>
  within(dans).getByRole('button', { name: nom });
const lue = (titre: string) => screen.findByRole('region', { name: titre });
// L'écran n'écoute le clavier qu'une fois le curseur posé, un instant après l'affichage.
const prete = async (titre: string) => {
  const e = await lue(titre);
  const h = within(e).getByRole('heading', { name: titre });
  await waitFor(() => expect(document.activeElement).toBe(h));
};
const touche = (key: string, sur: Element = document.activeElement ?? document.body) =>
  fireEvent.keyDown(sur, { key });
const trois = () => [
  entree({ id: 'a', titre: 'Première', echeance: midi('2027-01-06'), contact: contact('Camille') }),
  entree({
    id: 'b',
    titre: 'Deuxième',
    echeance: midi('2027-01-07'),
    contact: contact('Dominique'),
  }),
  entree({ id: 'c', titre: 'Troisième', echeance: midi('2027-01-08'), contact: contact('Claude') }),
];

describe('Inbox : l’entrée ouverte', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-06T09:00:00Z') });
    localStorage.clear();
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('ouvre l’entrée, la marque vue et pose le curseur sur son titre', async () => {
    const s = ouvrir([entree({ id: 'a', titre: 'À lire', jamaisOuverte: true })], 'a');
    const e = await lue('À lire');
    await waitFor(() =>
      expect(document.activeElement).toBe(within(e).getByRole('heading', { name: 'À lire' })),
    );
    await waitFor(() => expect(s.vers('/corriger')[0]?.corps).toEqual({ ouverte: true }));
    expect(within(e).getByRole('link', { name: 'Retour à la liste' }).getAttribute('href')).toBe(
      '#/simatis/messages/onglet/inbox',
    );
  });

  it('après une décision, ouvre la suivante et l’annonce ; la dernière ramène à la liste', async () => {
    const s = ouvrir(trois(), 'b');
    const e = await lue('Deuxième');
    expect(within(e).getByText('Ensuite : Claude')).toBeTruthy();
    expect(within(e).getByText('2 sur 3')).toBeTruthy();
    fireEvent.click(bouton('Classer sans suite', e));
    const suivante = await lue('Troisième');
    expect(await screen.findByText('Dominique : classée sans suite.')).toBeTruthy();
    expect(s.vers('/ranger')[0]?.corps).toEqual({
      lignes: [{ id: 'b', rangement: 'sans_suite' }],
    });
    fireEvent.click(bouton('Classer sans suite', suivante));
    await screen.findByRole('link', { name: /Première/ });
    expect(location.hash).toBe('#/simatis/messages/onglet/inbox');
  });

  it('ignore le second clic d’un double-clic, tombé sur l’entrée suivante', async () => {
    const s = ouvrir(trois(), 'a');
    fireEvent.click(bouton('Classer sans suite', await lue('Première')), { detail: 1 });
    fireEvent.click(bouton('Classer sans suite', await lue('Deuxième')), { detail: 2 });
    await waitFor(() => expect(s.vers('/ranger')).toHaveLength(1));
    expect(await lue('Deuxième')).toBeTruthy();
  });

  it('passe en revue : avancement, passer, bilan de fin', async () => {
    ouvrir(trois());
    await screen.findByRole('link', { name: /Première/ });
    fireEvent.click(bouton('Passer en revue'));
    const a = await lue('Première');
    expect(within(a).getByText('0 faite, 3 restantes')).toBeTruthy();
    fireEvent.click(bouton('Classer sans suite', a));
    const b = await lue('Deuxième');
    expect(within(b).getByText('1 faite, 2 restantes')).toBeTruthy();
    fireEvent.click(bouton('Passer cette entrée', b));
    fireEvent.click(bouton('Passer cette entrée', await lue('Troisième')));
    expect(await screen.findByRole('heading', { name: 'Fin de la revue' })).toBeTruthy();
    expect(screen.getByText('1 décidée, 2 passées.')).toBeTruthy();
    fireEvent.click(bouton('Revoir les 2 passées'));
    expect(within(await lue('Deuxième')).getByText('0 faite, 2 restantes')).toBeTruthy();
  });

  it('finit la revue sur « Tout est décidé » quand rien ne reste', async () => {
    ouvrir([entree({ id: 'a', titre: 'Seule' })]);
    await screen.findByRole('link', { name: /Seule/ });
    fireEvent.click(bouton('Passer en revue'));
    fireEvent.click(bouton('Classer sans suite', await lue('Seule')));
    expect(await screen.findByRole('heading', { name: 'Tout est décidé' })).toBeTruthy();
    fireEvent.click(bouton('Revenir à la liste'));
    expect(await screen.findByRole('heading', { name: 'Plus rien à décider' })).toBeTruthy();
  });

  it('corrige le titre, la nature et le client au même endroit', async () => {
    const s = ouvrir([entree({ id: 'a', titre: 'Mal lue' })], 'a');
    s.autres.set('/contacts?', () => [
      { id: 'k1', nom: 'Camille Exemple', entreprise: 'Atelier fictif' },
    ]);
    s.autres.set('/entreprises?', () => []);
    const e = await lue('Mal lue');
    fireEvent.click(bouton('Autres actions', e));
    fireEvent.click(bouton('Corriger le titre, la nature ou le client'));
    const g = screen.getByRole('group', { name: 'Corriger cette entrée' });
    fireEvent.change(within(g).getByLabelText('Titre'), { target: { value: 'Bien lue' } });
    fireEvent.change(within(g).getByLabelText('Nature'), { target: { value: 'devis' } });
    fireEvent.change(within(g).getByLabelText('Client'), { target: { value: 'cam' } });
    fireEvent.click(await within(g).findByRole('button', { name: /Camille Exemple/ }));
    fireEvent.click(bouton('C’est bon', g));
    await waitFor(() =>
      expect(s.vers('/corriger').at(-1)?.corps).toEqual({
        titre: 'Bien lue',
        type: 'devis',
        contactId: 'k1',
      }),
    );
    expect(await lue('Bien lue')).toBeTruthy();
    expect(screen.queryByRole('group', { name: 'Corriger cette entrée' })).toBeNull();
  });

  it('change l’échéance sans mettre en attente, et l’inverse', async () => {
    const s = ouvrir([entree({ id: 'a', titre: 'Datée', echeance: midi('2027-01-06') })], 'a');
    const e = await lue('Datée');
    fireEvent.click(bouton('Échéance : aujourd’hui', e));
    fireEvent.click(bouton('Demain'));
    await waitFor(() =>
      expect(s.vers('/corriger').at(-1)?.corps).toEqual({ echeance: midi('2027-01-07') }),
    );
    expect(await screen.findByRole('button', { name: 'Échéance : demain' })).toBeTruthy();
    expect(s.vers('/attente')).toEqual([]);
    fireEvent.click(bouton('Mettre en attente', e));
    fireEvent.click(bouton(/^Demain/));
    await waitFor(() => expect(s.vers('/attente')).toHaveLength(1));
    expect(s.ouvertes[0]?.echeance).toBe(midi('2027-01-07'));
  });

  it('garde la fiche client en place, même sans client', async () => {
    const s = ouvrir([entree({ id: 'a', titre: 'Sans personne' })], 'a');
    const fiche = await screen.findByRole('complementary', { name: 'Fiche' });
    expect(fiche.textContent).toContain('Cette entrée n’est reliée à personne.');
    s.autres.set('/contacts?', () => [{ id: 'k1', nom: 'Camille Exemple', entreprise: null }]);
    fireEvent.click(bouton('Choisir un contact', fiche));
    const f = screen.getByRole('dialog', { name: 'Choisir un contact' });
    fireEvent.change(within(f).getByRole('textbox'), { target: { value: 'camille' } });
    fireEvent.click(await within(f).findByRole('button', { name: /Camille Exemple/ }));
    await waitFor(() => expect(s.vers('/corriger').at(-1)?.corps).toEqual({ contactId: 'k1' }));
  });

  it('remet à décider une entrée en attente', async () => {
    const s = ouvrir(
      [
        entree({
          id: 'a',
          titre: 'Qui dort',
          echeance: midi('2027-01-06'),
          revientLe: '2027-01-08T07:00:00.000Z',
        }),
      ],
      'a',
    );
    const e = await lue('Qui dort');
    expect(e.textContent).toContain('Revient vendredi à 8\u00a0h, après la date promise');
    fireEvent.click(bouton('Remettre à décider', e));
    await waitFor(() => expect(s.vers('/attente')[0]?.corps).toEqual({ ids: ['a'], jusqua: null }));
    await waitFor(() => expect(e.textContent).not.toContain('Revient'));
  });

  it('écrit les trois gestes en clair, pas seulement en icônes', async () => {
    ouvrir(trois(), 'a');
    const e = await lue('Première');
    expect(bouton('Classer sans suite', e).textContent).toBe('Sans suite');
    expect(bouton('Mettre en attente', e).textContent).toBe('En attente');
    // Le premier est dans la barre ; l'autre, en bas, est la décision attendue.
    expect(within(e).getAllByRole('button', { name: 'En faire une tâche' })[0]?.textContent).toBe(
      'Tâche',
    );
  });

  it('se conduit au clavier, sans rien ranger quand une touche reste enfoncée', async () => {
    const s = ouvrir(trois(), 'a');
    await prete('Première');
    touche('j');
    await prete('Deuxième');
    touche('k');
    await prete('Première');
    fireEvent.keyDown(document.body, { key: 'e', repeat: true });
    expect(s.vers('/ranger')).toEqual([]);
    touche('e');
    await prete('Deuxième');
    await waitFor(() => expect(s.vers('/ranger')).toHaveLength(1));
    touche('u');
    await screen.findByRole('link', { name: /Deuxième/ });
    expect(location.hash).toBe('#/simatis/messages/onglet/inbox');
  });

  it('nomme l’entrée refusée quand on est déjà sur la suivante, et la rend à la liste', async () => {
    const s = ouvrir(trois(), 'b');
    s.refuser.set('b', 'Entrée déjà traitée.');
    fireEvent.click(bouton('Classer sans suite', await lue('Deuxième')));
    const suivante = await lue('Troisième');
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Dominique : rien n’a changé. Entrée déjà traitée.',
    );
    await waitFor(() => expect(within(suivante).getByText('3 sur 3')).toBeTruthy());
    s.enPanne = true;
    fireEvent.click(bouton('Classer sans suite', suivante));
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toBe(
        'Claude : rien n’a changé. Le serveur ne répond pas.',
      ),
    );
  });

  it('compte de nouveau comme restante une entrée dont la décision est annulée', async () => {
    ouvrir(trois());
    await screen.findByRole('link', { name: /Première/ });
    fireEvent.click(bouton('Passer en revue'));
    fireEvent.click(bouton('Classer sans suite', await lue('Première')));
    const b = await lue('Deuxième');
    fireEvent.click(await screen.findByRole('button', { name: 'Annuler' }));
    expect(await within(b).findByText('0 faite, 3 restantes')).toBeTruthy();
    fireEvent.click(bouton('Entrée précédente', b));
    expect(await lue('Première')).toBeTruthy();
  });

  it('retrouve l’entrée annulée même si on en ouvre une autre aussitôt', async () => {
    const [a, b, c] = trois();
    const s = serveur([a!, { ...b!, jamaisOuverte: true }, { ...c!, jamaisOuverte: true }]);
    // Une lecture lente : l'ouverture de l'entrée suivante tombe pendant celle de l'annulation.
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      const r = await s.fetch(url, init);
      if (url.includes('/inbox?')) await new Promise((k) => setTimeout(k, 150));
      return r;
    });
    history.replaceState(null, '', '#/simatis/messages/entree/a');
    render(<EcranEssai />);
    fireEvent.click(bouton('Classer sans suite', await lue('Première')));
    await lue('Deuxième');
    const annuler = await screen.findByRole('button', { name: 'Annuler' });
    const lues = s.vers('/inbox?').length;
    fireEvent.click(annuler);
    await waitFor(() => expect(s.vers('/inbox?').length).toBeGreaterThan(lues));
    fireEvent.click(bouton('Entrée suivante'));
    await lue('Troisième');
    fireEvent.click(screen.getByRole('link', { name: 'Retour à la liste' }));
    await screen.findByRole('link', { name: /Première/ });
  });

  it('décide de l’entrée ouverte pendant que l’envoi de la précédente se termine', async () => {
    const [a, b] = trois();
    const s = ouvrir(
      [
        {
          ...a!,
          type: 'mail_a_repondre',
          origine: 'partenaire',
          partage: { chemin: 'q1' },
          reponsePreparee: { objet: 'Re : x', texte: 'Oui.', lienBrouillon: null, prepareeLe: '' },
        },
        b!,
      ],
      'a',
    );
    let finir = () => {};
    s.autres.set('/repondre', () => new Promise((r) => (finir = () => r({}))));
    fireEvent.click(bouton('Envoyer la réponse', await lue('Première')));
    await waitFor(() => expect(s.vers('/repondre')).toHaveLength(1));
    expect(bouton('Envoyer la réponse').hasAttribute('disabled')).toBe(true);
    fireEvent.click(bouton('Entrée suivante'));
    fireEvent.click(bouton('Classer sans suite', await lue('Deuxième')));
    await waitFor(() => expect(s.vers('/ranger')).toHaveLength(1));
    finir();
    expect(await screen.findByText('Camille : réponse envoyée.')).toBeTruthy();
  });

  it('dit qu’une entrée n’est plus à décider quand elle a disparu', async () => {
    ouvrir([entree({ id: 'a' })], 'inconnue');
    expect(
      await screen.findByRole('heading', { name: 'Cette entrée n’est plus à décider' }),
    ).toBeTruthy();
  });
});
