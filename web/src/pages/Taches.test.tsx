// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Taches } from './Taches.js';

type Call = { url: string; method: string; body: unknown };
let calls: Call[] = [];
let hubspot = true;
let patchReponse: unknown = null;
let ensuite = true;
let plusieurs = false;
let oppClose: 'gagne' | 'perdu' | null = null;

const tache = (id: string, titre: string, extra: Record<string, unknown> = {}) => ({
  id,
  titre,
  notes: null,
  canal: 'tache',
  type: 'tache',
  avecHeure: false,
  dureeMinutes: null,
  occupe: false,
  echeance: null,
  fait: false,
  origine: 'os',
  contact: null,
  opportunite: null,
  ...extra,
});

const semaine = () => ({
  taches: [
    tache('t1', 'Appeler Romain Arpin', {
      canal: 'appel',
      type: 'appel',
      origine: 'hubspot',
      echeance: '2026-10-13T08:00:00.000Z',
      contact: { id: 'c1', nom: 'Romain Arpin' },
      opportunite: { id: 'o1', titre: 'Affaire Arpin', clos: oppClose },
    }),
    tache('t2', 'Envoyer la plaquette', {
      canal: 'email',
      type: 'email',
      echeance: '2026-10-14T09:00:00.000Z',
    }),
    tache('t3', 'Préparer le devis', { echeance: '2026-10-12T09:00:00.000Z', fait: true }),
    tache('t6', 'Point mensuel', {
      type: 'reunion',
      echeance: '2026-10-15T13:00:00.000Z',
      avecHeure: true,
      dureeMinutes: 60,
    }),
  ],
  enRetard: [
    tache('t4', 'Relancer Fonderie', {
      echeance: '2026-10-08T08:00:00.000Z',
      notes: 'Pourquoi : revue dans 14 jours, délai habituel de relance, sans réponse à ce jour.',
    }),
  ],
  sansEcheance: [tache('t5', 'Trier les cartes de visite')],
  rdv: [
    {
      id: 'g1',
      debut: '2026-10-15T12:00:00.000Z',
      fin: '2026-10-15T13:00:00.000Z',
      titre: 'Déjeuner Fonderie',
      lieu: 'Lyon',
      journee: false,
      agenda: 'primary',
      couleur: null,
      statut: 'ignore',
    },
    {
      id: 'g3',
      debut: '2026-10-16T07:00:00.000Z',
      fin: '2026-10-16T15:00:00.000Z',
      titre: 'Bureau réservé',
      lieu: null,
      journee: false,
      agenda: 'primary',
      couleur: null,
    },
    {
      id: 'g2',
      debut: '2026-10-16T00:00:00.000Z',
      fin: '2026-10-17T00:00:00.000Z',
      titre: 'Salon fictif',
      lieu: null,
      journee: true,
      agenda: 'primary',
      couleur: '#039be5',
    },
  ],
  rdvEtat: 'ok',
  hubspot,
  ecrit: true,
  instances: plusieurs
    ? [
        { slug: 'simatis', nom: 'SIMATIS', couleur: null },
        { slug: 'mandat-a', nom: 'Mandat A', couleur: null },
      ]
    : [{ slug: 'simatis', nom: 'SIMATIS', couleur: null }],
});

function fakeFetch(url: string, init?: { method?: string; body?: string }) {
  const method = init?.method ?? 'GET';
  calls.push({ url, method, body: init?.body ? (JSON.parse(init.body) as unknown) : undefined });
  const json = (body: unknown) => Promise.resolve(new Response(JSON.stringify(body)));
  if (url === '/api/preferences') return json({ favoris: [], options: { ensuite } });
  if (url.includes('/contacts?q=')) return json([{ id: 'c1', nom: 'Romain Arpin' }]);
  if (url.includes('/entreprises?q=')) return json([{ id: 'e1', nom: 'Fonderie fictive' }]);
  if (url.includes('/opportunites/recherche?q='))
    return json([{ id: 'o1', titre: 'Structuration', entreprise: 'Fonderie', clos: null }]);
  if (url === '/api/preferences/options') return json({ options: { ensuite: false } });
  if (method === 'PATCH') return json(patchReponse ?? tache('t1', 'Appeler Romain Arpin'));
  if (method === 'POST') return json(tache('t9', 'Nouvelle'));
  return json(semaine());
}

const titres = () => [...document.querySelectorAll('td.tb-nom b')].map((b) => b.textContent ?? '');

