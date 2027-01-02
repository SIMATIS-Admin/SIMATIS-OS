// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './App.js';

vi.mock('./api.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./api.js')>()),
  fetchInstances: vi.fn().mockResolvedValue([
    { slug: 'demo', nom: 'Démo', type: 'propre', modules: [], phase: null },
    { slug: 'mandat-demo', nom: 'Mandat démo', type: 'mandat', modules: [], phase: null },
  ]),
  fetchFavoris: vi.fn().mockResolvedValue([]),
  fetchCompteurTaches: vi.fn().mockResolvedValue(2),
  fetchCompteurInbox: vi.fn().mockResolvedValue(5),
  fetchCompteurRdv: vi.fn().mockResolvedValue(0),
  fetchDroitTransfert: vi.fn().mockResolvedValue({ autorise: false }),
}));
vi.mock('./shell/Console.js', () => ({ Console: () => null }));
vi.mock('./shell/EngagementIA.js', () => ({ EngagementIA: () => null }));
vi.mock('./pages/Cockpit.js', () => ({ Cockpit: () => <p>Cockpit démo</p> }));
vi.mock('./pages/messages/inbox/Entrees.js', () => ({
  Entrees: ({ vue, entree }: { vue: string; entree?: string }) => (
    <div>
      <p>Inbox démo</p>
      <p>
        Vue : {vue} / {entree ?? 'liste'}
      </p>
    </div>
  ),
}));
vi.mock('./messages.js', () => ({
  fetchEtatBoite: vi.fn().mockResolvedValue({ etat: 'a_copier', adresse: null, accord: false }),
  fetchFilMail: vi.fn((_slug: string, cle: string) =>
    cle === 'f/1'
      ? Promise.resolve({ id: 'c1' })
      : Promise.reject(new Error('Ce mail n’est plus dans votre boîte.')),
  ),
}));
vi.mock('./pages/messages/Mails.js', () => ({
  Mails: ({ vue, q, conversation }: { vue: string; q: string; conversation?: string }) => (
    <p>
      Mails : {vue} / {q} / {conversation ?? 'liste'}
    </p>
  ),
}));

const naviguer = (route: string) =>
  act(() => {
    location.hash = route;
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  });

describe('Section Messages', () => {
  beforeEach(() => {
    localStorage.clear();
    history.replaceState(null, '', '#/demo/messages');
  });
  afterEach(cleanup);

  it('ouvre le dernier onglet utilisé et l’écrit dans l’adresse', async () => {
    localStorage.setItem('simatis.messages.onglet', 'mails');
    render(<App />);
    expect(await screen.findByRole('tabpanel', { name: 'Mails' })).toBeTruthy();
    expect(location.hash).toBe('#/demo/messages/onglet/mails');
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Messages');
  });

  it.each(['inbox', 'validations'])('mène l’ancienne adresse « %s » à l’Inbox', async (vue) => {
    history.replaceState(null, '', `#/demo/${vue}`);
    render(<App />);
    expect(await screen.findByText('Inbox démo')).toBeTruthy();
    expect(location.hash).toBe('#/demo/messages/onglet/inbox');
  });

  it('un mandat a ses mails et les cherche dans la barre du haut', async () => {
    history.replaceState(null, '', '#/mandat-demo/messages/onglet/mails');
    render(<App />);
    expect(await screen.findByText('Mails : boite / / liste')).toBeTruthy();
    expect(screen.getByPlaceholderText(/^Rechercher un mail/)).toBeTruthy();
  });

  it('revient à l’onglet précédent avec Retour', async () => {
    render(<App />);
    await screen.findByText('Inbox démo');
    fireEvent.click(screen.getByRole('tab', { name: 'Mails' }));
    await screen.findByRole('tabpanel', { name: 'Mails' });
    act(() => history.back());
    await waitFor(() => expect(location.hash).toBe('#/demo/messages/onglet/inbox'));
    expect(await screen.findByText('Inbox démo')).toBeTruthy();
  });

  it('met la pastille de l’Inbox sur Messages, plus sur le Cockpit', async () => {
    render(<App />);
    await screen.findByText('Inbox démo');
    await waitFor(() =>
      expect(screen.getByRole('link', { name: /^Messages/ }).textContent).toBe('Messages5'),
    );
    expect(screen.getByRole('link', { name: /^Cockpit/ }).textContent).toBe('Cockpit');
  });

  it('ouvre l’ajout d’une entrée depuis le Cockpit, à son adresse', async () => {
    history.replaceState(null, '', '#/demo/cockpit');
    render(<App />);
    await screen.findByText('Cockpit démo');
    fireEvent.click(screen.getByRole('button', { name: "Ajouter une entrée à l'Inbox" }));
    expect(await screen.findByText('Vue : decider / nouvelle')).toBeTruthy();
    expect(location.hash).toBe('#/demo/messages/entree/nouvelle');
    // Dans la section, le bouton est dans la colonne de l'Inbox.
    expect(screen.queryByRole('button', { name: "Ajouter une entrée à l'Inbox" })).toBeNull();
  });

  it('lit la vue et l’entrée de l’Inbox dans l’adresse', async () => {
    history.replaceState(null, '', '#/demo/messages/onglet/inbox?vue=attente');
    render(<App />);
    expect(await screen.findByText('Vue : attente / liste')).toBeTruthy();
    naviguer('#/demo/messages/onglet/inbox?vue=nimporte');
    expect(await screen.findByText('Vue : decider / liste')).toBeTruthy();
    naviguer('#/demo/messages/entree/e1');
    expect(await screen.findByText('Vue : decider / e1')).toBeTruthy();
    expect(screen.getByRole('tab', { name: /^Inbox/ }).getAttribute('aria-selected')).toBe('true');
    expect(localStorage.getItem('simatis.messages.onglet')).toBe('inbox');
  });

  it('lit le dossier, la recherche et la conversation dans l’adresse', async () => {
    history.replaceState(null, '', '#/demo/messages/onglet/mails?vue=l%3Al2');
    render(<App />);
    expect(await screen.findByText('Mails : l:l2 / / liste')).toBeTruthy();
    naviguer('#/demo/messages/onglet/mails?q=devis+t%C3%A9l%C3%A9com');
    expect(await screen.findByText('Mails : boite / devis télécom / liste')).toBeTruthy();
    naviguer('#/demo/messages/onglet/mails?vue=nimporte');
    expect(await screen.findByText('Mails : boite / / liste')).toBeTruthy();
    naviguer('#/demo/messages/mail/c1');
    expect(await screen.findByText('Mails : boite / / c1')).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'Mails' }).getAttribute('aria-selected')).toBe('true');
  });

  it('mène l’adresse d’un fil à sa conversation, sans laisser d’étape derrière elle', async () => {
    history.replaceState(null, '', '#/demo/messages/fil/f%2F1');
    const etapes = history.length;
    render(<App />);
    expect(await screen.findByText('Mails : boite / / c1')).toBeTruthy();
    expect(location.hash).toBe('#/demo/messages/mail/c1');
    expect(history.length).toBe(etapes);
  });

  it('dit qu’un mail n’est plus là, et ramène aux mails', async () => {
    history.replaceState(null, '', '#/demo/messages/fil/parti');
    render(<App />);
    expect((await screen.findByRole('alert')).textContent).toContain(
      'Ce mail n’est plus dans votre boîte.',
    );
    expect(screen.getByRole('link', { name: 'Voir mes mails' }).getAttribute('href')).toBe(
      '#/demo/messages/onglet/mails',
    );
  });
});
