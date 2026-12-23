// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PaquetsTri } from './Tri.js';

type Call = { url: string; body: unknown };
let calls: Call[] = [];
let tri: unknown;
let refuses: { id: string; raison: string }[] = [];
let tachesGardees = 0;
let lancement = { lances: 1, refus: null as string | null };

const ligne = (id: string, decision: string, extra: Record<string, unknown> = {}) => ({
  id,
  decision,
  titre: `Entrée ${id}`,
  raison: `Raison ${id}`,
  echeance: null,
  doublonDe: null,
  qui: null,
  reponsePrete: false,
  instance: { slug: 'simatis', nom: 'SIMATIS', couleur: null },
  ...extra,
});
const paquets = () => ({
  proposeLe: '2026-12-22T06:40:00Z',
  total: 6,
  aTrier: 0,
  enCours: false,
  paquets: [
    { decision: 'classer', lignes: [ligne('c1', 'classer'), ligne('c2', 'classer')] },
    {
      decision: 'tache',
      lignes: [ligne('t1', 'tache', { echeance: '2027-01-15T08:00:00Z', qui: 'Camille Fictive' })],
    },
    { decision: 'repondre', lignes: [ligne('r1', 'repondre', { reponsePrete: true })] },
    {
      decision: 'doublon',
      lignes: [
        ligne('d1', 'doublon', {
          doublonDe: { id: 'c1', titre: 'Entrée c1' },
          instance: { slug: 'helioval', nom: 'Helioval', couleur: '#E3A33B' },
        }),
      ],
    },
    { decision: 'a_voir', lignes: [ligne('v1', 'a_voir')] },
  ],
});

function fakeFetch(url: string, init?: { method?: string; body?: string }) {
  const json = (body: unknown) => Promise.resolve(new Response(JSON.stringify(body)));
  if ((init?.method ?? 'GET') === 'GET') return json(tri);
  const body = JSON.parse(init?.body ?? '{}') as { ids?: string[] };
  calls.push({ url: url.replace('/api/i/simatis/inbox/tri', ''), body });
  if (url.endsWith('/lancer')) return json(lancement);
  const faits = (body.ids ?? []).filter((id) => !refuses.some((r) => r.id === id));
  return json({ faits, refuses, tachesGardees });
}

