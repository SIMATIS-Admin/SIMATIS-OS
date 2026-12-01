// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Pipeline } from './Pipeline.js';

type Call = { url: string; method: string; body: unknown };
let calls: Call[] = [];
let lectureSeule = false;
let devisExistants: { id: string; opportuniteId: string }[] = [];
let gagnees: ReturnType<typeof opp>[] = [];

const opp = (id: string, etape: string, extra: Record<string, unknown> = {}) => ({
  id,
  titre: `Affaire ${id}`,
  etape,
  clos: null,
  motif: null,
  montant: 10000,
  echeance: null,
  qualification: { besoin: 3, decideur: 3, budget: 2, timing: 3, engagement: 2 },
  potentiel: 'eleve',
  faisabilite: 'forte',
  prochaineEtape: 'Relancer',
  entreprise: `Entreprise ${id}`,
  contact: null,
  derniereActivite: null,
  prochaine: null,
  joursInactif: null,
  sansRdv: false,
  radar: null,
  diagnostic: false,
  etapeCrm: null,
  prochainRdv: null,
  ...extra,
});

const pipeline = () => ({
  source: lectureSeule ? 'hubspot' : 'natif',
  ecrit: !lectureSeule,
  derniereSynchro: lectureSeule ? new Date().toISOString() : null,
  etapes: [
    { id: 'cible', label: 'Cible', probabilite: 0 },
    { id: 'lead', label: 'Lead identifié', probabilite: 10 },
    { id: 'qualification', label: 'Qualification', probabilite: 20 },
    { id: 'proposition', label: 'Proposition', probabilite: 50 },
  ],
  conversions: [null, null, 83, null],
  inactiviteJours: 14,
  opportunites: [
    opp('o1', 'qualification', {
      contact: 'Agathe Vallière',
      prochainRdv: '2026-11-17T13:00:00.000Z',
      prochaine: { echeance: '2026-10-16T08:00:00.000Z', enRetard: false },
      joursInactif: 2,
    }),
    opp('o2', 'proposition', { joursInactif: 20, sansRdv: true }),
    opp('o4', 'proposition', {
      prochaine: { echeance: '2026-10-10T08:00:00.000Z', enRetard: true },
      joursInactif: 5,
    }),
    opp('o3', 'proposition', { clos: 'perdu', motif: 'Budget reporté' }),
    // Écrite sans réponse : suivie dans le Radar, absente du Pipeline.
    opp('o5', 'lead', { sansRdv: true, radar: 'sans_reponse' }),
    ...gagnees,
  ],
});

function fakeFetch(url: string, init?: { method?: string; body?: string }) {
  const method = init?.method ?? 'GET';
  calls.push({ url, method, body: init?.body ? (JSON.parse(init.body) as unknown) : undefined });
  const json = (body: unknown) => Promise.resolve(new Response(JSON.stringify(body)));
  if (url.includes('pipeline/echanges'))
    return json({ etat: 'termine', derniereLecture: '2026-11-14T08:12:00.000Z', lancee: false });
  if (url.endsWith('/devis')) return json(devisExistants);
  if (method === 'PATCH') return json({ opportunite: opp('o1', 'proposition'), simulation: false });
  if (method === 'POST') return json(opp('o9', 'qualification'));
  return json(pipeline());
}

// Un POST autre que la lecture de la messagerie, que l'écran demande à chaque ouverture.
const estEcriture = (c: Call) => c.method === 'POST' && !c.url.endsWith('pipeline/echanges');

const dataTransfer = (id: string) => ({
  types: ['application/x-simatis-opp'],
  getData: () => id,
  setData: () => undefined,
});

