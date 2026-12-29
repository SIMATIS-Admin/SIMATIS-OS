// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Client } from './cockpit/Client.js';
import type { Enchainer } from './cockpit/Enchainer.js';

const api = vi.hoisted(() => ({
  fetchCockpitClient: vi.fn(),
  fetchCompteurRdv: vi.fn(),
  fetchJourCockpit: vi.fn(),
  fetchPipeline: vi.fn(),
}));
vi.mock('../api.js', () => api);
// Les écrans factices rendent ce que le cockpit leur confie.
type Confie = Omit<Parameters<typeof Client>[0], 'nom'>;
const confie = ({ dansBoite, aConfirmer, rubriques }: Confie) => (
  <>
    <p>3 entrées {dansBoite}</p>
    <p>{aConfirmer} à confirmer</p>
    <ul aria-label="Rubriques">
      {rubriques.map((r) => (
        <li key={r.id}>{r.titre}</li>
      ))}
    </ul>
  </>
);
vi.mock('./cockpit/Aujourdhui.js', () => ({
  Aujourdhui: (p: Confie) => (
    <>
      <p>Aujourd’hui de {p.slug}</p>
      {confie(p)}
    </>
  ),
}));
vi.mock('./cockpit/Client.js', () => ({
  Client: ({ nom, ...p }: Parameters<typeof Client>[0]) => (
    <>
      <p>
        Cockpit de {nom} ({p.slug})
      </p>
      {confie(p)}
    </>
  ),
}));
vi.mock('./cockpit/Enchainer.js', () => ({
  Enchainer: ({ slug, lot, lire }: Parameters<typeof Enchainer>[0]) => {
    void lire(slug, '2027-01-12');
    return (
      <p>
        Relances {lot} de {slug}
      </p>
    );
  },
}));

import { Cockpit } from './Cockpit.js';

const RUBRIQUES = [
  'État commercial',
  'Relances',
  'Activité récente',
  'Prospection du jour',
  'Enregistrements',
];

describe('Cockpit', () => {
  afterEach(() => {
    cleanup();
    vi.resetAllMocks();
  });

  it.each([
    ['Mon activité', { slug: 'simatis', propre: true }, 'Aujourd’hui de simatis'],
    ['un client', { slug: 'mandat-a', nom: 'Mandat Alpha' }, 'Cockpit de Mandat Alpha (mandat-a)'],
  ])(
    'confie à l’écran de %s les rendez-vous à confirmer et les cinq rubriques',
    async (_, props, titre) => {
      api.fetchCompteurRdv.mockResolvedValue(2);
      render(<Cockpit {...props} />);
      expect(await screen.findByText('2 à confirmer')).toBeTruthy();
      expect(screen.getByText(titre)).toBeTruthy();
      expect(screen.getAllByRole('listitem').map((l) => l.textContent)).toEqual(RUBRIQUES);
      expect(screen.getByText('3 entrées dans l’Inbox')).toBeTruthy();
      // Rien de tout cela ne se charge avant d'être ouvert.
      expect(api.fetchPipeline).not.toHaveBeenCalled();
    },
  );

  it('déroule les relances d’un client à partir de son propre jour', () => {
    api.fetchCompteurRdv.mockRejectedValue(new Error('hors ligne'));
    render(<Cockpit slug="mandat-a" enchainer="relances" />);
    expect(screen.getByText('Relances relances de mandat-a')).toBeTruthy();
    expect(api.fetchCockpitClient).toHaveBeenCalledWith('mandat-a');
    expect(api.fetchJourCockpit).not.toHaveBeenCalled();
    cleanup();
    render(<Cockpit slug="simatis" propre enchainer="relances" />);
    expect(api.fetchJourCockpit).toHaveBeenCalledWith('simatis', '2027-01-12');
  });
});
