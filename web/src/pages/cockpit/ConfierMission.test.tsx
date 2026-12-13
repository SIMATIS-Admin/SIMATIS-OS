// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BrouillonMissionCockpit, ElementProgramme, JourCockpit } from '../../api.js';

const api = vi.hoisted(() => ({
  fetchJourCockpit: vi.fn(),
  choisirMandatDuJour: vi.fn(),
  reorganiserJour: vi.fn(),
  reporterTacheDuJour: vi.fn(),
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

import { Journee } from './Journee.js';

// Données fictives : Mon activité « simatis » et un mandat « mandat-a ».
const aujourdhui = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Paris',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
}).format(new Date());

const tacheMission: ElementProgramme = {
  id: 'tache:t1',
  espace: 'mandat-a',
  genre: 'tache',
  titre: 'Confier une mission : « Rendez-vous » recule',
  debut: null,
  minutes: 45,
  source: { type: 'tache', id: 't1', slug: 'mandat-a' },
  retard: false,
  mission: true,
};
const autreTache: ElementProgramme = {
  ...tacheMission,
  id: 'tache:t2',
  titre: 'Préparer la revue',
  source: { type: 'tache', id: 't2', slug: 'mandat-a' },
  mission: false,
};

const jour = (elements: ElementProgramme[], modif: Partial<JourCockpit> = {}): JourCockpit => ({
  programme: {
    jour: aujourdhui,
    espaceDuJour: 'simatis',
    elements,
    aPlacer: [],
    debordement: [],
    genereAt: '2027-01-22T06:45:00.000Z',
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

const ouvrir = async (elements = [tacheMission, autreTache]) => {
  api.fetchJourCockpit.mockResolvedValue(jour(elements));
  api.fetchObjectifCockpit.mockReturnValue(new Promise(() => undefined));
  api.fetchPipeline.mockReturnValue(new Promise(() => undefined));
  render(<Journee slug="simatis" />);
  return screen.findByRole('region', { name: 'Programme' });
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
    render(<Journee slug="simatis" />);
    const panneau = await screen.findByRole('region', { name: 'Missions confiées' });
    expect(within(panneau).getByText('Comprendre le recul')).toBeTruthy();
    expect(within(panneau).getByText('Faite')).toBeTruthy();
    expect(within(panneau).getByText('Cause trouvée : un poste vacant.')).toBeTruthy();
    expect(within(panneau).getByText('Question du client')).toBeTruthy();
    expect(within(panneau).getByText('Quelle liste utiliser ?')).toBeTruthy();
  });

  it('n’affiche rien tant qu’aucune mission n’a été confiée', async () => {
    api.fetchJourCockpit.mockResolvedValue(jour([]));
    api.fetchObjectifCockpit.mockReturnValue(new Promise(() => undefined));
    api.fetchPipeline.mockReturnValue(new Promise(() => undefined));
    render(<Journee slug="simatis" />);
    await screen.findByRole('region', { name: 'Programme' });
    expect(screen.queryByRole('region', { name: 'Missions confiées' })).toBeNull();
  });
});
