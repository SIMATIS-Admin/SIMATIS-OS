// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EchangeAjout, SujetVue } from '../../../api.js';
import { EcranEssai } from './EcranEssai.js';
import { entree, revenir, serveur } from './essais.js';

const ateliers = { id: 'e1', nom: 'Ateliers Fictifs' };
const echange = (x: Partial<EchangeAjout> = {}): EchangeAjout => ({
  id: 'x1',
  statut: 'attente_claude',
  messages: [],
  brouillon: null,
  erreur: null,
  demandeAt: '2027-01-06T09:00:00.000Z',
  ...x,
});
const pret = echange({
  statut: 'attente_pilote',
  brouillon: { type: 'devis', titre: 'Devis fictif', resume: null, echeance: null },
});

const ouvrir = (vue?: string, reponses: EchangeAjout[] = [pret], poste?: object) => {
  const s = serveur([entree({ id: 'a', titre: 'Déjà là', entreprise: ateliers })]);
  const creer = (x: Partial<SujetVue>) => {
    const n = entree({ id: 'n1', ...x });
    s.ouvertes = [...s.ouvertes, n];
    return n;
  };
  if (poste) s.autres.set('/routines/bilan', () => ({ poste }));
  s.autres.set('/sujets/', () => entree());
  s.autres.set('/sujets', ({ corps }) => creer({ titre: corps.titre as string }));
  s.autres.set('/ajouter', () => ({
    echange: echange({ statut: 'ajoute' }),
    sujet: creer({
      titre: 'Devis fictif',
      type: 'devis',
      entreprise: ateliers,
      echeance: '2027-01-22T11:00:00.000Z',
    }),
  }));
  s.autres.set('/echanges', ({ methode }) =>
    methode === 'POST' ? echange() : (reponses.shift() ?? echange()),
  );
  vi.stubGlobal('fetch', vi.fn(s.fetch));
  history.replaceState(null, '', `#/simatis/messages/onglet/inbox${vue ? `?vue=${vue}` : ''}`);
  render(<EcranEssai />);
  return s;
};
const aller = async () => {
  fireEvent.click(await screen.findByRole('link', { name: 'Ajouter une entrée' }));
  return screen.findByRole('region', { name: 'Ajouter une entrée' });
};
const bouton = (nom: string) => screen.getByRole('button', { name: nom });
const champ = () => screen.getByRole<HTMLTextAreaElement>('textbox', { name: /décider ou suivre/ });
const ecrire = (value: string) => fireEvent.change(champ(), { target: { value } });

