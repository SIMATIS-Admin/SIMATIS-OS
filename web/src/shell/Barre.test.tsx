// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LigneMail } from '../messages.js';
import { boiteCopiee, ligneMail } from '../pages/messages/essais.js';
import { retenirCopie } from '../pages/messages/copie.js';
import { Barre } from './Barre.js';

type Call = { url: string; method: string; body: unknown };
let calls: Call[] = [];
let droit = false;
let echecs: string[] = [];
let rechercheSimatisOk = true;
let boite: object = { etat: 'a_copier', adresse: null };
let mails: LigneMail[] = [];

function fakeFetch(url: string, init?: { method?: string; body?: string }) {
  const method = init?.method ?? 'GET';
  calls.push({ url, method, body: init?.body ? (JSON.parse(init.body) as unknown) : undefined });
  const json = (body: unknown) => Promise.resolve(new Response(JSON.stringify(body)));
  if (url.includes('/pipeline/montant-propose')) return json({ montant: 4000 });
  if (url.endsWith('/transfert/droit')) return json({ autorise: droit });
  if (url === '/api/instances')
    return json([
      { slug: 'simatis', nom: 'SIMATIS', type: 'propre', phase: null },
      { slug: 'mandat-a', nom: 'Mandat A', type: 'mandat', phase: 'en_cours' },
      { slug: 'mandat-b', nom: 'Mandat B', type: 'mandat', phase: 'en_cours' },
    ]);
  if (method === 'POST' && url.endsWith('/transfert'))
    return json({ deplaces: 0, copies: 1, racine: { type: 'contact', id: 'c9', instance: 'x' } });
  if (url.endsWith('/transfert/apercu')) {
    const noeud = {
      type: 'contact',
      id: 'c7',
      libelle: 'Paul Dupont',
      mode: 'copie',
      obligatoire: true,
    };
    return json({
      racine: noeud,
      noeuds: [noeud],
      liensRetires: [],
      avertissements: [],
      copieExistante: null,
    });
  }
  if (url.endsWith('/mails/etat')) return json(boite);
  if (url.includes('/mails?'))
    return json({ revenues: [], aRepondre: [], lignes: mails, suite: null });
  if (url.includes('portee=mandats'))
    return json({
      echecs,
      mandats: [
        {
          instance: { slug: 'mandat-a', nom: 'Mandat A', couleur: null },
          affaires: [],
          personnes: [{ id: 'c7', nom: 'Paul Dupont', entreprise: null }],
          organisations: [],
        },
      ],
    });
  if (url.includes('/recherche?q=') && !rechercheSimatisOk)
    return Promise.resolve(new Response('{}', { status: 500 }));
  if (url.includes('/recherche?q='))
    return json({
      affaires: [{ id: 'o1', titre: 'Structuration', entreprise: 'Fonderie Vallière', clos: null }],
      personnes: [{ id: 'c1', nom: 'Agathe Vallière', entreprise: 'Fonderie Vallière' }],
      organisations: [{ id: 'e1', nom: 'Fonderie Vallière', ville: 'Rumilly' }],
    });
  if (url.endsWith('/pipeline'))
    return json({ etapes: [{ id: 'qualification', label: 'Qualification' }], opportunites: [] });
  if (method === 'POST' && url.endsWith('/opportunites')) return json({ id: 'o9' });
  return json([]);
}

