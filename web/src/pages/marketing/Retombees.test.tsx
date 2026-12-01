// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Retombees } from './Retombees.js';

type Call = { url: string; method: string; body: unknown };
let calls: Call[] = [];

const publication = { id: 'p1', jour: '2026-12-02', theme: 'Terrain', extrait: 'Après le salon' };
const reaction = (id: string, plus: object = {}) => ({
  id,
  prenom: 'Claire',
  nom: 'Exemple',
  entreprise: 'Atelier Fictif',
  type: 'commentaire',
  reagiLe: '2026-12-03',
  opportuniteId: null,
  rdv: false,
  publication,
  ...plus,
});
const vue = {
  compteurs: { publications: 4, personnes: 3, auRadar: 2, rdv: 1 },
  themes: [{ theme: 'Terrain', publications: 4, reactions: 3, rdv: 1 }],
  reactions: [
    reaction('a'),
    reaction('b', { nom: 'Modèle', opportuniteId: 'o1' }),
    reaction('c', { nom: 'Démo', opportuniteId: 'o2', rdv: true }),
  ],
  publications: [publication],
};

beforeEach(() => {
  calls = [];
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      calls.push({ url, method, body: init?.body ? JSON.parse(init.body as string) : null });
      const lu = url.includes('/contacts?')
        ? [
            {
              id: 'k1',
              nom: 'Claire Exemple',
              fonction: 'Dirigeante',
              entreprise: 'Atelier Fictif',
            },
          ]
        : method === 'GET'
          ? vue
          : {};
      return Promise.resolve(new Response(JSON.stringify(lu)));
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const afficher = async () => {
  render(<Retombees slug="moi" />);
  await screen.findByRole('row', { name: /Claire Exemple/ });
};
const envois = () => calls.filter((c) => c.method !== 'GET');
const ligne = (nom: RegExp) => within(screen.getByRole('row', { name: nom }));

describe('Marketing : écran Retombées', () => {
  it('montre les compteurs, les suites et le détail par thème', async () => {
    await afficher();
    expect(screen.getByText('Rendez-vous', { selector: 'span' }).previousSibling?.textContent).toBe(
      '1',
    );
    expect(ligne(/Claire Modèle/).getByRole('link', { name: 'Au Radar' })).toBeTruthy();
    expect(ligne(/Claire Démo/).getByText('Rendez-vous pris')).toBeTruthy();
    expect(screen.getByRole('row', { name: 'Terrain 4 3 1' })).toBeTruthy();
  });

  it('envoie une personne au Radar', async () => {
    await afficher();
    fireEvent.click(ligne(/Claire Exemple/).getByRole('button', { name: 'Envoyer au Radar' }));
    await waitFor(() => expect(envois()[0]?.url).toBe('/api/i/moi/marketing/reactions/a/radar'));
  });

  it('note une réaction à partir d’un contact connu', async () => {
    await afficher();
    fireEvent.click(screen.getByRole('button', { name: '+ Quelqu’un a réagi' }));
    fireEvent.change(screen.getByLabelText('Nom'), { target: { value: 'Exem' } });
    fireEvent.click(await screen.findByRole('button', { name: /Reprendre Claire Exemple/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() =>
      expect(envois()[0]).toMatchObject({
        url: '/api/i/moi/marketing/reactions',
        body: {
          publicationId: 'p1',
          type: 'commentaire',
          prenom: '',
          nom: 'Claire Exemple',
          entreprise: 'Atelier Fictif',
          fonction: 'Dirigeante',
          contactId: 'k1',
        },
      }),
    );
  });
});