describe('Pipeline screen', () => {
  beforeEach(() => {
    calls = [];
    lectureSeule = false;
    devisExistants = [];
    gagnees = [];
    vi.stubGlobal('fetch', vi.fn(fakeFetch));
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('focuses on open stages and shows closed deals on request', async () => {
    render(<Pipeline slug="simatis" />);
    expect(await screen.findByText('Entreprise o1')).toBeTruthy();
    expect(screen.queryByText('Entreprise o3')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Voir les clôturées' }));
    expect(screen.getByText('Gagnées')).toBeTruthy();
    expect(screen.getByLabelText('Qualification vers Proposition : 83 %')).toBeTruthy();
    expect(screen.getByText(/Perdue en proposition : budget reporté/)).toBeTruthy();
  });

  it('moves a card to another stage by drag and drop', async () => {
    const { container } = render(<Pipeline slug="simatis" />);
    await screen.findByText('Entreprise o1');
    const proposition = [...container.querySelectorAll('.col')].find((c) =>
      c.textContent?.startsWith('Proposition'),
    );
    if (!proposition) throw new Error('column missing');
    fireEvent.dragOver(proposition, { dataTransfer: dataTransfer('o1') });
    fireEvent.drop(proposition, { dataTransfer: dataTransfer('o1') });
    await waitFor(() => expect(calls.some((c) => c.method === 'PATCH')).toBe(true));
    expect(calls.find((c) => c.method === 'PATCH')).toMatchObject({
      url: '/api/i/simatis/opportunites/o1',
      body: { etape: 'proposition' },
    });
    expect(screen.queryByText(/les cartes ne se déplacent pas/)).toBeNull();
  });

  it('moves a card without drag and drop for touch and keyboard users', async () => {
    render(<Pipeline slug="simatis" />);
    await screen.findByText('Entreprise o1');
    fireEvent.change(screen.getByLabelText('Déplacer Affaire o1'), {
      target: { value: 'proposition' },
    });
    await waitFor(() => expect(calls.some((c) => c.method === 'PATCH')).toBe(true));
    expect(calls.find((c) => c.method === 'PATCH')).toMatchObject({
      body: { etape: 'proposition' },
    });
  });

  it('asks for the reason before closing a deal as lost', async () => {
    const { container } = render(<Pipeline slug="simatis" />);
    await screen.findByText('Entreprise o1');
    const perdues = container.querySelector('.pipeline-drop.perdu');
    if (!perdues) throw new Error('column missing');
    fireEvent.drop(perdues, { dataTransfer: dataTransfer('o1') });
    const modal = await screen.findByRole('dialog');
    fireEvent.change(within(modal).getByLabelText('Motif'), {
      target: { value: 'Projet abandonné' },
    });
    fireEvent.click(within(modal).getByText('Clôturer'));
    await waitFor(() => expect(calls.some((c) => c.method === 'PATCH')).toBe(true));
    expect(calls.find((c) => c.method === 'PATCH')?.body).toEqual({
      clos: 'perdu',
      motif: 'Projet abandonné',
    });
  });

  it('shows a read-only HubSpot mirror without drag and drop', async () => {
    lectureSeule = true;
    const { container } = render(<Pipeline slug="helioval" />);
    expect(await screen.findByText(/Miroir HubSpot/)).toBeTruthy();
    expect(container.querySelector('.card')?.getAttribute('draggable')).toBe('false');
    expect(screen.getByText(/lecture seule : les cartes ne se déplacent pas/)).toBeTruthy();
    expect(screen.getByRole('link', { name: /Paramètres/ }).getAttribute('href')).toBe(
      '#/helioval/parametres',
    );
  });

  it('shows the activity state of each open deal and flags inactive ones', async () => {
    const { container } = render(<Pipeline slug="simatis" />);
    await screen.findByText('Entreprise o1');
    const carte = (id: string) =>
      screen.getByText(`Entreprise ${id}`).closest('.card') as HTMLElement;
    expect(within(carte('o1')).getByLabelText(/^Prochaine activité le /)).toBeTruthy();
    expect(within(carte('o4')).getByLabelText('Activité en retard')).toBeTruthy();
    expect(within(carte('o2')).getByLabelText('Aucune activité prévue')).toBeTruthy();
    expect(carte('o2').classList.contains('inactive')).toBe(true);
    expect(within(carte('o2')).getByText('20 j sans activité')).toBeTruthy();
    expect(carte('o1').classList.contains('inactive')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Voir les clôturées' }));
    const close = [...container.querySelectorAll('.card')].find((c) =>
      c.textContent?.includes('Entreprise o3'),
    );
    expect(close?.querySelector('.act')).toBeNull();
  });

  it('filters by activity and searches people without accents across views', async () => {
    const { container } = render(<Pipeline slug="simatis" />);
    await screen.findByText('Entreprise o1');
    fireEvent.change(screen.getByLabelText('Filtrer les activités'), {
      target: { value: 'retard' },
    });
    expect(screen.queryByText('Entreprise o1')).toBeNull();
    expect(screen.getByText('Entreprise o4')).toBeTruthy();
    expect(container.querySelector('.pipe-totaux')?.textContent).toMatch(/10\s000/);
    fireEvent.change(screen.getByLabelText('Filtrer les activités'), { target: { value: 'sans' } });
    expect(screen.getByText('Entreprise o2')).toBeTruthy();
    expect(screen.queryByText('Entreprise o4')).toBeNull();
    fireEvent.change(screen.getByLabelText('Filtrer les activités'), {
      target: { value: 'toutes' },
    });
    fireEvent.change(screen.getByLabelText('Rechercher dans le pipeline'), {
      target: { value: 'valliere' },
    });
    expect(screen.getByText('Entreprise o1')).toBeTruthy();
    expect(screen.queryByText('Entreprise o2')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Liste' }));
    expect(screen.getByText('Affaire o1')).toBeTruthy();
    expect(screen.queryByText('Affaire o2')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Matrice' }));
    expect(screen.getByText('Entreprise o1')).toBeTruthy();
    expect(screen.queryByText('Entreprise o2')).toBeNull();
  });

  it('shows the next meeting of a deal, and flags the deals without any meeting never written to', async () => {
    render(<Pipeline slug="simatis" />);
    await screen.findByText('Entreprise o1');
    expect(screen.getByText(/RDV mar\. 17 nov\., 14:00/)).toBeTruthy();
    // Une seule affaire ouverte sans rendez-vous restée au Pipeline : o2 (o5 est au Radar).
    expect(screen.getAllByText('Sans rendez-vous, aucune activité')).toHaveLength(1);
  });

  it('leaves to the Radar the deals written to without a meeting, and rereads the mailbox on demand', async () => {
    render(<Pipeline slug="simatis" />);
    await screen.findByText('Entreprise o1');
    expect(screen.queryByText('Entreprise o5')).toBeNull();
    expect(screen.getByText(/1 affaire sans rendez-vous est suivie dans le Radar/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Ouvrir le Radar' }).getAttribute('href')).toBe(
      '#/simatis/radar',
    );
    // L'ouverture demande une lecture (le serveur ne relit que si la dernière est ancienne).
    expect(calls).toContainEqual({
      url: '/api/i/simatis/pipeline/echanges',
      method: 'POST',
      body: { force: false },
    });
    expect(await screen.findByText(/Messagerie lue le 14 nov\. à 09:12/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Relire la messagerie' }));
    expect(calls).toContainEqual({
      url: '/api/i/simatis/pipeline/echanges',
      method: 'POST',
      body: { force: true },
    });
  });

  it('filters the deals without a meeting', async () => {
    render(<Pipeline slug="simatis" />);
    await screen.findByText('Entreprise o1');
    fireEvent.change(screen.getByLabelText('Filtrer les activités'), {
      target: { value: 'sansrdv' },
    });
    expect(screen.getByText('Entreprise o2')).toBeTruthy();
    expect(screen.queryByText('Entreprise o1')).toBeNull();
    expect(screen.queryByText('Entreprise o4')).toBeNull();
  });

  it('opens a deal with the keyboard and reports an empty search', async () => {
    render(<Pipeline slug="simatis" />);
    fireEvent.keyDown(await screen.findByRole('button', { name: 'Ouvrir Affaire o1' }), {
      key: 'Enter',
    });
    expect(location.hash).toBe('#/simatis/fiche/affaire/o1');
    fireEvent.change(screen.getByLabelText('Rechercher dans le pipeline'), {
      target: { value: 'inexistant' },
    });
    expect(screen.getByRole('status').textContent).toMatch(/Aucune affaire ouverte/);
  });

  it('rejects drops in read-only mode', async () => {
    lectureSeule = true;
    const { container } = render(<Pipeline slug="simatis" />);
    await screen.findByText('Entreprise o1');
    fireEvent.drop(container.querySelector('.col')!, { dataTransfer: dataTransfer('o4') });
    expect(calls.some((c) => c.method === 'PATCH')).toBe(false);
    expect(screen.queryByRole('button', { name: '+ Affaire' })).toBeNull();
    expect(container.querySelector('.pipeline-closing')).toBeNull();
  });

  it('saves the inactivity threshold from the pipeline', async () => {
    render(<Pipeline slug="simatis" />);
    await screen.findByText('Entreprise o1');
    const champ = screen.getByLabelText('Inactive après (jours)');
    fireEvent.change(champ, { target: { value: '21' } });
    fireEvent.blur(champ);
    await waitFor(() =>
      expect(calls.find((c) => c.url.endsWith('/pipeline/reglages'))).toMatchObject({
        method: 'PATCH',
        body: { inactiviteJours: 21 },
      }),
    );
  });

  it('opens the deal page when a card is clicked, like Pipedrive', async () => {
    render(<Pipeline slug="simatis" />);
    fireEvent.click(await screen.findByText('Entreprise o1'));
    expect(location.hash).toBe('#/simatis/fiche/affaire/o1');
  });

  it('shows the total and weighted value of the pipeline and of each stage', async () => {
    const { container } = render(<Pipeline slug="simatis" />);
    await screen.findByText('Entreprise o1');
    const entete = container.querySelector('.pipe-totaux')?.textContent?.replace(/\s/g, ' ');
    expect(entete).toMatch(/Total 30 000 €/);
    expect(entete).toMatch(/Pondéré 12 000 €/);
    const proposition = [...container.querySelectorAll('.col')].find((c) =>
      c.textContent?.startsWith('Proposition'),
    );
    expect(proposition?.querySelector('.col-h')?.textContent?.replace(/\s/g, ' ')).toMatch(
      /pondéré 10 000 €/,
    );
  });

  it('compte les affaires gagnées dans le signé, le total et le pondéré', async () => {
    gagnees = [
      opp('g1', 'proposition', { clos: 'gagne', montant: 2000, modeFacturation: 'recurrent' }),
      opp('g2', 'proposition', { clos: 'gagne', montant: 5000 }),
    ];
    const { container } = render(<Pipeline slug="simatis" />);
    await screen.findByText('Entreprise o1');
    const entete = () =>
      container.querySelector('.pipe-totaux')?.textContent?.replace(/\s/g, ' ') ?? '';
    expect(entete()).toMatch(/Signé 5 000 € \+ 2 000 €\/mois/);
    expect(entete()).toMatch(/Total 35 000 € \+ 2 000 €\/mois/);
    expect(entete()).toMatch(/Pondéré 17 000 € \+ 2 000 €\/mois/);
    expect(entete()).toMatch(/3 affaires ouvertes/);
    // Le revenu signé ne dépend pas des filtres d'activité, qui ne concernent que l'ouvert.
    fireEvent.change(screen.getByLabelText('Filtrer les activités'), {
      target: { value: 'retard' },
    });
    expect(entete()).toMatch(/Signé 5 000 € \+ 2 000 €\/mois/);
  });

  it('retire du signé un engagement terminé et propose de le prolonger', async () => {
    const abo = { clos: 'gagne', modeFacturation: 'recurrent', dureeEngagementMois: 12 };
    gagnees = [
      opp('g1', 'proposition', { ...abo, montant: 2000, debutEngagement: '2999-01-01' }),
      opp('g2', 'proposition', { ...abo, montant: 700, debutEngagement: '2000-01-01' }),
    ];
    const { container } = render(<Pipeline slug="simatis" />);
    await screen.findByText('Entreprise o1');
    const entete = container.querySelector('.pipe-totaux')?.textContent?.replace(/\s/g, ' ');
    expect(entete).toMatch(/Signé 2 000 €\/mois/);
    expect(entete).toMatch(/Total 30 000 € \+ 2 000 €\/mois/);
    expect(screen.getByRole('link', { name: /Entreprise g2 : engagement terminé/ })).toHaveProperty(
      'hash',
      '#/simatis/fiche/affaire/g2',
    );
  });

  it('n’affiche pas de signé tant qu’aucune affaire n’est gagnée', async () => {
    const { container } = render(<Pipeline slug="simatis" />);
    await screen.findByText('Entreprise o1');
    expect(container.querySelector('.pipe-totaux')?.textContent).not.toContain('Signé');
  });

  it('shows the person of each deal on its card', async () => {
    render(<Pipeline slug="simatis" />);
    const carte = (await screen.findByText('Entreprise o1')).closest('.card') as HTMLElement;
    expect(within(carte).getByText(/Agathe Vallière/)).toBeTruthy();
  });

  it('creates a deal from the « + » of a stage', async () => {
    render(<Pipeline slug="simatis" />);
    await screen.findByText('Entreprise o1');
    fireEvent.click(screen.getByRole('button', { name: 'Ajouter une affaire dans Qualification' }));
    const modal = await screen.findByRole('dialog', { name: 'Nouvelle affaire' });
    fireEvent.change(within(modal).getByLabelText('Titre'), { target: { value: 'Audit flotte' } });
    fireEvent.change(within(modal).getByLabelText('Valeur (€)'), { target: { value: '7000' } });
    fireEvent.click(within(modal).getByRole('button', { name: 'Créer' }));
    await waitFor(() => expect(calls.some(estEcriture)).toBe(true));
    expect(calls.find(estEcriture)).toMatchObject({
      url: '/api/i/simatis/opportunites',
      body: { titre: 'Audit flotte', montant: 7000, etape: 'qualification' },
    });
  });

  it('lists the deals and deletes the selected ones', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string, init?: { method?: string; body?: string }) => {
        const method = init?.method ?? 'GET';
        calls.push({
          url,
          method,
          body: init?.body ? (JSON.parse(init.body) as unknown) : undefined,
        });
        if (method === 'POST' && url.endsWith('/fiches/affaire/supprimer'))
          return Promise.resolve(
            new Response(JSON.stringify({ resultats: [{ id: 'o2', ok: true }] })),
          );
        return fakeFetch(url, init);
      }),
    );
    render(<Pipeline slug="simatis" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Liste' }));
    expect(await screen.findByText('Affaire o1')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('Sélectionner Affaire o2'));
    fireEvent.click(screen.getByRole('button', { name: 'Supprimer la sélection' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirmer la suppression' }));
    await waitFor(() =>
      expect(calls.find(estEcriture)).toMatchObject({
        url: '/api/i/simatis/fiches/affaire/supprimer',
        body: { ids: ['o2'] },
      }),
    );
  });
});

describe('Pipeline : devis', () => {
  beforeEach(() => {
    calls = [];
    lectureSeule = false;
    devisExistants = [];
    gagnees = [];
    vi.stubGlobal('fetch', vi.fn(fakeFetch));
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('propose « Devis » sur chaque carte quand le module est actif', async () => {
    render(<Pipeline slug="simatis" devisAutorise />);
    await screen.findByText('Entreprise o1');
    const lien = screen.getByRole('link', { name: 'Préparer un devis pour Affaire o1' });
    expect(lien.getAttribute('href')).toBe('#/simatis/devis/affaire/o1');
  });

  it('n’en propose aucun sans le module devis', async () => {
    render(<Pipeline slug="simatis" />);
    await screen.findByText('Entreprise o1');
    expect(screen.queryByRole('link', { name: /Préparer un devis pour/ })).toBeNull();
  });

  it('invite à préparer le devis quand une affaire passe en Proposition', async () => {
    render(<Pipeline slug="simatis" devisAutorise />);
    await screen.findByText('Entreprise o1');
    fireEvent.change(screen.getByLabelText('Déplacer Affaire o1'), {
      target: { value: 'proposition' },
    });
    expect(await screen.findByText(/passe en Proposition/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Préparer le devis' }).getAttribute('href')).toBe(
      '#/simatis/devis/affaire/o1',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Plus tard' }));
    expect(screen.queryByText(/passe en Proposition/)).toBeNull();
  });

  it('n’invite pas si l’affaire a déjà un devis, ni pour une autre étape', async () => {
    devisExistants = [{ id: 'd1', opportuniteId: 'o1' }];
    render(<Pipeline slug="simatis" devisAutorise />);
    await screen.findByText('Entreprise o1');
    fireEvent.change(screen.getByLabelText('Déplacer Affaire o1'), {
      target: { value: 'proposition' },
    });
    await waitFor(() => expect(calls.some((c) => c.method === 'PATCH')).toBe(true));
    fireEvent.change(screen.getByLabelText('Déplacer Affaire o2'), {
      target: { value: 'qualification' },
    });
    await waitFor(() => expect(calls.filter((c) => c.method === 'PATCH')).toHaveLength(2));
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByText(/passe en Proposition/)).toBeNull();
  });
});