describe('Inbox : ajouter une entrée', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-06T09:00:00Z') });
    localStorage.clear();
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('« Ajouter tel quel » crée l’entrée sans Claude et l’ouvre', async () => {
    const s = ouvrir();
    await aller();
    fireEvent.click(bouton('Ajouter tel quel'));
    expect(screen.getByRole('alert').textContent).toBe('Écrivez au moins quelques mots.');
    ecrire('Rappeler Camille\nElle attend une date.');
    fireEvent.click(bouton('Ajouter tel quel'));
    await screen.findByRole('region', { name: 'Rappeler Camille' });
    expect(s.vers('/sujets')[0]?.corps).toEqual({
      titre: 'Rappeler Camille',
      resume: 'Rappeler Camille\nElle attend une date.',
    });
    expect(s.vers('/echanges')).toEqual([]);
  });

  it('« Ajouter avec Claude » attend, puis ouvre l’entrée prête à corriger', async () => {
    const s = ouvrir();
    await aller();
    ecrire('Un devis pour les Ateliers Fictifs');
    fireEvent.click(bouton('Ajouter avec Claude'));
    await screen.findByRole('button', { name: 'Ne plus attendre' });
    act(revenir);
    const e = await screen.findByRole('region', { name: 'Devis fictif' });
    expect(s.vers('/echanges')[0]?.corps).toEqual({ texte: 'Un devis pour les Ateliers Fictifs' });
    expect(within(e).getByRole('group', { name: 'Corriger cette entrée' })).toBeTruthy();
    expect(
      await screen.findByText('Ajoutée, rattachée à Ateliers Fictifs, pour le 22 janv.'),
    ).toBeTruthy();
  });

  it('depuis la vue d’un client, le client est repris et peut se retirer', async () => {
    const s = ouvrir('e:e1');
    const a = await aller();
    expect(within(a).getByText('Repris de la vue ouverte')).toBeTruthy();
    ecrire('Préparer la visite');
    fireEvent.click(bouton('Ajouter tel quel'));
    await waitFor(() =>
      expect(s.vers('/sujets')[0]?.corps).toEqual({
        titre: 'Préparer la visite',
        entrepriseId: 'e1',
      }),
    );
    await screen.findByRole('region', { name: 'Préparer la visite' });
    fireEvent.click(screen.getByRole('link', { name: 'Retour à la liste' }));
    await aller();
    fireEvent.click(bouton('Retirer Ateliers Fictifs'));
    ecrire('Une idée');
    fireEvent.click(bouton('Ajouter tel quel'));
    await waitFor(() =>
      expect(s.vers('/sujets').filter((x) => x.url.endsWith('/sujets'))[1]?.corps).toEqual({
        titre: 'Une idée',
      }),
    );
  });

  it('pose la question de Claude, et garde le premier texte pour « tel quel »', async () => {
    const question = echange({
      statut: 'attente_pilote',
      messages: [
        { de: 'pilote', texte: 'Le devis', at: '1' },
        { de: 'claude', texte: 'Pour quel client ?', at: '2' },
      ],
    });
    const s = ouvrir(undefined, [question, pret]);
    await aller();
    ecrire('Le devis');
    fireEvent.click(bouton('Ajouter avec Claude'));
    await screen.findByRole('button', { name: 'Ne plus attendre' });
    act(revenir);
    await screen.findByText('Pour quel client ?');
    fireEvent.change(screen.getByRole('textbox', { name: 'Votre réponse à Claude' }), {
      target: { value: 'Ateliers Fictifs' },
    });
    fireEvent.click(bouton('Répondre à Claude'));
    await waitFor(() =>
      expect(s.vers('/messages')[0]?.corps).toEqual({ texte: 'Ateliers Fictifs' }),
    );
    await screen.findByRole('button', { name: 'Ne plus attendre' });
    act(revenir);
    await screen.findByRole('region', { name: 'Devis fictif' });
  });

  it('l’échec de Claude se dit et le texte reste', async () => {
    ouvrir(undefined, [echange({ statut: 'attente_pilote', erreur: 'Claude n’a pas répondu.' })]);
    await aller();
    ecrire('Le devis');
    fireEvent.click(bouton('Ajouter avec Claude'));
    await screen.findByRole('button', { name: 'Ne plus attendre' });
    act(revenir);
    expect((await screen.findByRole('alert')).textContent).toBe('Claude n’a pas répondu.');
    expect(champ().value).toBe('Le devis');
  });

  it('quitter la page pendant que Claude lit ne perd pas l’entrée', async () => {
    const s = ouvrir();
    await aller();
    ecrire('Un devis');
    fireEvent.click(bouton('Ajouter avec Claude'));
    await screen.findByText('Claude lit votre entrée');
    await screen.findByRole('button', { name: 'Ne plus attendre' });
    // L'OS est fermé, puis rouvert sur la liste.
    cleanup();
    history.replaceState(null, '', '#/simatis/messages/onglet/inbox');
    render(<EcranEssai />);
    await screen.findByRole('link', { name: /Devis fictif/ });
    expect(
      await screen.findByText('Ajoutée, rattachée à Ateliers Fictifs, pour le 22 janv.'),
    ).toBeTruthy();
    // Il était ailleurs : on ne lui ouvre rien d'office.
    expect(location.hash).toBe('#/simatis/messages/onglet/inbox');
    expect(s.vers('/ajouter')).toHaveLength(1);
  });

  it('une lecture ratée ne perd pas l’entrée confiée à Claude', async () => {
    const s = ouvrir();
    await aller();
    ecrire('Un devis pour les Ateliers');
    s.enPanne = true;
    localStorage.setItem(
      'simatis.inbox.ajout.simatis',
      JSON.stringify({ id: 'x1', espace: 'simatis' }),
    );
    cleanup();
    render(<EcranEssai />);
    await waitFor(() => expect(s.vers('/echanges/x1').length).toBeGreaterThan(0));
    await act(() => new Promise((r) => setTimeout(r, 50)));
    s.enPanne = false;
    act(revenir);
    expect(await screen.findByText(/^Ajoutée, rattachée à Ateliers Fictifs/)).toBeTruthy();
    expect(localStorage.getItem('simatis.inbox.ajout.simatis')).toBeNull();
  });

  it('cesse de suivre une demande que le serveur ne connaît plus', async () => {
    const s = serveur([]);
    localStorage.setItem(
      'simatis.inbox.ajout.simatis',
      JSON.stringify({ id: 'x1', espace: 'simatis' }),
    );
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string, init?: RequestInit) =>
        url.includes('/echanges')
          ? Promise.resolve(Response.json({ error: 'Échange introuvable.' }, { status: 404 }))
          : s.fetch(url, init),
      ),
    );
    history.replaceState(null, '', '#/simatis/messages/onglet/inbox');
    render(<EcranEssai />);
    await waitFor(() => expect(localStorage.getItem('simatis.inbox.ajout.simatis')).toBeNull());
  });

  it('Claude arrêté : « tel quel » reste, et l’écran dit pourquoi', async () => {
    ouvrir(undefined, [], { etat: 'eveille', claude: 'deconnecte' });
    const a = await aller();
    expect(await within(a).findByText(/Claude est à l’arrêt/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Ajouter avec Claude' })).toBeNull();
    expect(bouton('Ajouter tel quel').className).toContain('primary');
  });
});
