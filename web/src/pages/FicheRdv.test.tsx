// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FicheRdv } from './FicheRdv.js';

type Call = { url: string; method: string; body: unknown };
let calls: Call[] = [];
let compteRendu: { texte: string; at: string; nonRelu?: boolean } | null;
let notes: string | null;
let enRedaction: boolean;
let coupe: boolean;
// Comme le serveur : la version que Marc a vue ne vaut plus si le texte a changé.
let versionLue: (vu: unknown) => boolean;
let statut: 'a_trier' | 'rdv' | 'ignore';
let lienVisio: string | null;

const rdv = () => ({
  id: 'evt-1',
  titre: 'Point de cadrage',
  debut: '2026-10-12T12:00:00.000Z',
  fin: '2026-10-12T13:00:00.000Z',
  lieu: 'Visio',
  lienVisio,
  statut,
  contacts: [{ id: 'c1', nom: 'Claire Exemple', detail: 'Société Fictive' }],
  entreprises: [{ id: 'e1', nom: 'Société Fictive' }],
  affaires: [],
  participants: [
    { email: 'claire@exemple.test', contact: { id: 'c1', nom: 'Claire Exemple' } },
    { email: 'jean.dupont@exemple.test', contact: null },
  ],
  compteRendu: compteRendu && { ...compteRendu, version: `v:${compteRendu.texte}` },
  notes,
  enRedaction,
});

function fakeFetch(url: string, init?: { method?: string; body?: string }) {
  const method = init?.method ?? 'GET';
  calls.push({ url, method, body: init?.body ? (JSON.parse(init.body) as unknown) : undefined });
  const json = (body: unknown) => Promise.resolve(new Response(JSON.stringify(body)));
  if (url.includes('/entreprises?q='))
    return json([{ id: 'e2', nom: 'Entreprise Trouvée', ville: null }]);
  if (url.endsWith('/contacts')) return json({ id: 'c9' });
  if (url.endsWith('/entreprises') && method === 'POST') return json({ id: 'e9' });
  if (coupe && method === 'GET') return Promise.reject(new TypeError('Failed to fetch'));
  const corps = init?.body ? (JSON.parse(init.body) as { vu?: unknown; texte: string }) : null;
  if (url.includes('/compte-rendu') && corps?.vu !== undefined && !versionLue(corps.vu))
    return Promise.resolve(
      new Response(JSON.stringify({ error: 'Complété entre-temps.' }), { status: 409 }),
    );
  if (url.endsWith('/compte-rendu') && corps)
    compteRendu = { texte: corps.texte, at: '2026-10-12T15:00:00.000Z' };
  if (url.endsWith('/relu')) compteRendu = { ...compteRendu!, nonRelu: false };
  if (method !== 'GET') return json({ ok: true });
  return json(rdv());
}
const envoi = (fin: string, methode: string) =>
  calls.find((c) => c.method === methode && c.url.endsWith(fin));

