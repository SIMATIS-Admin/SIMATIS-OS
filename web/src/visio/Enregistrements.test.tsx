// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Enregistrements } from './Enregistrements.js';

let liste: object[];
let candidates: object[];
let appels: { url: string; method: string; body?: string }[];
const ligne = (extra: object) => ({
  id: 's1',
  rdvId: 'os:v1',
  titre: 'V - Atelier Fictif x Simatis',
  debutAt: '2026-10-12T08:00:00.000Z',
  finAt: '2026-10-12T08:30:00.000Z',
  statut: 'transcrit',
  aResume: false,
  ...extra,
});

describe('Enregistrements du cockpit', () => {
  beforeEach(() => {
    liste = [];
    candidates = [];
    appels = [];
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string, init?: { method?: string; body?: string }) => {
        const method = init?.method ?? 'GET';
        appels.push({ url, method, body: init?.body });
        if (method === 'DELETE' || url.endsWith('/vu')) {
          return Promise.resolve(new Response(null, { status: 204 }));
        }
        if (url.endsWith('/candidates')) {
          return Promise.resolve(new Response(JSON.stringify(candidates)));
        }
        if (method === 'POST' && url.endsWith('/rendez-vous')) {
          return Promise.resolve(new Response(JSON.stringify({ id: 'os:cree' })));
        }
        return Promise.resolve(new Response(JSON.stringify(liste)));
      }),
    );
    vi.stubGlobal(
      'confirm',
      vi.fn(() => true),
    );
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('n’occupe qu’une barre discrète tant que la fenêtre est fermée', async () => {
    liste = [ligne({})];
    render(<Enregistrements slug="simatis" />);
    expect(await screen.findByRole('button', { name: 'Ouvrir' })).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('ouvre une fenêtre avec le bouton Enregistrer et la liste', async () => {
    liste = [
      ligne({ id: 'a', statut: 'en_cours', finAt: null }),
      ligne({ id: 'b', titre: 'Enregistrement du 12/10/2026 à 10h00', aResume: true }),
    ];
    const lancer = vi.fn();
    render(<Enregistrements slug="simatis" onEnregistrer={lancer} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Ouvrir' }));
    const fenetre = await screen.findByRole('dialog', { name: 'Enregistrements' });
    expect(await within(fenetre).findByText('En cours')).toBeTruthy();
    expect(within(fenetre).getByText('Résumé prêt')).toBeTruthy();
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Enregistrer' }));
    expect(lancer).toHaveBeenCalledOnce();
  });

  it('dit quand il n’y a encore aucun enregistrement', async () => {
    render(<Enregistrements slug="simatis" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Ouvrir' }));
    expect(await screen.findByText(/Aucun enregistrement pour l’instant/)).toBeTruthy();
  });

  it('supprime un enregistrement depuis la liste après confirmation', async () => {
    liste = [ligne({ id: 'x1' })];
    render(<Enregistrements slug="simatis" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Ouvrir' }));
    const fenetre = await screen.findByRole('dialog');
    fireEvent.click(await within(fenetre).findByRole('button', { name: 'Supprimer' }));
    await waitFor(() =>
      expect(
        appels.some((c) => c.method === 'DELETE' && c.url.endsWith('/visio/sessions/x1')),
      ).toBe(true),
    );
  });

  it('propose le lien vers la fiche du rendez-vous', async () => {
    liste = [ligne({})];
    render(<Enregistrements slug="simatis" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Ouvrir' }));
    const lien = await screen.findByRole('link', { name: 'Ouvrir la fiche' });
    expect(lien.getAttribute('href')).toBe('#/simatis/fiche/rdv/os%3Av1');
  });

  it('suggère la réunion probable et fusionne d’un clic, après confirmation', async () => {
    liste = [
      ligne({
        id: 'libre1',
        titre: 'Enregistrement du 12/10/2026 à 10h00',
        suggestion: { rdvId: 'g-9', titre: 'V - Réunion Fictive', debut: '2026-10-12T08:00:00Z' },
      }),
    ];
    render(<Enregistrements slug="simatis" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Ouvrir' }));
    const fenetre = await screen.findByRole('dialog');
    expect(await within(fenetre).findByText('V - Réunion Fictive')).toBeTruthy();
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Fusionner' }));
    await waitFor(() =>
      expect(
        appels.some((c) => c.method === 'POST' && c.url.endsWith('/visio/sessions/libre1/fusion')),
      ).toBe(true),
    );
  });

  it('ne propose pas de fusion sans suggestion', async () => {
    liste = [ligne({})];
    render(<Enregistrements slug="simatis" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Ouvrir' }));
    await screen.findByRole('dialog');
    expect(screen.queryByRole('button', { name: 'Fusionner' })).toBeNull();
  });

  it('ne montre que ce qui est à revoir, le reste dans une archive discrète', async () => {
    liste = [
      ligne({ id: 'r1', titre: 'Enregistrement libre fictif', libre: true, aRevoir: true }),
      ligne({ id: 'a1', titre: 'V - Visio Fictive reliée', aRevoir: false }),
    ];
    render(<Enregistrements slug="simatis" />);
    const bandeau = await screen.findByRole('region', { name: 'Enregistrements' });
    await waitFor(() => expect(bandeau.textContent).toContain('1 à revoir'));
    fireEvent.click(within(bandeau).getByRole('button', { name: 'Ouvrir' }));
    const fenetre = await screen.findByRole('dialog');
    expect(within(fenetre).getByText('Enregistrement libre fictif')).toBeTruthy();
    expect(within(fenetre).queryByText('V - Visio Fictive reliée')).toBeNull();
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Archive (1)' }));
    expect(within(fenetre).getByText('V - Visio Fictive reliée')).toBeTruthy();
  });

  it('dit qu’il n’y a rien à revoir quand tout est archivé', async () => {
    liste = [ligne({ aRevoir: false })];
    render(<Enregistrements slug="simatis" />);
    const bandeau = await screen.findByRole('region', { name: 'Enregistrements' });
    await waitFor(() => expect(bandeau.textContent).toContain('Rien à revoir'));
    fireEvent.click(within(bandeau).getByRole('button', { name: 'Ouvrir' }));
    const fenetre = await screen.findByRole('dialog');
    expect(within(fenetre).getByText('Rien à revoir')).toBeTruthy();
  });

  it('range un enregistrement vu dans l’archive', async () => {
    liste = [ligne({ id: 'v1', libre: true, aRevoir: true })];
    render(<Enregistrements slug="simatis" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Ouvrir' }));
    const fenetre = await screen.findByRole('dialog');
    fireEvent.click(await within(fenetre).findByRole('button', { name: 'Vu' }));
    await waitFor(() =>
      expect(
        appels.some((c) => c.method === 'POST' && c.url.endsWith('/visio/sessions/v1/vu')),
      ).toBe(true),
    );
  });

  it('relie un enregistrement libre à la visio choisie dans l’agenda, la plus proche d’abord', async () => {
    liste = [ligne({ id: 'l1', libre: true, aRevoir: true })];
    candidates = [
      {
        rdvId: 'g-1',
        titre: 'V - Visio Fictive proche',
        debut: '2026-10-12T08:00:00Z',
        aCompteRendu: false,
      },
      {
        rdvId: 'g-2',
        titre: 'V - Visio Fictive la veille',
        debut: '2026-10-11T08:00:00Z',
        aCompteRendu: true,
      },
    ];
    render(<Enregistrements slug="simatis" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Ouvrir' }));
    const fenetre = await screen.findByRole('dialog');
    fireEvent.click(await within(fenetre).findByRole('button', { name: 'Relier à une visio' }));
    const choix = await within(fenetre).findByRole<HTMLSelectElement>('combobox');
    await waitFor(() => expect(choix.value).toBe('g-1'));
    fireEvent.change(choix, { target: { value: 'g-2' } });
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Fusionner' }));
    await waitFor(() => {
      const fusion = appels.find((c) => c.url.endsWith('/visio/sessions/l1/fusion'));
      expect(fusion?.body).toBe(JSON.stringify({ rdvId: 'g-2' }));
    });
  });

  it('crée la visio absente de l’agenda puis y fusionne l’enregistrement', async () => {
    liste = [ligne({ id: 'l2', libre: true, aRevoir: true })];
    render(<Enregistrements slug="simatis" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Ouvrir' }));
    const fenetre = await screen.findByRole('dialog');
    fireEvent.click(await within(fenetre).findByRole('button', { name: 'Relier à une visio' }));
    expect(await within(fenetre).findByText(/Aucune visio de l’agenda/)).toBeTruthy();
    fireEvent.change(within(fenetre).getByLabelText('Titre de la visio'), {
      target: { value: 'V - Visio Fictive' },
    });
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Créer et fusionner' }));
    await waitFor(() => {
      const fusion = appels.find((c) => c.url.endsWith('/visio/sessions/l2/fusion'));
      expect(fusion?.body).toBe(JSON.stringify({ rdvId: 'os:cree' }));
    });
  });

  it('ne propose pas de relier un enregistrement déjà relié à l’agenda', async () => {
    liste = [ligne({ aRevoir: true })];
    render(<Enregistrements slug="simatis" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Ouvrir' }));
    await screen.findByRole('dialog');
    expect(screen.queryByRole('button', { name: 'Relier à une visio' })).toBeNull();
  });
});
