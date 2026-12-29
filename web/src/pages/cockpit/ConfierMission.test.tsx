// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BrouillonMissionCockpit, CandidatCockpit, JourCockpit } from '../../api.js';

const api = vi.hoisted(() => ({
  fetchJourCockpit: vi.fn(),
  choisirMandatDuJour: vi.fn(),
  fetchSemaineCockpit: vi.fn(),
  recalculerSemaine: vi.fn(),
  validerSemaine: vi.fn(),
  marquerSeance: vi.fn(),
  marquerTacheFaite: vi.fn(),
  marquerSujetTraite: vi.fn(),
  fetchObjectifCockpit: vi.fn(),
  fetchPipeline: vi.fn(),
  fetchBrouillonMission: vi.fn(),
  confierMissionCockpit: vi.fn(),
}));
vi.mock('../../api.js', () => api);

import { Aujourdhui } from './Aujourdhui.js';

// Données fictives : Mon activité « simatis » et un mandat « mandat-a ».
const tacheMission: CandidatCockpit = {
  id: 'tache:t1',
  genre: 'tache',
  sourceId: 't1',
  espace: 'mandat-a',
  titre: 'Confier une mission : « Rendez-vous » recule',
  minutes: 45,
  estimee: false,
  urgence: null,
  echeance: null,
  mission: true,
};
const autreTache: CandidatCockpit = {
  ...tacheMission,
  id: 'tache:t2',
  sourceId: 't2',
  titre: 'Préparer la revue',
  mission: false,
};
const dans = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString();

const jour = (elements: CandidatCockpit[], modif: Partial<JourCockpit> = {}): JourCockpit => ({
  programme: { espaceDuJour: 'simatis' },
  attente: {
    inbox: { n: 0, natures: {}, proposees: 0 },
    mails: { n: 0, noms: [] },
    campagnes: [],
  },
  anciennes: 0,
  selection: {
    candidats: elements,
    enCours: null,
    faits: [],
    agenda: [],
    heures: { debut: dans(-60), fin: dans(300) },
    off: false,
    relances: {},
    reporterAu: '2027-01-25',
  },
  presence: { slug: null, inconnus: [], autres: [] },
  agenda: 'ok',
  ouJenSuis: {
    rythme: null,
    raison: 'Objectif non réglé',
    reel: { mails: 0, demandes: 0, reponses: 0, rdv: 0, propositions: 0, signes: 0 },
    actifs: { nombre: 0, recurrentMensuel: 0, panier: null },
    objectifMensuel: 0,
    exceptionnelsDuMois: 0,
    taux: [],
    temps: {
      semaine: { debut: '2027-01-18', fin: '2027-01-24', espaces: [] },
      mois: { debut: '2027-01-01', fin: '2027-01-31', espaces: [] },
    },
  },
  seancesFaites: [],
  mandats: [{ slug: 'mandat-a', nom: 'Mandat Alpha', nomAgenda: null }],
  mandatChoisi: null,
  missions: [],
  ...modif,
});

const brouillon = (
  partenaires: BrouillonMissionCockpit['partenaires'],
): BrouillonMissionCockpit => ({
  tacheId: 't1',
  mandat: { slug: 'mandat-a', nom: 'Mandat Alpha' },
  titre: 'Comprendre le recul : « Rendez-vous »',
  consigne: 'Notre indicateur « Rendez-vous » recule : 6.',
  partenaires,
});

const Ecran = () => (
  <Aujourdhui slug="simatis" dansBoite="dans l’Inbox" aConfirmer={0} rubriques={[]} />
);
const ouvrirMissions = async () => {
  await screen.findByRole('region', { name: /^À faire/ });
  fireEvent.click(screen.getByRole('button', { name: 'Plus' }));
  fireEvent.click(screen.getByRole('button', { name: 'Missions confiées' }));
};

const ouvrir = async (elements = [tacheMission, autreTache]) => {
  api.fetchJourCockpit.mockResolvedValue(jour(elements));
  api.fetchObjectifCockpit.mockReturnValue(new Promise(() => undefined));
  api.fetchPipeline.mockReturnValue(new Promise(() => undefined));
  render(<Ecran />);
  return screen.findByRole('region', { name: /^À faire/ });
};