describe('FicheRdv', () => {
  beforeEach(() => {
    calls = [];
    compteRendu = null;
    notes = null;
    enRedaction = false;
    coupe = false;
    versionLue = (vu) => vu === (rdv().compteRendu?.version ?? null);
    statut = 'a_trier';
    lienVisio = null;
    vi.stubGlobal('fetch', vi.fn(fakeFetch));
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    location.hash = '';
  });

  it('shows the meeting with its links to the company and the contact', async () => {
    render(<FicheRdv slug="simatis" id="evt-1" />);
    expect(await screen.findByRole('heading', { name: 'Point de cadrage' })).toBeTruthy();
    expect(calls[0]?.url).toBe('/api/i/simatis/rendez-vous/evt-1');
    expect(screen.getByRole('link', { name: 'Société Fictive' }).getAttribute('href')).toBe(
      '#/simatis/fiche/entreprise/e1',
    );
    // Once in the contacts card, once among the guests.
    for (const a of screen.getAllByRole('link', { name: 'Claire Exemple' })) {
      expect(a.getAttribute('href')).toBe('#/simatis/fiche/contact/c1');
    }
    expect(screen.getByText('À trier')).toBeTruthy();
  });

  it('ouvre la visio avec les notes de Marc à côté, comme depuis l’agenda', async () => {
    lienVisio = 'https://visio.exemple.test/abc';
    const onglet = { opener: {}, location: { href: '' }, closed: false };
    vi.stubGlobal(
      'open',
      vi.fn(() => onglet),
    );
    render(<FicheRdv slug="simatis" id="evt-1" />);
    fireEvent.click(await screen.findByRole('link', { name: 'Rejoindre la visio' }));
    expect(onglet.location.href).toBe(lienVisio);
    expect(location.hash).toBe('#/simatis/agenda/visio/evt-1');
  });

  it('marks the block as not being a meeting, and puts it back', async () => {
    render(<FicheRdv slug="simatis" id="evt-1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Pas un RDV' }));
    await waitFor(() => expect(envoi('/rendez-vous/evt-1', 'PATCH')).toBeTruthy());
    expect(envoi('/rendez-vous/evt-1', 'PATCH')?.body).toEqual({ statut: 'ignore' });
    cleanup();
    statut = 'ignore';
    calls = [];
    render(<FicheRdv slug="simatis" id="evt-1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Remettre dans les RDV à trier' }));
    await waitFor(() => expect(envoi('/rendez-vous/evt-1', 'PATCH')).toBeTruthy());
    expect(envoi('/rendez-vous/evt-1', 'PATCH')?.body).toEqual({ statut: 'a_trier' });
  });

  it('links another company found by search, and unlinks one', async () => {
    render(<FicheRdv slug="simatis" id="evt-1" />);
    await screen.findByRole('heading', { name: 'Point de cadrage' });
    const organisation = screen.getByRole('heading', { name: 'Organisation' }).closest('section');
    if (!organisation) throw new Error('no card');
    fireEvent.click(within(organisation).getByRole('button', { name: '+ Ajouter' }));
    fireEvent.change(screen.getByLabelText('Rechercher à lier'), { target: { value: 'entre' } });
    fireEvent.click(await screen.findByRole('button', { name: 'Entreprise Trouvée' }));
    await waitFor(() => expect(envoi('/rendez-vous/evt-1/liens', 'POST')).toBeTruthy());
    expect(envoi('/rendez-vous/evt-1/liens', 'POST')?.body).toEqual({
      kind: 'entreprise',
      id: 'e2',
    });
    fireEvent.click(screen.getByRole('button', { name: 'Délier Claire Exemple' }));
    await waitFor(() => expect(envoi('/rendez-vous/evt-1/liens', 'DELETE')).toBeTruthy());
    expect(envoi('/rendez-vous/evt-1/liens', 'DELETE')?.body).toEqual({
      kind: 'contact',
      id: 'c1',
    });
  });

  it('creates the contact of an unknown guest in the meeting organisation, and links it', async () => {
    render(<FicheRdv slug="simatis" id="evt-1" />);
    fireEvent.click(
      await screen.findByRole('button', { name: 'Créer le contact jean.dupont@exemple.test' }),
    );
    await waitFor(() => expect(envoi('/rendez-vous/evt-1/liens', 'POST')).toBeTruthy());
    expect(envoi('/contacts', 'POST')?.body).toEqual({
      nom: 'Jean Dupont',
      email: 'jean.dupont@exemple.test',
      entrepriseId: 'e1',
    });
    expect(envoi('/rendez-vous/evt-1/liens', 'POST')?.body).toEqual({ kind: 'contact', id: 'c9' });
  });

  it('crée un contact depuis la fiche du RDV, dans une fenêtre, et le lie sans changer de page', async () => {
    render(<FicheRdv slug="simatis" id="evt-1" />);
    await screen.findByRole('heading', { name: 'Point de cadrage' });
    const carte = screen.getByRole('heading', { name: 'Contacts' }).closest('section')!;
    fireEvent.click(within(carte).getByRole('button', { name: '+ Ajouter' }));
    fireEvent.click(within(carte).getByRole('button', { name: 'Créer un contact' }));
    const fenetre = await screen.findByRole('dialog', { name: 'Nouveau contact' });
    fireEvent.change(within(fenetre).getByLabelText('Nom'), { target: { value: 'Paul Fictif' } });
    fireEvent.change(within(fenetre).getByLabelText('Email'), {
      target: { value: 'paul@exemple.test' },
    });
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Créer' }));
    await waitFor(() => expect(envoi('/rendez-vous/evt-1/liens', 'POST')).toBeTruthy());
    expect(envoi('/contacts', 'POST')?.body).toMatchObject({
      nomFamille: 'Paul Fictif',
      email: 'paul@exemple.test',
    });
    expect(envoi('/rendez-vous/evt-1/liens', 'POST')?.body).toEqual({ kind: 'contact', id: 'c9' });
    expect(location.hash).toBe('');
  });

  it('crée une organisation depuis la fiche du RDV et la lie', async () => {
    render(<FicheRdv slug="simatis" id="evt-1" />);
    await screen.findByRole('heading', { name: 'Point de cadrage' });
    const carte = screen.getByRole('heading', { name: 'Organisation' }).closest('section')!;
    fireEvent.click(within(carte).getByRole('button', { name: '+ Ajouter' }));
    fireEvent.click(within(carte).getByRole('button', { name: 'Créer une organisation' }));
    const fenetre = await screen.findByRole('dialog', { name: 'Nouvelle entreprise' });
    fireEvent.change(within(fenetre).getByLabelText('Nom'), {
      target: { value: 'Atelier Fictif' },
    });
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Créer' }));
    await waitFor(() => expect(envoi('/rendez-vous/evt-1/liens', 'POST')).toBeTruthy());
    expect(envoi('/rendez-vous/evt-1/liens', 'POST')?.body).toEqual({
      kind: 'entreprise',
      id: 'e9',
    });
  });

  it('n’offre pas de création pour une affaire', async () => {
    render(<FicheRdv slug="simatis" id="evt-1" />);
    await screen.findByRole('heading', { name: 'Point de cadrage' });
    const carte = screen.getByRole('heading', { name: 'Affaire' }).closest('section')!;
    fireEvent.click(within(carte).getByRole('button', { name: '+ Ajouter' }));
    expect(within(carte).queryByRole('button', { name: /^Créer/ })).toBeNull();
  });

  it('saves the compte rendu, with the task and the second brain checked by default', async () => {
    render(<FicheRdv slug="simatis" id="evt-1" />);
    fireEvent.change(await screen.findByLabelText('Compte rendu'), {
      target: { value: 'Décision : phase deux.' },
    });
    fireEvent.click(screen.getByLabelText('Proposer une tâche « prochaine étape »'));
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer le compte rendu' }));
    await waitFor(() => expect(envoi('/rendez-vous/evt-1/compte-rendu', 'POST')).toBeTruthy());
    expect(envoi('/rendez-vous/evt-1/compte-rendu', 'POST')?.body).toEqual({
      titre: 'Point de cadrage',
      texte: 'Décision : phase deux.',
      proposerTache: false,
      versCerveau: true,
      vu: null,
    });
  });

  it('shows a saved compte rendu and lets it be edited', async () => {
    compteRendu = { texte: 'Budget validé.', at: '2026-10-12T14:00:00.000Z' };
    statut = 'rdv';
    render(<FicheRdv slug="simatis" id="evt-1" />);
    expect(await screen.findByText('Budget validé.')).toBeTruthy();
    expect(screen.getByText('Compte rendu fait')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Modifier' }));
    expect(screen.getByLabelText<HTMLTextAreaElement>('Compte rendu').value).toBe('Budget validé.');
  });

  it('dit qu’un compte rendu vient de Claude, jusqu’à ce qu’il soit relu', async () => {
    compteRendu = {
      texte: '**Décisions**\n- Budget fictif validé',
      at: '2026-10-12T14:00:00.000Z',
      nonRelu: true,
    };
    statut = 'rdv';
    render(<FicheRdv slug="simatis" id="evt-1" />);
    expect(await screen.findByText('Rédigé par Claude, non relu')).toBeTruthy();
    expect(screen.getByText('Compte rendu à relire')).toBeTruthy();
    expect(screen.queryByText('Compte rendu fait')).toBeNull();
    expect(screen.getByRole('heading', { name: 'Décisions' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Marquer comme relu' }));
    await waitFor(() => expect(screen.getByText('Compte rendu fait')).toBeTruthy());
    expect(envoi('/rendez-vous/evt-1/compte-rendu/relu', 'POST')).toBeTruthy();
    expect(screen.queryByText('Rédigé par Claude, non relu')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Marquer comme relu' })).toBeNull();
  });

  it('montre le compte rendu rangé pendant que la page est ouverte, sans effacer ce qui est commencé', async () => {
    render(<FicheRdv slug="simatis" id="evt-1" />);
    await screen.findByLabelText('Compte rendu');
    compteRendu = { texte: 'Texte rangé.', at: '2026-10-12T14:00:00.000Z', nonRelu: true };
    fireEvent.click(screen.getByRole('button', { name: 'C’est un RDV' }));
    expect(await screen.findByText('Texte rangé.')).toBeTruthy();
    expect(screen.queryByLabelText('Compte rendu')).toBeNull();
    cleanup();
    compteRendu = null;
    render(<FicheRdv slug="simatis" id="evt-1" />);
    fireEvent.change(await screen.findByLabelText('Compte rendu'), { target: { value: 'Moi' } });
    compteRendu = { texte: 'Texte rangé.', at: '2026-10-12T14:00:00.000Z', nonRelu: true };
    fireEvent.click(screen.getByRole('button', { name: 'C’est un RDV' }));
    await screen.findByText('Compte rendu à relire');
    expect(screen.getByLabelText<HTMLTextAreaElement>('Compte rendu').value).toBe('Moi');
  });

  const champ = () => screen.getByLabelText<HTMLTextAreaElement>('Compte rendu');
  const ecrire = (value: string) => fireEvent.change(champ(), { target: { value } });
  const enregistrer = () =>
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer le compte rendu' }));
  const revenir = () => act(() => void document.dispatchEvent(new Event('visibilitychange')));
  const deClaude = (texte: string) => ({ texte, at: '2026-10-12T14:00:00.000Z', nonRelu: true });

  it('dit que Claude écrit, et montre son texte dès qu’il arrive', async () => {
    enRedaction = true;
    render(<FicheRdv slug="simatis" id="evt-1" />);
    expect(await screen.findByText(/Claude écrit le compte rendu/)).toBeTruthy();
    compteRendu = deClaude('Texte rangé.');
    enRedaction = false;
    revenir();
    expect(await screen.findByText('Texte rangé.')).toBeTruthy();
    expect(screen.queryByText(/Claude écrit le compte rendu/)).toBeNull();
  });

  it('relit toute seule tant que Claude écrit', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    enRedaction = true;
    render(<FicheRdv slug="simatis" id="evt-1" />);
    await screen.findByText(/Claude écrit le compte rendu/);
    // La page arme et arrête sa relecture juste après l'affichage : sans attendre, l'horloge
    // avancerait parfois trop tôt.
    await vi.waitFor(() => expect(vi.getTimerCount()).toBe(1));
    compteRendu = deClaude('Texte rangé.');
    enRedaction = false;
    act(() => void vi.advanceTimersByTime(10_000));
    expect(await screen.findByText('Texte rangé.')).toBeTruthy();
    await vi.waitFor(() => expect(vi.getTimerCount()).toBe(0));
    const lectures = calls.length;
    act(() => void vi.advanceTimersByTime(60_000));
    expect(calls).toHaveLength(lectures);
    vi.useRealTimers();
  });

  it('un texte arrivé pendant que Marc écrivait se réunit au sien, sans rien effacer', async () => {
    render(<FicheRdv slug="simatis" id="evt-1" />);
    await screen.findByLabelText('Compte rendu');
    ecrire('Mon texte.');
    compteRendu = deClaude('Texte de Claude.');
    enregistrer();
    await screen.findByText(/Les deux textes sont réunis/);
    expect(champ().value).toBe('Texte de Claude.\n\nMon texte.');
    expect(compteRendu.texte).toBe('Texte de Claude.');
    enregistrer();
    await waitFor(() => expect(compteRendu?.texte).toBe('Texte de Claude.\n\nMon texte.'));
    expect(await screen.findByText('Compte rendu fait')).toBeTruthy();
  });

  it('un texte complété depuis ne se marque pas comme relu sans être vu', async () => {
    compteRendu = deClaude('Première partie.');
    render(<FicheRdv slug="simatis" id="evt-1" />);
    await screen.findByText('Première partie.');
    compteRendu = deClaude('Première et seconde parties.');
    fireEvent.click(screen.getByRole('button', { name: 'Marquer comme relu' }));
    await screen.findByText(/vient d’être complété/);
    expect(screen.getByText('Première et seconde parties.')).toBeTruthy();
    expect(compteRendu.nonRelu).toBe(true);
  });

  it('ce qui s’écrit pendant l’enregistrement reste, et repart', async () => {
    render(<FicheRdv slug="simatis" id="evt-1" />);
    await screen.findByLabelText('Compte rendu');
    ecrire('Un');
    enregistrer();
    ecrire('Un deux');
    await waitFor(() => expect(compteRendu?.texte).toBe('Un'));
    await screen.findByText(/^Compte rendu enregistré/);
    expect(champ().value).toBe('Un deux');
    enregistrer();
    await waitFor(() => expect(compteRendu?.texte).toBe('Un deux'));
  });

  it('enregistré mais pas relu : le texte reste à l’écran', async () => {
    render(<FicheRdv slug="simatis" id="evt-1" />);
    await screen.findByLabelText('Compte rendu');
    ecrire('Un');
    coupe = true;
    enregistrer();
    await screen.findByText(/^Compte rendu enregistré/);
    expect(champ().value).toBe('Un');
    coupe = false;
    ecrire('Un, corrigé');
    enregistrer();
    await waitFor(() => expect(compteRendu?.texte).toBe('Un, corrigé'));
  });

  it('garde les notes prises pendant la visio à côté du compte rendu', async () => {
    notes = 'Elle relit le devis.';
    compteRendu = deClaude('Texte rangé.');
    render(<FicheRdv slug="simatis" id="evt-1" />);
    expect(await screen.findByRole('heading', { name: 'Vos notes' })).toBeTruthy();
    expect(screen.getByText('Elle relit le devis.')).toBeTruthy();
  });
});