describe('Inbox : paquets du tri', () => {
  let onChange: ReturnType<typeof vi.fn<() => void>>;
  let onOuvrir: ReturnType<typeof vi.fn<(id: string) => void>>;
  const monter = () =>
    render(<PaquetsTri slug="simatis" recharge={0} onChange={onChange} onOuvrir={onOuvrir} />);
  const bouton = (name: string | RegExp) => screen.findByRole('button', { name });

  beforeEach(() => {
    calls = [];
    tri = paquets();
    refuses = [];
    tachesGardees = 0;
    lancement = { lances: 1, refus: null };
    onChange = vi.fn<() => void>();
    onOuvrir = vi.fn<(id: string) => void>();
    vi.stubGlobal('fetch', vi.fn(fakeFetch));
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('ne montre rien quand aucun tri n’attend', async () => {
    tri = { proposeLe: null, total: 0, aTrier: 0, enCours: false, paquets: [] };
    const { container } = monter();
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    expect(container.textContent).toBe('');
  });

  it('annonce le tri et ses paquets, avec leur nombre', async () => {
    monter();
    expect(await screen.findByText('Tri du 22/12 · 6 entrées')).toBeTruthy();
    for (const titre of [
      /À classer sans suite \(2\)/,
      /À transformer en tâche \(1\)/,
      /À répondre vous-même \(1\)/,
      /Doublons \(1\)/,
      /À voir vous-même \(1\)/,
    ])
      expect(screen.getByRole('button', { name: titre })).toBeTruthy();
    // Les paquets sans effet se masquent, ils ne s'acquittent pas.
    expect(screen.queryByRole('button', { name: 'Acquitter : À voir vous-même' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Masquer : À voir vous-même' })).toBeTruthy();
  });

  it('déplie un paquet : raison, échéance proposée, doublon, espace, et ouvre une entrée', async () => {
    monter();
    fireEvent.click(await bouton(/^À transformer en tâche/));
    expect(
      screen.getByText('Camille Fictive · Raison t1 · échéance proposée le 15/01'),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /^Doublons/ }));
    expect(screen.getByText('Raison d1 · double « Entrée c1 »')).toBeTruthy();
    expect(screen.getByText('Helioval')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /^À répondre vous-même/ }));
    expect(screen.getByText('Réponse prête à relire')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Entrée r1' }));
    expect(onOuvrir).toHaveBeenCalledWith('r1');
  });

  it('acquitte un paquet entier, puis annule', async () => {
    monter();
    fireEvent.click(await bouton('Acquitter : À classer sans suite'));
    expect(await screen.findByText('2 entrées classées sans suite.')).toBeTruthy();
    expect(calls).toEqual([{ url: '/acquitter', body: { ids: ['c1', 'c2'] } }]);
    expect(onChange).toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Annuler' }));
    expect(await screen.findByText('2 entrées remises à traiter.')).toBeTruthy();
    expect(calls[1]).toEqual({ url: '/annuler', body: { ids: ['c1', 'c2'] } });
    expect(screen.queryByRole('button', { name: 'Annuler' })).toBeNull();
  });

  it('une ligne décochée sort du tri au lieu d’être acquittée', async () => {
    monter();
    fireEvent.click(await bouton(/^À classer sans suite/));
    fireEvent.click(screen.getByLabelText('Garder dans le paquet : Entrée c2'));
    const acquitter = screen.getByRole('button', { name: 'Acquitter : À classer sans suite' });
    expect(acquitter.textContent).toBe('Acquitter (1)');
    fireEvent.click(acquitter);
    expect(
      await screen.findByText('1 entrée classée sans suite. 1 sortie du tri, laissée à traiter.'),
    ).toBeTruthy();
    expect(calls).toEqual([
      { url: '/acquitter', body: { ids: ['c1'] } },
      { url: '/ecarter', body: { ids: ['c2'] } },
    ]);
  });

  it('dit ce que le serveur a refusé, et ce qui reste d’une tâche à l’annulation', async () => {
    refuses = [{ id: 't1', raison: 'Simulation : rien n’a été écrit.' }];
    monter();
    fireEvent.click(await bouton('Acquitter : À transformer en tâche'));
    expect(
      await screen.findByText('0 tâche créée. 1 non traitée : Simulation : rien n’a été écrit.'),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Annuler' })).toBeNull();
    refuses = [];
    tachesGardees = 1;
    fireEvent.click(screen.getByRole('button', { name: 'Acquitter : À transformer en tâche' }));
    fireEvent.click(await bouton('Annuler'));
    expect(
      await screen.findByText(
        '1 entrée remise à traiter. 1 tâche déjà modifiée ou créée dans le CRM : conservée.',
      ),
    ).toBeTruthy();
  });

  it('masque un paquet qui revient au pilote', async () => {
    monter();
    fireEvent.click(await bouton('Masquer : À voir vous-même'));
    expect(
      await screen.findByText('1 entrée laissée dans la liste, sans proposition.'),
    ).toBeTruthy();
    expect(calls).toEqual([{ url: '/ecarter', body: { ids: ['v1'] } }]);
  });

  it('propose « Trier maintenant » quand des entrées ne sont pas triées', async () => {
    tri = { proposeLe: null, total: 0, aTrier: 3, enCours: false, paquets: [] };
    monter();
    expect(await screen.findByText('3 entrées pas encore triées')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Trier maintenant' }));
    expect(await screen.findByText(/Tri lancé/)).toBeTruthy();
    expect(calls).toEqual([{ url: '/lancer', body: {} }]);
  });

  it('dit pourquoi le tri ne part pas, et n’offre pas de le relancer pendant qu’il tourne', async () => {
    tri = { proposeLe: null, total: 0, aTrier: 3, enCours: false, paquets: [] };
    lancement = { lances: 0, refus: 'Routine en pause : activez-la pour la lancer.' };
    monter();
    fireEvent.click(await bouton('Trier maintenant'));
    expect(await screen.findByText('Routine en pause : activez-la pour la lancer.')).toBeTruthy();
    cleanup();
    tri = { proposeLe: null, total: 0, aTrier: 3, enCours: true, paquets: [] };
    monter();
    expect(await screen.findByText('Tri en cours…')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Trier maintenant' })).toBeNull();
  });
});
