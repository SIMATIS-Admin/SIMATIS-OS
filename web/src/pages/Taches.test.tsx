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
  fireEvent.click(await screen.findByRole('button', { name: 'Tableau' }));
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

  it('hides the week bar in the table, which has its own periods', async () => {
    await liste();
    expect(screen.queryByRole('button', { name: 'Semaine suivante' })).toBeNull();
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
    fireEvent.click(await screen.findByRole('button', { name: 'Tableau' }));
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

  describe('calendar and tasks', () => {
    const dt = (id: string) => ({
      types: ['application/x-simatis-tache'],
      getData: () => id,
      setData: () => undefined,
    });
    const creneau = (jour: string, ligne: number) =>
      document.querySelector(`[data-jour="${jour}"][data-ligne="${ligne}"]`) as HTMLElement;
    const bande = (jour: string) =>
      document.querySelector(`[data-journee="${jour}"]`) as HTMLElement;
    const jourTaches = (jour: string) =>
      document.querySelector(`[data-taches-jour="${jour}"]`) as HTMLElement;
    const grille = () => document.querySelector('.gr') as HTMLElement;
    const patch = () => calls.find((c) => c.method === 'PATCH');
    const semaineAffichee = async () => {
      render(<Taches slug="simatis" />);
      await screen.findByText('Appeler Romain Arpin');
    };

    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date('2026-10-14T10:00:00Z'));
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    it('puts the meetings on the calendar and the tasks by day beside it', async () => {
      await semaineAffichee();
      expect(calls[0]?.url).toBe('/api/i/simatis/taches?du=2026-10-12&au=2026-10-18');
      expect(screen.getByText('Semaine 42 · 12 – 18 octobre 2026')).toBeTruthy();
      // Meetings: Google events (linked to Rendez-vous) and the CRM's timed meeting.
      const dejeuner = within(creneau('2026-10-15', 14)).getByText('Déjeuner Fonderie');
      expect(dejeuner.closest('a')?.getAttribute('href')).toBe('#/simatis/rendez-vous/ouvrir/g1');
      // Un bloc d'organisation s'affiche atténué ; un rendez-vous reste en valeur.
      expect(dejeuner.closest('a')?.classList.contains('gr-orga')).toBe(true);
      expect(within(creneau('2026-10-15', 16)).getByText('Point mensuel')).toBeTruthy();
      expect(within(bande('2026-10-16')).getByText('Salon fictif')).toBeTruthy();
      // A slot of more than two hours frames the day, without being a meeting to open.
      const plage = within(grille()).getByTitle(/^Créneau 09:00 – 17:00/);
      expect(plage.closest('a')).toBeNull();
      // Tasks never sit on the hour grid: they are in their day, beside it.
      expect(within(grille()).queryByText('Appeler Romain Arpin')).toBeNull();
      expect(within(jourTaches('2026-10-13')).getByText('Appeler Romain Arpin')).toBeTruthy();
      const mercredi = jourTaches('2026-10-14');
      expect(within(mercredi).getByText('Aujourd’hui')).toBeTruthy();
      expect(within(mercredi).getByText('Envoyer la plaquette')).toBeTruthy();
      const panneau = screen.getByRole('complementary', { name: 'Tâches' });
      expect(within(panneau).queryByText('Point mensuel')).toBeNull();
    });

    it('defines a slot of more than two hours as a rendez-vous, from the grid or the list', async () => {
      const definir = async () => {
        const avant = calls.filter((c) => c.url.includes('/taches?')).length;
        const fenetre = await screen.findByRole('dialog', { name: 'Bureau réservé' });
        fireEvent.click(within(fenetre).getByRole('button', { name: 'Définir comme RDV' }));
        await waitFor(() =>
          expect(calls.filter((c) => c.url.includes('/taches?')).length).toBe(avant + 1),
        );
        expect(screen.queryByRole('dialog')).toBeNull();
      };
      await semaineAffichee();
      fireEvent.click(within(grille()).getByRole('button', { name: /Bureau réservé/ }));
      await definir();
      const tri = calls.filter(
        (c) => c.method === 'PATCH' && c.url === '/api/i/simatis/rendez-vous/g3',
      );
      expect(tri.map((c) => c.body)).toEqual([{ statut: 'rdv' }]);
      // The meetings are read right after, which saves the new one's title and times.
      const ordre = calls.map((c) => `${c.method} ${c.url}`);
      expect(ordre.indexOf('GET /api/i/simatis/rendez-vous')).toBeGreaterThan(
        ordre.indexOf('PATCH /api/i/simatis/rendez-vous/g3'),
      );

      fireEvent.click(screen.getByRole('button', { name: 'Liste' }));
      const vendredi = await screen.findByRole('region', { name: 'Vendredi 16 octobre' });
      fireEvent.click(within(vendredi).getByRole('button', { name: /Bureau réservé/ }));
      await definir();
    });

    it('changes week with the buttons and the keyboard arrows', async () => {
      await semaineAffichee();
      fireEvent.click(screen.getByRole('button', { name: 'Semaine suivante' }));
      await waitFor(() => expect(calls.at(-1)?.url).toContain('du=2026-10-19&au=2026-10-25'));
      fireEvent.keyDown(window, { key: 'ArrowLeft' });
      await waitFor(() => expect(calls.at(-1)?.url).toContain('du=2026-10-12'));
      fireEvent.keyDown(window, { key: 'ArrowLeft' });
      await waitFor(() => expect(calls.at(-1)?.url).toContain('du=2026-10-05'));
      fireEvent.click(screen.getByRole('button', { name: 'Cette semaine' }));
      await waitFor(() => expect(calls.at(-1)?.url).toContain('du=2026-10-12'));
    });

    it('ticks a task done from its line', async () => {
      await semaineAffichee();
      fireEvent.click(screen.getByLabelText('Marquer faite : Envoyer la plaquette'));
      await waitFor(() => expect(patch()).toBeTruthy());
      expect(patch()).toMatchObject({ url: '/api/i/simatis/taches/t2', body: { fait: true } });
    });

    it('moves a task to another day, keeping its time', async () => {
      await semaineAffichee();
      fireEvent.dragOver(jourTaches('2026-10-16'), { dataTransfer: dt('t2') });
      fireEvent.drop(jourTaches('2026-10-16'), { dataTransfer: dt('t2') });
      await waitFor(() => expect(patch()).toBeTruthy());
      expect(patch()).toMatchObject({
        url: '/api/i/simatis/taches/t2',
        body: { echeance: '2026-10-16T09:00:00.000Z' },
      });
    });

    it('pushes a task back one week when dropped on the next-week button', async () => {
      await semaineAffichee();
      fireEvent.drop(screen.getByRole('button', { name: 'Semaine suivante' }), {
        dataTransfer: dt('t1'),
      });
      await waitFor(() => expect(patch()).toBeTruthy());
      expect(patch()?.body).toEqual({ echeance: '2026-10-20T08:00:00.000Z' });
    });

    it('times a meeting dropped on a slot, but only changes the day of a task', async () => {
      await semaineAffichee();
      fireEvent.drop(creneau('2026-10-16', 14), { dataTransfer: dt('t6') });
      await waitFor(() => expect(patch()).toBeTruthy());
      expect(patch()?.body).toEqual({ echeance: '2026-10-16T12:00:00.000Z', avecHeure: true });

      calls = [];
      fireEvent.drop(creneau('2026-10-16', 14), { dataTransfer: dt('t2') });
      await waitFor(() => expect(patch()).toBeTruthy());
      expect(patch()?.body).toEqual({ echeance: '2026-10-16T09:00:00.000Z' });

      calls = [];
      fireEvent.drop(bande('2026-10-15'), { dataTransfer: dt('t6') });
      await waitFor(() => expect(patch()).toBeTruthy());
      expect(patch()?.body).toEqual({ avecHeure: false });
    });

    it('lists overdue tasks first, oldest first, and reschedules them to today', async () => {
      await semaineAffichee();
      const retard = screen.getByRole('region', { name: 'En retard' });
      const ligne = within(retard).getByText('Relancer Fonderie').closest('li') as HTMLElement;
      expect(within(ligne).getByText('il y a 6 j')).toBeTruthy();
      fireEvent.click(within(ligne).getByRole('button', { name: 'Aujourd’hui' }));
      await waitFor(() => expect(patch()).toBeTruthy());
      expect(patch()).toMatchObject({
        url: '/api/i/simatis/taches/t4',
        body: { echeance: '2026-10-14T08:00:00.000Z' },
      });
    });

    it('reschedules all overdue tasks after confirmation, and folds them', async () => {
      const confirm = vi.fn(() => true);
      vi.stubGlobal('confirm', confirm);
      await semaineAffichee();
      fireEvent.click(screen.getByRole('button', { name: 'Tout reporter à aujourd’hui' }));
      expect(confirm).toHaveBeenCalled();
      await waitFor(() => expect(calls.filter((c) => c.method === 'PATCH')).toHaveLength(1));
      fireEvent.click(screen.getByRole('button', { name: 'En retard (1)' }));
      expect(screen.queryByText('Relancer Fonderie')).toBeNull();
    });

    it('explains when a move was only simulated in HubSpot', async () => {
      patchReponse = { simulation: true, message: 'Simulation : rien n’a été écrit dans HubSpot.' };
      await semaineAffichee();
      fireEvent.drop(jourTaches('2026-10-16'), { dataTransfer: dt('t1') });
      expect(await screen.findByText(/Simulation : rien n’a été écrit/)).toBeTruthy();
    });

    it('shows one day at a time in the Day view, opened from a day of the week', async () => {
      await semaineAffichee();
      fireEvent.click(screen.getByRole('button', { name: 'Jeu 15' }));
      expect(await screen.findByText('Jeudi 15 octobre 2026 · Semaine 42')).toBeTruthy();
      expect(within(creneau('2026-10-15', 16)).getByText('Point mensuel')).toBeTruthy();
      fireEvent.keyDown(window, { key: 'ArrowLeft' });
      expect(await screen.findByText('Mercredi 14 octobre 2026 · Semaine 42')).toBeTruthy();
      expect(screen.queryByText('Point mensuel')).toBeNull();
      expect(within(jourTaches('2026-10-14')).getByText('Envoyer la plaquette')).toBeTruthy();
      // Tuesday's open call is overdue on Wednesday.
      const retard = screen.getByRole('region', { name: 'En retard' });
      expect(within(retard).getByText('Appeler Romain Arpin')).toBeTruthy();
    });

    it('lists the week day by day, meetings with their hours beside the tasks', async () => {
      await semaineAffichee();
      fireEvent.click(screen.getByRole('button', { name: 'Liste' }));
      const jeudi = await screen.findByRole('region', { name: 'Jeudi 15 octobre' });
      expect(within(jeudi).getByText('14:00 – 15:00')).toBeTruthy();
      expect(within(jeudi).getByText('Lyon')).toBeTruthy();
      expect(within(jeudi).getByRole('link', { name: 'Préparer' }).getAttribute('href')).toBe(
        '#/simatis/rendez-vous/ouvrir/g1',
      );
      expect(within(jeudi).getByText('Point mensuel')).toBeTruthy();
      expect(within(jeudi).getByText('Aucune tâche')).toBeTruthy();
      const vendredi = screen.getByRole('region', { name: 'Vendredi 16 octobre' });
      expect(within(vendredi).getByTitle('Journée entière').textContent).toBe('Salon fictif');
      expect(
        within(vendredi).getByRole('button', { name: '09:00–17:00 Bureau réservé' }),
      ).toBeTruthy();
      expect(within(vendredi).getByText('Aucun rendez-vous')).toBeTruthy();
      const mardi = screen.getByRole('region', { name: 'Mardi 13 octobre' });
      expect(within(mardi).getByText('Appeler Romain Arpin')).toBeTruthy();
      // An empty weekend is left out.
      expect(screen.queryByRole('region', { name: 'Samedi 17 octobre' })).toBeNull();
    });
  });
});