describe('Barre (recherche globale et ajout rapide)', () => {
  beforeEach(() => {
    calls = [];
    droit = false;
    echecs = [];
    rechercheSimatisOk = true;
    boite = { etat: 'a_copier', adresse: null };
    mails = [];
    retenirCopie('simatis', null);
    location.hash = '';
    vi.stubGlobal('fetch', vi.fn(fakeFetch));
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('searches deals, people and organisations, and opens the chosen one', async () => {
    render(<Barre slug="simatis" />);
    fireEvent.change(screen.getByLabelText('Recherche globale'), { target: { value: 'vall' } });
    const resultats = await screen.findByRole('listbox');
    expect(within(resultats).getByText('Affaires')).toBeTruthy();
    expect(within(resultats).getByText('Contacts')).toBeTruthy();
    expect(within(resultats).getByText('Organisations')).toBeTruthy();
    expect(calls.at(-1)?.url).toBe('/api/i/simatis/recherche?q=vall');
    fireEvent.click(within(resultats).getByRole('option', { name: /Agathe Vallière/ }));
    expect(location.hash).toBe('#/simatis/fiche/contact/c1');
  });

  it('opens the first result with Enter', async () => {
    render(<Barre slug="simatis" />);
    const champ = screen.getByLabelText('Recherche globale');
    fireEvent.change(champ, { target: { value: 'vall' } });
    await screen.findByRole('listbox');
    fireEvent.keyDown(champ, { key: 'Enter' });
    expect(location.hash).toBe('#/simatis/fiche/affaire/o1');
  });

  it('adds a deal from the quick-add menu, in the first stage', async () => {
    render(<Barre slug="simatis" />);
    fireEvent.click(screen.getByRole('button', { name: 'Ajout rapide' }));
    expect(screen.getByRole('menuitem', { name: 'Contact' })).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: 'Organisation' })).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: 'Activité' })).toBeTruthy();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Affaire' }));
    const modal = await screen.findByRole('dialog', { name: 'Nouvelle affaire' });
    fireEvent.change(within(modal).getByLabelText('Titre'), { target: { value: 'Audit' } });
    // Le montant proposé par l'OS est déjà dans le champ ; sans lui, « Créer » reste fermé.
    await waitFor(() =>
      expect(within(modal).getByLabelText<HTMLInputElement>('Valeur (€)').value).toBe('4000'),
    );
    fireEvent.click(within(modal).getByRole('button', { name: 'Créer' }));
    await waitFor(() => expect(calls.some((c) => c.method === 'POST')).toBe(true));
    expect(calls.find((c) => c.method === 'POST')).toMatchObject({
      url: '/api/i/simatis/opportunites',
      body: { titre: 'Audit', etape: 'qualification', montant: 4000 },
    });
    await waitFor(() => expect(location.hash).toBe('#/simatis/fiche/affaire/o9'));
  });

  it('opens the new organisation window from the menu', async () => {
    render(<Barre slug="simatis" />);
    fireEvent.click(screen.getByRole('button', { name: 'Ajout rapide' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Organisation' }));
    expect(await screen.findByRole('dialog', { name: 'Nouvelle entreprise' })).toBeTruthy();
  });

  describe('dans les mails', () => {
    const champ = () => screen.getByLabelText<HTMLInputElement>('Recherche globale');
    const chercher = async (mot = 'vall') => {
      fireEvent.change(champ(), { target: { value: mot } });
      return screen.findByRole('listbox');
    };
    const groupes = () => screen.getAllByRole('heading', { level: 4 }).map((h) => h.textContent);
    const appelsMails = () => calls.filter((c) => c.url.includes('/mails'));
    const cinq = ['m1', 'm2', 'm3', 'm4', 'm5'].map((id) =>
      ligneMail(id, { boite: id === 'm2' ? 'mandat-a' : 'simatis' }),
    );

    it('dans Messages, quatre mails passent devant les fiches', async () => {
      boite = boiteCopiee();
      mails = cinq;
      render(
        <Barre slug="simatis" mails enMessages boites={[{ slug: 'mandat-a', nom: 'Mandat A' }]} />,
      );
      const r = within(await chercher());
      // Un mail venu de la boîte d'un client le dit.
      const client = await r.findByRole('option', { name: /Objet m2/ });
      expect(client.textContent).toContain('boîte Mandat A');
      const premier = await r.findByRole('option', { name: /Objet m1/ });
      expect(premier.textContent).toContain('Paul Fictif');
      expect(premier.textContent).not.toContain('boîte');
      expect(r.queryByText('Objet m5')).toBeNull();
      expect(groupes()).toEqual(['Mails', 'Affaires', 'Contacts', 'Organisations']);
      fireEvent.click(premier);
      expect(location.hash).toBe('#/simatis/messages/mail/m1');
      expect(screen.queryByRole('listbox')).toBeNull();
    });

    it('ailleurs, les mails viennent après les fiches', async () => {
      boite = boiteCopiee();
      mails = cinq;
      render(<Barre slug="simatis" mails />);
      await within(await chercher()).findByText('Objet m1');
      expect(groupes()).toEqual(['Affaires', 'Contacts', 'Organisations', 'Mails']);
      fireEvent.keyDown(champ(), { key: 'Enter' });
      expect(location.hash).toBe('#/simatis/fiche/affaire/o1');
    });

    it('mène à tous les mails qui parlent du mot, même avec des signes', async () => {
      boite = boiteCopiee();
      mails = cinq;
      render(<Barre slug="simatis" mails enMessages />);
      const r = within(await chercher('devis & plan #2'));
      fireEvent.click(
        await r.findByRole('option', {
          name: 'Tous les mails qui parlent de « devis & plan #2 »',
        }),
      );
      const [chemin, params] = location.hash.split('?');
      expect(chemin).toBe('#/simatis/messages/onglet/mails');
      expect(new URLSearchParams(params).get('q')).toBe('devis & plan #2');
      expect(params).not.toContain('#');
    });

    it('dans Messages, Entrée cherche dans tous les mails', async () => {
      boite = boiteCopiee();
      render(<Barre slug="simatis" mails enMessages />);
      await chercher();
      await waitFor(() => expect(calls.some((c) => c.url.includes('/mails?'))).toBe(true));
      champ().focus();
      fireEvent.keyDown(champ(), { key: 'Enter' });
      expect(location.hash).toBe('#/simatis/messages/onglet/mails?q=vall');
      // Le clavier passe aux résultats.
      expect(document.activeElement).toBe(document.body);
    });

    it('n’interroge pas une boîte qui n’est pas copiée', async () => {
      render(<Barre slug="simatis" mails enMessages />);
      await chercher();
      await waitFor(() => expect(appelsMails()).toHaveLength(1));
      await chercher('vallière');
      await waitFor(() =>
        expect(calls.filter((c) => c.url.includes('/recherche?'))).toHaveLength(2),
      );
      expect(appelsMails().map((c) => c.url)).toEqual(['/api/i/simatis/mails/etat']);
      expect(groupes()).toEqual(['Affaires', 'Contacts', 'Organisations']);
      fireEvent.keyDown(champ(), { key: 'Enter' });
      expect(location.hash).toBe('#/simatis/fiche/affaire/o1');
    });

    it('dans un mandat, ne demande rien aux mails', async () => {
      render(<Barre slug="simatis" enMessages />);
      await chercher();
      expect(appelsMails()).toEqual([]);
    });

    it('la barre oblique amène dans la recherche, Échap en sort', () => {
      render(<Barre slug="simatis" mails enMessages />);
      expect(champ().placeholder).toBe('Rechercher un mail, une personne, une affaire…');
      fireEvent.keyDown(document.body, { key: '/', shiftKey: true });
      expect(document.activeElement).toBe(champ());
      expect(fireEvent.keyDown(champ(), { key: '/', shiftKey: true })).toBe(true);
      fireEvent.keyDown(champ(), { key: 'Escape' });
      expect(document.activeElement).toBe(document.body);
    });

    it('hors de Messages, la barre oblique ne fait rien', () => {
      render(<Barre slug="simatis" mails />);
      fireEvent.keyDown(document.body, { key: '/' });
      expect(document.activeElement).toBe(document.body);
    });
  });

  describe('dans les mandats', () => {
    const chercher = async () => {
      fireEvent.change(screen.getByLabelText('Recherche globale'), { target: { value: 'dupont' } });
      return screen.findByRole('listbox');
    };

    it('n’offre pas la case sans le droit de transférer', async () => {
      render(<Barre slug="simatis" />);
      await chercher();
      expect(screen.queryByLabelText('Inclure les mandats')).toBeNull();
    });

    it('offre la case, décochée : aucune requête vers les mandats', async () => {
      droit = true;
      render(<Barre slug="simatis" />);
      await chercher();
      const case_ = await screen.findByLabelText('Inclure les mandats');
      expect((case_ as HTMLInputElement).checked).toBe(false);
      expect(calls.some((c) => c.url.includes('portee=mandats'))).toBe(false);
    });

    it('cochée, groupe les résultats par mandat avec leur pastille', async () => {
      droit = true;
      render(<Barre slug="simatis" />);
      const liste = await chercher();
      fireEvent.click(await screen.findByLabelText('Inclure les mandats'));
      expect(await within(liste).findByRole('option', { name: /Paul Dupont/ })).toBeTruthy();
      expect(await within(liste).findByRole('button', { name: 'Mandat A' })).toBeTruthy();
      expect(calls.map((c) => c.url)).toContain('/api/i/simatis/recherche?q=dupont&portee=mandats');
    });

    it('ouvre la fiche dans le mandat au clic sur le résultat', async () => {
      droit = true;
      render(<Barre slug="simatis" />);
      const liste = await chercher();
      fireEvent.click(await screen.findByLabelText('Inclure les mandats'));
      fireEvent.click(await within(liste).findByRole('option', { name: /Paul Dupont/ }));
      expect(location.hash).toBe('#/mandat-a/fiche/contact/c7');
    });

    it('la pastille ouvre le transfert depuis le mandat, sans ouvrir la fiche ni fermer la liste', async () => {
      droit = true;
      render(<Barre slug="simatis" />);
      const liste = await chercher();
      fireEvent.click(await screen.findByLabelText('Inclure les mandats'));
      fireEvent.click(await within(liste).findByRole('button', { name: 'Mandat A' }));
      fireEvent.click(await screen.findByRole('menuitem', { name: 'Mandat B' }));
      await screen.findByRole('dialog');
      const apercu = calls.find((c) => c.url.endsWith('/transfert/apercu'));
      expect(apercu?.body).toMatchObject({
        type: 'contact',
        id: 'c7',
        instanceOrigine: 'mandat-a',
        instanceCible: 'mandat-b',
      });
      expect(location.hash).toBe('');
      expect(screen.getByRole('listbox')).toBeTruthy();
    });

    it('relance la recherche après un transfert', async () => {
      droit = true;
      render(<Barre slug="simatis" />);
      const liste = await chercher();
      fireEvent.click(await screen.findByLabelText('Inclure les mandats'));
      fireEvent.click(await within(liste).findByRole('button', { name: 'Mandat A' }));
      fireEvent.click(await screen.findByRole('menuitem', { name: 'Mandat B' }));
      await screen.findByRole('dialog');
      const avant = calls.filter((c) => c.url.includes('portee=mandats')).length;
      fireEvent.click(await screen.findByRole('button', { name: 'Confirmer' }));
      await waitFor(() =>
        expect(calls.filter((c) => c.url.includes('portee=mandats')).length).toBeGreaterThan(avant),
      );
    });

    it('ne recharge ni le droit ni les instances pour chaque ligne de résultat', async () => {
      droit = true;
      render(<Barre slug="simatis" />);
      const liste = await chercher();
      fireEvent.click(await screen.findByLabelText('Inclure les mandats'));
      await within(liste).findByRole('button', { name: 'Mandat A' });
      expect(calls.filter((c) => c.url.endsWith('/transfert/droit'))).toHaveLength(1);
      expect(calls.some((c) => c.url === '/api/instances')).toBe(false);
    });

    it('signale les mandats qui n’ont pas pu être lus', async () => {
      droit = true;
      echecs = ['Mandat B'];
      render(<Barre slug="simatis" />);
      await chercher();
      fireEvent.click(await screen.findByLabelText('Inclure les mandats'));
      expect(await screen.findByText(/Mandat B/, { selector: '.barre-echecs' })).toBeTruthy();
    });

    it('garde la liste et les mandats quand la recherche de SIMATIS échoue', async () => {
      droit = true;
      rechercheSimatisOk = false;
      render(<Barre slug="simatis" />);
      fireEvent.change(screen.getByLabelText('Recherche globale'), { target: { value: 'dupont' } });
      fireEvent.click(await screen.findByLabelText('Inclure les mandats'));
      expect(await screen.findByRole('option', { name: /Paul Dupont/ })).toBeTruthy();
    });

    it('retire aussitôt les résultats périmés des mandats quand le texte change', async () => {
      droit = true;
      render(<Barre slug="simatis" />);
      const liste = await chercher();
      fireEvent.click(await screen.findByLabelText('Inclure les mandats'));
      await within(liste).findByRole('option', { name: /Paul Dupont/ });
      fireEvent.change(screen.getByLabelText('Recherche globale'), { target: { value: 'martin' } });
      expect(screen.queryByRole('option', { name: /Paul Dupont/ })).toBeNull();
    });
  });
});
