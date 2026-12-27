// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Assistant } from './Assistant.js';

type Call = {
  url: string;
  body: { texte?: string; ids?: string[]; indices?: number[]; mode?: string };
};
let calls: Call[] = [];
let conversation: unknown;
let refus: string | null = null;

const proposition = (statut = 'en_attente', extra: Record<string, unknown> = {}) => ({
  messages: [
    { id: 'm1', de: 'marc', texte: 'Classe les publicités', creeLe: 'x', portee: 3 },
    {
      id: 'm2',
      de: 'claude',
      texte: 'Deux publicités, une relance à garder.',
      creeLe: 'x',
      statut,
      changements: [
        { resume: 'Classer sans suite 2 entrées', titres: ['Publicité A', 'Publicité B'] },
        { resume: 'Passer 1 entrée en priorité 5', titres: ['Relance fictive'] },
      ],
      ...extra,
    },
  ],
  enCours: null,
});

function fakeFetch(url: string, init?: { method?: string; body?: string }) {
  const json = (body: unknown, status = 200) =>
    Promise.resolve(new Response(JSON.stringify(body), { status }));
  if ((init?.method ?? 'GET') === 'GET') return json(conversation);
  calls.push({
    url: url.replace('/api/i/simatis/inbox/assistant', ''),
    body: JSON.parse(init?.body ?? '{}') as Call['body'],
  });
  if (refus) return json({ error: refus }, 409);
  if (url.endsWith('/appliquer'))
    return json({
      conversation: proposition('appliquee', { appliquees: [0], bilan: '2 entrées classées.' }),
      bilan: '2 entrées classées sans suite.',
      annulable: ['a', 'b'],
    });
  if (url.endsWith('/ecarter')) return json(proposition('ecartee'));
  if (url.endsWith('/vider') || url.endsWith('/annuler'))
    return json({ messages: [], enCours: null });
  return json({
    messages: [{ id: 'm1', de: 'marc', texte: 'x', creeLe: 'x', portee: 2 }],
    enCours: { demandeLe: 'x' },
  });
}