describe('Confier la mission depuis le cockpit', () => {
  afterEach(() => {
    cleanup();
    vi.resetAllMocks();
  });

  it('le bouton n’apparaît que sur la tâche de mission', async () => {
    const programme = await ouvrir();
    expect(within(programme).getAllByRole('button', { name: /Confier la mission/ })).toHaveLength(
      1,
    );
    expect(
      within(programme).getByRole('button', {
        name: 'Confier la mission : Confier une mission : « Rendez-vous » recule',
      }),
    ).toBeTruthy();
  });

  it('ouvre le texte de départ, laisse le corriger, envoie la mission puis recharge le programme', async () => {
    api.fetchBrouillonMission.mockResolvedValue(
      brouillon([{ id: 'p1', nom: 'Alpes OS · Essai', mode: 'client' }]),
    );
    api.confierMissionCockpit.mockResolvedValue({ mission: 'm1', etat: 'submitted', titre: 'x' });
    const programme = await ouvrir();
    fireEvent.click(within(programme).getByRole('button', { name: /Confier la mission/ }));

    const fenetre = await screen.findByRole('dialog', { name: 'Confier la mission' });
    expect(api.fetchBrouillonMission).toHaveBeenCalledWith('simatis', 'mandat-a', 't1');
    const titre = await within(fenetre).findByLabelText('Titre');
    expect((titre as HTMLInputElement).value).toBe('Comprendre le recul : « Rendez-vous »');
    expect(within(fenetre).getByText('Alpes OS · Essai')).toBeTruthy();
    const consigne = within(fenetre).getByLabelText<HTMLTextAreaElement>('Consigne');
    expect(consigne.value).toContain('recule : 6');
    fireEvent.change(consigne, { target: { value: 'Pouvez-vous regarder la cause ?' } });

    api.fetchJourCockpit.mockClear();
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Envoyer la mission' }));
    await waitFor(() =>
      expect(api.confierMissionCockpit).toHaveBeenCalledWith('simatis', {
        espace: 'mandat-a',
        tacheId: 't1',
        partenaireId: 'p1',
        titre: 'Comprendre le recul : « Rendez-vous »',
        consigne: 'Pouvez-vous regarder la cause ?',
      }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(api.fetchJourCockpit).toHaveBeenCalledTimes(1);
  });

  it('propose de choisir l’équipe quand le mandat en a plusieurs', async () => {
    api.fetchBrouillonMission.mockResolvedValue(
      brouillon([
        { id: 'p1', nom: 'Alpes OS · Essai', mode: 'client' },
        { id: 'p2', nom: 'Autre équipe', mode: 'partenaire' },
      ]),
    );
    api.confierMissionCockpit.mockResolvedValue({ mission: 'm1', etat: 'submitted', titre: 'x' });
    const programme = await ouvrir();
    fireEvent.click(within(programme).getByRole('button', { name: /Confier la mission/ }));
    const fenetre = await screen.findByRole('dialog', { name: 'Confier la mission' });
    const choix = await within(fenetre).findByLabelText('Équipe qui reçoit la mission');
    fireEvent.change(choix, { target: { value: 'p2' } });
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Envoyer la mission' }));
    await waitFor(() =>
      expect(api.confierMissionCockpit).toHaveBeenCalledWith(
        'simatis',
        expect.objectContaining({ partenaireId: 'p2' }),
      ),
    );
  });

  it('sans équipe connectée, explique quoi faire et ne propose pas d’envoyer', async () => {
    api.fetchBrouillonMission.mockResolvedValue(brouillon([]));
    const programme = await ouvrir();
    fireEvent.click(within(programme).getByRole('button', { name: /Confier la mission/ }));
    const fenetre = await screen.findByRole('dialog', { name: 'Confier la mission' });
    expect(await within(fenetre).findByText(/Aucune équipe n'est connectée/)).toBeTruthy();
    expect(within(fenetre).queryByRole('button', { name: 'Envoyer la mission' })).toBeNull();
  });

  it('garde la fenêtre ouverte et montre le refus du serveur', async () => {
    api.fetchBrouillonMission.mockResolvedValue(
      brouillon([{ id: 'p1', nom: 'Alpes OS · Essai', mode: 'client' }]),
    );
    api.confierMissionCockpit.mockRejectedValue(new Error('Cette mission est déjà confiée'));
    const programme = await ouvrir();
    fireEvent.click(within(programme).getByRole('button', { name: /Confier la mission/ }));
    const fenetre = await screen.findByRole('dialog', { name: 'Confier la mission' });
    await within(fenetre).findByLabelText('Titre');
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Envoyer la mission' }));
    expect(await within(fenetre).findByText('Cette mission est déjà confiée')).toBeTruthy();
    expect(
      within(fenetre).getByRole<HTMLButtonElement>('button', { name: 'Envoyer la mission' })
        .disabled,
    ).toBe(false);
  });
});

describe('Missions confiées dans le cockpit', () => {
  afterEach(() => {
    cleanup();
    vi.resetAllMocks();
  });

  it('liste les missions avec leur état et le dernier message du client', async () => {
    api.fetchJourCockpit.mockResolvedValue(
      jour([], {
        missions: [
          {
            id: 'm1',
            mandat: 'mandat-a',
            mandatNom: 'Mandat Alpha',
            titre: 'Comprendre le recul',
            partenaire: 'Alpes OS · Essai',
            etat: 'completed',
            dernierMessage: 'Cause trouvée : un poste vacant.',
            majLe: '2027-01-22T10:00:00.000Z',
          },
          {
            id: 'm2',
            mandat: 'mandat-a',
            mandatNom: 'Mandat Alpha',
            titre: 'Relancer les anciens clients',
            partenaire: 'Alpes OS · Essai',
            etat: 'input-required',
            dernierMessage: 'Quelle liste utiliser ?',
            majLe: '2027-01-21T10:00:00.000Z',
          },
        ],
      }),
    );
    api.fetchObjectifCockpit.mockReturnValue(new Promise(() => undefined));
    api.fetchPipeline.mockReturnValue(new Promise(() => undefined));
    render(<Ecran />);
    await ouvrirMissions();
    const panneau = await screen.findByRole('region', { name: 'Missions confiées' });
    expect(within(panneau).getByText('Comprendre le recul')).toBeTruthy();
    expect(within(panneau).getByText('Faite')).toBeTruthy();
    expect(within(panneau).getByText('Cause trouvée : un poste vacant.')).toBeTruthy();
    expect(within(panneau).getByText('Question du client')).toBeTruthy();
    expect(within(panneau).getByText('Quelle liste utiliser ?')).toBeTruthy();
  });

  it('dit quand aucune mission n’a été confiée', async () => {
    api.fetchJourCockpit.mockResolvedValue(jour([]));
    api.fetchObjectifCockpit.mockReturnValue(new Promise(() => undefined));
    api.fetchPipeline.mockReturnValue(new Promise(() => undefined));
    render(<Ecran />);
    await ouvrirMissions();
    expect(screen.getByText('Aucune mission confiée en ce moment.')).toBeTruthy();
  });
});
