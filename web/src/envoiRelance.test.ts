import { beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({
  createTache: vi.fn(),
  decider: vi.fn(),
  envoyerMailRelanceProspection: vi.fn(),
  marquerTacheFaite: vi.fn(),
  updateTache: vi.fn(),
}));
vi.mock('./api.js', () => api);

import { cloreRelance, decalerRelance, envoyerRelance, type Relance } from './envoiRelance.js';

// Données fictives.
const relance = (r: Partial<Relance> = {}): Relance => ({
  espace: 'mandat-a',
  to: 'camille@exemple.test',
  objet: 'Suite de notre échange',
  corps: 'Bonjour Camille',
  signatureId: 's1',
  fil: 'f1',
  propositionId: 'p1',
  tacheIds: ['t1', 't2'],
  suite: { libelle: 'Relancer par mail dans 14 jours', canal: 'email', jours: 14 },
  action: {
    entreprise: 'Société fictive',
    contactId: 'c1',
    entrepriseId: 'e1',
    opportuniteId: null,
  },
  ...r,
});
const ordre = () =>
  Object.entries(api)
    .flatMap(([nom, f]) => f.mock.invocationCallOrder.map((n) => [n, nom] as const))
    .sort(([a], [b]) => a - b)
    .map(([, nom]) => nom);

beforeEach(() => {
  vi.resetAllMocks();
  api.envoyerMailRelanceProspection.mockResolvedValue({ simulation: false });
  api.decider.mockResolvedValue({});
  api.marquerTacheFaite.mockResolvedValue({ simulation: false });
  api.createTache.mockResolvedValue({});
  api.updateTache.mockResolvedValue({});
});

describe('envoyerRelance', () => {
  it('envoie, range le brouillon, coche les tâches, puis planifie la suite', async () => {
    expect(await envoyerRelance(relance())).toEqual({ etat: 'parti', simulation: false });
    expect(ordre()).toEqual([
      'envoyerMailRelanceProspection',
      'decider',
      'marquerTacheFaite',
      'marquerTacheFaite',
      'createTache',
    ]);
    expect(api.envoyerMailRelanceProspection).toHaveBeenCalledWith('mandat-a', {
      to: 'camille@exemple.test',
      objet: 'Suite de notre échange',
      corps: 'Bonjour Camille',
      signatureId: 's1',
      mode: 'envoi',
      threadId: 'f1',
    });
    expect(api.decider).toHaveBeenCalledWith('mandat-a', 'p1', 'ecarter');
    expect(api.createTache).toHaveBeenCalledWith(
      'mandat-a',
      expect.objectContaining({
        titre: 'Relancer par mail Société fictive',
        type: 'email',
        contactId: 'c1',
        hubspot: false,
      }),
    );
  });

  it('sans fil, sans brouillon, sans suite : rien de plus', async () => {
    await envoyerRelance(
      relance({
        fil: null,
        propositionId: null,
        suite: { libelle: 'Aucune suite', canal: null, jours: 0 },
      }),
    );
    expect(api.envoyerMailRelanceProspection.mock.calls[0]?.[1]).not.toHaveProperty('threadId');
    expect(api.decider).not.toHaveBeenCalled();
    expect(api.createTache).not.toHaveBeenCalled();
  });

  it('refusé avant l’envoi : rien n’est rangé ni coché', async () => {
    api.envoyerMailRelanceProspection.mockRejectedValue(
      Object.assign(new Error('Adresse refusée.'), { status: 400 }),
    );
    expect(await envoyerRelance(relance())).toEqual({ etat: 'refuse', motif: 'Adresse refusée.' });
    expect(ordre()).toEqual(['envoyerMailRelanceProspection']);
  });

  it.each([
    ['connexion coupée', new TypeError('Failed to fetch')],
    ['panne du serveur', Object.assign(new Error('Internal Server Error'), { status: 500 })],
    ['réponse illisible', new SyntaxError('Unexpected token')],
  ])('%s pendant l’envoi : nul ne sait si le mail est parti', async (_, e) => {
    api.envoyerMailRelanceProspection.mockRejectedValue(e);
    expect(await envoyerRelance(relance())).toEqual({ etat: 'incertain' });
  });

  it('écritures réelles fermées : rien ne part, la relance reste à faire', async () => {
    api.envoyerMailRelanceProspection.mockResolvedValue({ simulation: true });
    expect(await envoyerRelance(relance())).toEqual({ etat: 'ferme' });
    expect(ordre()).toEqual(['envoyerMailRelanceProspection']);
  });

  it('parti, mais la suite échoue : ne dit jamais que l’envoi a échoué', async () => {
    api.marquerTacheFaite.mockRejectedValue(new Error('HubSpot ne répond pas.'));
    expect(await envoyerRelance(relance())).toEqual({
      etat: 'sans_suite',
      motif: 'HubSpot ne répond pas.',
    });
    expect(api.createTache).not.toHaveBeenCalled();
  });

  it('un brouillon impossible à ranger n’arrête pas la suite', async () => {
    api.decider.mockRejectedValue(new Error('déjà décidé'));
    expect(await envoyerRelance(relance())).toEqual({ etat: 'parti', simulation: false });
  });

  it('HubSpot en simulation : le dit', async () => {
    api.marquerTacheFaite
      .mockResolvedValueOnce({ simulation: true })
      .mockResolvedValueOnce({ simulation: false });
    expect(await envoyerRelance(relance())).toEqual({ etat: 'parti', simulation: true });
  });
});

describe('sans envoi', () => {
  it('écrit ailleurs : clôt, puis range le brouillon', async () => {
    expect(await cloreRelance(relance(), { mailParti: false })).toEqual({ simulation: false });
    expect(ordre()).toEqual(['marquerTacheFaite', 'marquerTacheFaite', 'createTache', 'decider']);
  });

  it('décale les tâches de sept jours dans l’OS seul', async () => {
    await decalerRelance(relance());
    expect(api.updateTache.mock.calls.map((c) => c[1] as string)).toEqual(['t1', 't2']);
    expect(api.updateTache.mock.calls[0]?.[2]).toMatchObject({ localSeul: true });
  });
});