describe('Inbox : assistant sur un lot', () => {
  const onApplique = vi.fn();
  const monter = (ids = ['a', 'b'], selection = false) =>
    render(<Assistant slug="simatis" ids={ids} selection={selection} onApplique={onApplique} />);

  beforeEach(() => {
    calls = [];
    refus = null;
    conversation = { messages: [], enCours: null };
    onApplique.mockClear();
    localStorage.clear();
    vi.stubGlobal('fetch', vi.fn(fakeFetch));
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('envoie la consigne avec le lot affiché, puis attend Claude', async () => {
    monter();
    expect(await screen.findByLabelText('Consigne · 2 entrées affichées')).toBeTruthy();
    const envoyer = screen.getByRole<HTMLButtonElement>('button', { name: 'Demander à Claude' });
    expect(envoyer.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(/Consigne/), { target: { value: 'Classe tout' } });
    fireEvent.click(envoyer);
    expect((await screen.findByRole('status')).textContent).toMatch(/Claude réfléchit/);
    expect(calls).toEqual([
      { url: '', body: { texte: 'Classe tout', ids: ['a', 'b'], mode: 'lot' } },
    ]);
    fireEvent.click(screen.getByRole('button', { name: 'Annuler' }));
    await waitFor(() => expect(screen.queryByRole('status')).toBeNull());
    expect(calls[1]?.url).toBe('/annuler');
  });

  it('dit sur quoi porte la consigne : la sélection, ou rien à l’écran', async () => {
    const vue = monter(['a'], true);
    expect(await screen.findByLabelText('Consigne · 1 entrée sélectionnée')).toBeTruthy();
    vue.unmount();
    monter([]);
    fireEvent.change(await screen.findByLabelText('Consigne · Aucune entrée à l’écran'), {
      target: { value: 'x' },
    });
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: 'Demander à Claude' }).disabled,
    ).toBe(true);
  });

  it('refuse un lot de plus de 200 entrées', async () => {
    monter(Array.from({ length: 201 }, (_, i) => `e${i}`));
    fireEvent.change(await screen.findByLabelText(/Consigne/), { target: { value: 'x' } });
    expect(screen.getByText(/Plus de 200 entrées/)).toBeTruthy();
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: 'Demander à Claude' }).disabled,
    ).toBe(true);
  });

  it('applique les changements cochés et prévient l’Inbox', async () => {
    conversation = proposition();
    monter();
    expect(await screen.findByText('Deux publicités, une relance à garder.')).toBeTruthy();
    expect(screen.getByText('Sur 3 entrées')).toBeTruthy();
    expect(screen.getByText('Publicité B')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('Passer 1 entrée en priorité 5'));
    fireEvent.click(screen.getByRole('button', { name: 'Appliquer (1)' }));
    await waitFor(() =>
      expect(onApplique).toHaveBeenCalledWith('2 entrées classées sans suite.', ['a', 'b']),
    );
    expect(calls).toEqual([{ url: '/m2/appliquer', body: { indices: [0] } }]);
    expect(await screen.findByText('2 entrées classées.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Appliquer/ })).toBeNull();
  });

  it('écarte une proposition, et efface la conversation', async () => {
    conversation = proposition();
    monter();
    fireEvent.click(await screen.findByRole('button', { name: 'Écarter' }));
    expect(await screen.findByText('Écarté.')).toBeTruthy();
    expect(onApplique).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Effacer' }));
    await waitFor(() => expect(screen.queryByText('Classe les publicités')).toBeNull());
    expect(calls.map((c) => c.url)).toEqual(['/m2/ecarter', '/vider']);
  });

  it('montre l’échec de Claude et le refus du serveur', async () => {
    conversation = { messages: [], enCours: null, erreur: 'Claude n’a pas pu répondre.' };
    monter();
    expect((await screen.findByRole('alert')).textContent).toBe('Claude n’a pas pu répondre.');
    refus = 'Claude répond encore : patientez un instant.';
    fireEvent.change(screen.getByLabelText(/Consigne/), { target: { value: 'x' } });
    fireEvent.click(screen.getByRole('button', { name: 'Demander à Claude' }));
    await waitFor(() =>
      expect(screen.getAllByRole('alert').map((a) => a.textContent)).toContain(refus),
    );
  });

  it('adresse la consigne à l’entrée ouverte quand on le choisit', async () => {
    render(
      <Assistant
        slug="simatis"
        ids={['a', 'b']}
        selection={false}
        entree={{ id: 'b', titre: 'Question fictive' }}
        onApplique={onApplique}
      />,
    );
    expect(await screen.findByLabelText('Consigne · 2 entrées affichées')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'L’entrée ouverte' }));
    expect(screen.getByLabelText('Consigne · l’entrée ouverte')).toBeTruthy();
    expect(screen.getByText(/« Question fictive »/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/Consigne/), { target: { value: 'Réponds' } });
    fireEvent.click(screen.getByRole('button', { name: 'Demander à Claude' }));
    await screen.findByRole('status');
    expect(calls).toEqual([{ url: '', body: { texte: 'Réponds', ids: ['b'], mode: 'entree' } }]);
  });

  it('ne propose pas l’entrée ouverte quand il n’y en a pas', async () => {
    monter();
    await screen.findByLabelText(/Consigne/);
    expect(screen.queryByRole('button', { name: 'L’entrée ouverte' })).toBeNull();
  });

  it('montre la réponse rédigée avant de la ranger', async () => {
    conversation = {
      messages: [
        { id: 'm1', de: 'marc', texte: 'Réponds', creeLe: 'x', entree: 'Question fictive' },
        {
          id: 'm2',
          de: 'claude',
          texte: 'Voici une réponse.',
          creeLe: 'x',
          statut: 'en_attente',
          changements: [
            {
              resume: 'Ranger cette réponse dans l’entrée',
              titres: ['Question fictive'],
              operation: { op: 'reponse', objet: 'Re : question', texte: 'Bonjour Camille,' },
            },
          ],
        },
      ],
      enCours: null,
    };
    monter();
    expect(await screen.findByText('Sur l’entrée « Question fictive »')).toBeTruthy();
    expect(screen.getByText('Objet : Re : question')).toBeTruthy();
    expect(screen.getByText('Bonjour Camille,')).toBeTruthy();
    expect(screen.queryByText(/Voir l’entrée/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Appliquer (1)' }));
    await waitFor(() => expect(onApplique).toHaveBeenCalled());
  });

  it('se replie et s’en souvient', async () => {
    const vue = monter();
    await screen.findByLabelText(/Consigne/);
    fireEvent.click(screen.getByRole('button', { name: 'Assistant Claude' }));
    expect(screen.queryByLabelText(/Consigne/)).toBeNull();
    vue.unmount();
    monter();
    expect(
      screen.getByRole('button', { name: 'Assistant Claude' }).getAttribute('aria-expanded'),
    ).toBe('false');
  });
});