async function liste() {
  render(<Taches slug="simatis" />);
  await screen.findByText('Appeler Romain Arpin');
}

describe('Tâches screen', () => {
  beforeEach(() => {
    localStorage.clear();
    calls = [];
    hubspot = true;
    patchReponse = null;
    ensuite = true;
    plusieurs = false;
    oppClose = null;
    vi.stubGlobal('fetch', vi.fn(fakeFetch));
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('lists open tasks by due date, undated last, with type and origin badges', async () => {
    await liste();
    expect(calls[0]?.url).toMatch(/^\/api\/i\/simatis\/taches\?du=\d{4}-\d{2}-\d{2}&au=/);
    expect(titres()).toEqual([
      'Relancer Fonderie',
      'Appeler Romain Arpin',
      'Envoyer la plaquette',
      'Point mensuel',
      'Trier les cartes de visite',
    ]);
    expect(screen.getByText(/^Pourquoi : revue dans 14 jours/)).toBeTruthy();
    const ligne = screen.getByText('Appeler Romain Arpin').closest('tr') as HTMLElement;
    expect(within(ligne).getByText('Appel')).toBeTruthy();
    expect(within(ligne).getByText('HubSpot')).toBeTruthy();
    expect(within(ligne).getByText('Romain Arpin')).toBeTruthy();
    for (const col of ['Affaire', 'Contact', 'Organisation', 'Échéance']) {
      expect(screen.getByRole('button', { name: `Trier par ${col}` })).toBeTruthy();
    }
  });

  it('filters by type and shows done tasks on demand', async () => {
    await liste();
    fireEvent.click(screen.getByRole('button', { name: 'Email' }));
    expect(titres()).toEqual(['Envoyer la plaquette']);
    fireEvent.click(screen.getByRole('button', { name: 'Appel' }));
    expect(titres()).toEqual(['Appeler Romain Arpin', 'Envoyer la plaquette']);
    fireEvent.click(screen.getByRole('button', { name: 'Tous' }));
    fireEvent.click(screen.getByRole('button', { name: 'Faites' }));
    expect(titres()).toEqual(['Préparer le devis']);
  });

  it('loads another period for the list, independently of the week', async () => {
    await liste();
    fireEvent.click(screen.getByRole('button', { name: 'Demain' }));
    await waitFor(() => {
      const u = new URL(calls.at(-1)?.url ?? '', 'http://x');
      expect(u.searchParams.get('du')).toBe(u.searchParams.get('au'));
    });
    fireEvent.click(screen.getByRole('button', { name: 'En retard' }));
    await waitFor(() => expect(titres()).toEqual(['Relancer Fonderie']));
    fireEvent.click(screen.getByRole('button', { name: 'Plage' }));
    fireEvent.change(screen.getByLabelText('Du'), { target: { value: '2026-11-02' } });
    fireEvent.change(screen.getByLabelText('Au'), { target: { value: '2026-11-20' } });
    await waitFor(() => expect(calls.at(-1)?.url).toContain('du=2026-11-02&au=2026-11-20'));
  });

  it('marks a task done from its checkbox', async () => {
    await liste();
    fireEvent.click(screen.getByLabelText('Marquer faite : Appeler Romain Arpin'));
    await waitFor(() => expect(calls.some((c) => c.method === 'PATCH')).toBe(true));
    expect(calls.find((c) => c.method === 'PATCH')).toMatchObject({
      url: '/api/i/simatis/taches/t1',
      body: { fait: true },
    });
  });

  it("filters Mon activité's tasks by instance, and acts on a task through its own instance", async () => {
    plusieurs = true;
    const base = semaine;
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string, init?: { method?: string; body?: string }) => {
        if (!url.includes('/taches?')) return fakeFetch(url, init);
        const s = base();
        const de = (slug: string, nom: string) => ({ slug, nom, couleur: null });
        const marque = <T extends { id: string }>(liste: T[]) =>
          liste.map((t) => ({
            ...t,
            instance: t.id === 't1' ? de('mandat-a', 'Mandat A') : de('simatis', 'SIMATIS'),
          }));
        const corps = {
          ...s,
          taches: marque(s.taches),
          enRetard: marque(s.enRetard),
          sansEcheance: marque(s.sansEcheance),
        };
        return Promise.resolve(new Response(JSON.stringify(corps)));
      }),
    );
    await liste();
    expect(titres()).toContain('Appeler Romain Arpin');
    fireEvent.click(screen.getByLabelText('Marquer faite : Appeler Romain Arpin'));
    await waitFor(() => expect(calls.some((c) => c.method === 'PATCH')).toBe(true));
    expect(calls.find((c) => c.method === 'PATCH')?.url).toBe('/api/i/mandat-a/taches/t1');
    fireEvent.click(screen.getByLabelText('Mandat A'));
    expect(titres()).not.toContain('Appeler Romain Arpin');
    expect(titres()).toContain('Envoyer la plaquette');
    expect(JSON.parse(localStorage.getItem('agenda.instances-masquees') ?? '[]')).toEqual([
      'mandat-a',
    ]);
    fireEvent.click(screen.getByLabelText('Mandat A'));
    expect(titres()).toContain('Appeler Romain Arpin');
  });

  it('keeps an unticked instance hidden on the next visit, while the others stay shown', async () => {
    plusieurs = true;
    localStorage.setItem('agenda.instances-masquees', JSON.stringify(['mandat-a']));
    const base = semaine;
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string, init?: { method?: string; body?: string }) => {
        if (!url.includes('/taches?')) return fakeFetch(url, init);
        const s = base();
        const marque = <T extends { id: string }>(liste: T[]) =>
          liste.map((t) => ({
            ...t,
            instance:
              t.id === 't1'
                ? { slug: 'mandat-a', nom: 'Mandat A', couleur: null }
                : { slug: 'simatis', nom: 'SIMATIS', couleur: null },
          }));
        return Promise.resolve(
          new Response(
            JSON.stringify({
              ...s,
              taches: marque(s.taches),
              enRetard: marque(s.enRetard),
              sansEcheance: marque(s.sansEcheance),
            }),
          ),
        );
      }),
    );
    render(<Taches slug="simatis" />);
    await screen.findByText('Envoyer la plaquette');
    expect(titres()).not.toContain('Appeler Romain Arpin');
    expect(screen.getByLabelText<HTMLInputElement>('Mandat A').checked).toBe(false);
    expect(screen.getByLabelText<HTMLInputElement>('SIMATIS').checked).toBe(true);
  });

  it('shows no instance filter when there is a single instance', async () => {
    await liste();
    expect(screen.queryByLabelText('Instances affichées')).toBeNull();
  });

  it('creates an OS task by default, and a HubSpot one when the box is checked', async () => {
    await liste();
    fireEvent.click(screen.getByRole('button', { name: 'Nouvelle tâche' }));
    const box = screen.getByLabelText<HTMLInputElement>('Créer aussi dans HubSpot');
    expect(box.checked).toBe(false);
    fireEvent.change(screen.getByLabelText('Intitulé'), { target: { value: 'Appeler Lumibat' } });
    fireEvent.click(screen.getByRole('button', { name: 'Créer' }));
    await waitFor(() => expect(calls.some((c) => c.method === 'POST')).toBe(true));
    expect(calls.find((c) => c.method === 'POST')).toMatchObject({
      url: '/api/i/simatis/taches',
      body: { titre: 'Appeler Lumibat', hubspot: false },
    });

    calls = [];
    fireEvent.click(await screen.findByRole('button', { name: 'Nouvelle tâche' }));
    fireEvent.change(screen.getByLabelText('Intitulé'), { target: { value: 'Envoyer le devis' } });
    fireEvent.click(screen.getByLabelText('Créer aussi dans HubSpot'));
    fireEvent.click(screen.getByRole('button', { name: 'Créer' }));
    await waitFor(() => expect(calls.some((c) => c.method === 'POST')).toBe(true));
    expect(calls.find((c) => c.method === 'POST')?.body).toMatchObject({ hubspot: true });
  });

  it('hides the HubSpot box when the instance has no HubSpot', async () => {
    hubspot = false;
    await liste();
    fireEvent.click(screen.getByRole('button', { name: 'Nouvelle tâche' }));
    expect(screen.queryByLabelText('Créer aussi dans HubSpot')).toBeNull();
  });

  it('edits a task and says when HubSpot was only simulated', async () => {
    patchReponse = { simulation: true, message: 'Simulation : rien n’a été écrit dans HubSpot.' };
    await liste();
    fireEvent.click(screen.getByText('Appeler Romain Arpin'));
    const titre = screen.getByLabelText<HTMLInputElement>('Intitulé');
    expect(titre.value).toBe('Appeler Romain Arpin');
    fireEvent.change(titre, { target: { value: 'Appeler Romain lundi' } });
    fireEvent.change(screen.getByLabelText('Notes'), { target: { value: 'Avant 10 h' } });
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
    expect(await screen.findByText(/Simulation : rien n’a été écrit dans HubSpot/)).toBeTruthy();
    expect(calls.find((c) => c.method === 'PATCH')?.body).toMatchObject({
      titre: 'Appeler Romain lundi',
      notes: 'Avant 10 h',
    });
  });

  it('changes the deal of an existing task, and sends nothing when it is left alone', async () => {
    await liste();
    fireEvent.click(screen.getByText('Envoyer la plaquette'));
    fireEvent.change(screen.getByLabelText('Affaire'), { target: { value: 'Str' } });
    fireEvent.click(await screen.findByRole('button', { name: /Structuration/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => expect(calls.some((c) => c.method === 'PATCH')).toBe(true));
    expect(calls.find((c) => c.method === 'PATCH')?.body).toMatchObject({ opportuniteId: 'o1' });
    cleanup();

    calls = [];
    await liste();
    fireEvent.click(screen.getByText('Appeler Romain Arpin'));
    fireEvent.change(screen.getByLabelText('Intitulé'), { target: { value: 'Appeler lundi' } });
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => expect(calls.some((c) => c.method === 'PATCH')).toBe(true));
    expect(calls.find((c) => c.method === 'PATCH')?.body).not.toHaveProperty('opportuniteId');
  });

  it('removes the deal of an existing task', async () => {
    await liste();
    fireEvent.click(screen.getByText('Appeler Romain Arpin'));
    const champ = screen
      .getByText('Affaire', { selector: 'span' })
      .closest('.field') as HTMLElement;
    expect(within(champ).getByText(/Affaire Arpin/)).toBeTruthy();
    fireEvent.click(within(champ).getByRole('button', { name: 'changer' }));
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => expect(calls.some((c) => c.method === 'PATCH')).toBe(true));
    expect(calls.find((c) => c.method === 'PATCH')?.body).toMatchObject({ opportuniteId: null });
  });

  it('links an existing task to a company, sending only the link that changed', async () => {
    await liste();
    fireEvent.click(screen.getByText('Envoyer la plaquette'));
    fireEvent.change(screen.getByLabelText('Entreprise'), { target: { value: 'fond' } });
    fireEvent.click(await screen.findByRole('button', { name: 'Fonderie fictive' }));
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => expect(calls.some((c) => c.method === 'PATCH')).toBe(true));
    const corps = calls.find((c) => c.method === 'PATCH')?.body as Record<string, unknown>;
    expect(corps).toMatchObject({ entrepriseId: 'e1' });
    expect(corps).not.toHaveProperty('contactId');
  });

  describe('activity window', () => {
    const nouvelle = async () => {
      await liste();
      fireEvent.click(screen.getByRole('button', { name: 'Nouvelle tâche' }));
    };
    const post = () => calls.find((c) => c.method === 'POST')?.body as Record<string, unknown>;
    const fenetre = () => within(screen.getByRole('dialog'));
    const presse = (nom: string) =>
      fenetre().getByRole('button', { name: nom }).getAttribute('aria-pressed');

    it('pre-selects the type from the title until a type is clicked', async () => {
      await nouvelle();
      fireEvent.change(screen.getByLabelText('Intitulé'), {
        target: { value: 'Déjeuner avec Agathe' },
      });
      expect(presse('Déjeuner')).toBe('true');
      fireEvent.click(fenetre().getByRole('button', { name: 'Appel' }));
      fireEvent.change(screen.getByLabelText('Intitulé'), {
        target: { value: 'Déjeuner encore' },
      });
      expect(presse('Appel')).toBe('true');
      fireEvent.click(screen.getByRole('button', { name: 'Créer' }));
      await waitFor(() => expect(post()).toBeTruthy());
      expect(post()).toMatchObject({ titre: 'Déjeuner encore', type: 'appel' });
    });

    it('sends no type when none was clicked, and a precise time only when asked', async () => {
      await nouvelle();
      fireEvent.change(screen.getByLabelText('Intitulé'), { target: { value: 'Préparer' } });
      expect(screen.queryByLabelText('Heure')).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: 'Créer' }));
      await waitFor(() => expect(post()).toBeTruthy());
      expect(post()).not.toHaveProperty('type');
      expect(post()).toMatchObject({ avecHeure: false });

      calls = [];
      fireEvent.click(await screen.findByRole('button', { name: 'Nouvelle tâche' }));
      fireEvent.change(screen.getByLabelText('Intitulé'), { target: { value: 'Point' } });
      fireEvent.change(screen.getByLabelText('Date'), { target: { value: '2026-10-15' } });
      fireEvent.click(screen.getByLabelText('Heure précise'));
      fireEvent.change(screen.getByLabelText('Heure'), { target: { value: '14:30' } });
      fireEvent.change(screen.getByLabelText('Durée'), { target: { value: '60' } });
      fireEvent.click(screen.getByLabelText('Occupé'));
      fireEvent.click(screen.getByRole('button', { name: 'Créer' }));
      await waitFor(() => expect(post()).toBeTruthy());
      expect(post()).toMatchObject({
        avecHeure: true,
        dureeMinutes: 60,
        occupe: true,
        echeance: '2026-10-15T12:30:00.000Z',
      });
    });

    it('offers the next activity when one is marked done, linked to the same deal', async () => {
      await liste();
      fireEvent.click(screen.getByLabelText('Marquer faite : Appeler Romain Arpin'));
      const fenetre = await screen.findByRole('dialog', { name: 'Et ensuite ?' });
      expect(
        within(fenetre).getByRole('button', { name: 'Appel' }).getAttribute('aria-pressed'),
      ).toBe('true');
      fireEvent.change(within(fenetre).getByLabelText('Intitulé'), {
        target: { value: 'Rappeler Romain' },
      });
      fireEvent.click(within(fenetre).getByRole('button', { name: 'Planifier' }));
      await waitFor(() => expect(post()).toBeTruthy());
      expect(post()).toMatchObject({
        titre: 'Rappeler Romain',
        type: 'appel',
        contactId: 'c1',
        opportuniteId: 'o1',
        hubspot: true,
      });
    });

    it('can stop offering the next activity', async () => {
      await liste();
      fireEvent.click(screen.getByLabelText('Marquer faite : Appeler Romain Arpin'));
      const fenetre = await screen.findByRole('dialog', { name: 'Et ensuite ?' });
      fireEvent.click(within(fenetre).getByLabelText('Ne plus me proposer'));
      fireEvent.click(within(fenetre).getByRole('button', { name: 'Pas maintenant' }));
      await waitFor(() =>
        expect(calls.find((c) => c.url === '/api/preferences/options')).toMatchObject({
          method: 'PUT',
          body: { ensuite: false },
        }),
      );
      expect(screen.queryByRole('dialog', { name: 'Et ensuite ?' })).toBeNull();
    });

    it('offers nothing when disabled or when the deal is closed', async () => {
      ensuite = false;
      await liste();
      fireEvent.click(screen.getByLabelText('Marquer faite : Appeler Romain Arpin'));
      await waitFor(() => expect(calls.some((c) => c.method === 'PATCH')).toBe(true));
      expect(screen.queryByRole('dialog', { name: 'Et ensuite ?' })).toBeNull();
      cleanup();

      ensuite = true;
      oppClose = 'perdu';
      calls = [];
      await liste();
      fireEvent.click(screen.getByLabelText('Marquer faite : Appeler Romain Arpin'));
      await waitFor(() => expect(calls.some((c) => c.method === 'PATCH')).toBe(true));
      expect(screen.queryByRole('dialog', { name: 'Et ensuite ?' })).toBeNull();
    });
  });

  it('links a new activity to a person and a deal found by search', async () => {
    await liste();
    fireEvent.click(screen.getByRole('button', { name: 'Nouvelle tâche' }));
    const fenetre = within(screen.getByRole('dialog'));
    fireEvent.change(fenetre.getByLabelText('Intitulé'), { target: { value: 'Rappeler' } });
    fireEvent.change(fenetre.getByLabelText('Contact'), { target: { value: 'Rom' } });
    fireEvent.click(await fenetre.findByRole('button', { name: 'Romain Arpin' }));
    fireEvent.change(fenetre.getByLabelText('Affaire'), { target: { value: 'Str' } });
    fireEvent.click(await fenetre.findByRole('button', { name: /Structuration/ }));
    fireEvent.click(fenetre.getByRole('button', { name: 'Créer' }));
    await waitFor(() => expect(calls.some((c) => c.method === 'POST')).toBe(true));
    expect(calls.find((c) => c.method === 'POST')?.body).toMatchObject({
      titre: 'Rappeler',
      contactId: 'c1',
      opportuniteId: 'o1',
    });
  });
});
