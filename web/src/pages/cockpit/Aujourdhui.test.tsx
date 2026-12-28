// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BilanRoutines, CandidatCockpit, JourCockpit, SelectionCockpit } from '../../api.js';

const api = vi.hoisted(() => ({
  annulerReportDuJour: vi.fn(),
  changerDureeTache: vi.fn(),
  choisirMandatDuJour: vi.fn(),
  createTache: vi.fn(),
  envoyerMailRelanceProspection: vi.fn(),
  fetchBilanRoutines: vi.fn(),
  fetchBrouillonsPrepares: vi.fn(),
  fetchFiche: vi.fn(),
  fetchJourCockpit: vi.fn(),
  fetchMailsFiche: vi.fn(),
  fetchMasqueesRelance: vi.fn(),
  fetchProspection: vi.fn(),
  fetchSemaineCockpit: vi.fn(),
  fetchTaches: vi.fn(),
  decider: vi.fn(),
  lancerRoutine: vi.fn(),
  marquerSeance: vi.fn(),
  marquerSujetTraite: vi.fn(),
  marquerTacheFaite: vi.fn(),
  masquerRelance: vi.fn(),
  mettreEnCours: vi.fn(),
  reconnecterClaude: vi.fn(),
  remettreSujet: vi.fn(),
  reporterTachesDuJour: vi.fn(),
  updateTache: vi.fn(),
}));
vi.mock('../../api.js', () => api);

import { Aujourdhui } from './Aujourdhui.js';

// Mardi 12 janvier 2027, 10 h à Paris. Données fictives.
const JOUR = '2027-01-12';
const a = (heure: string) => `${JOUR}T${heure}:00.000Z`;
const carte = (id: string, c: Partial<CandidatCockpit> = {}): CandidatCockpit => ({
  id: `tache:${id}`,
  genre: 'tache',
  sourceId: id,
  espace: 'simatis',
  titre: `Tâche ${id}`,
  minutes: 15,
  estimee: false,
  urgence: null,
  echeance: a('11:00'),
  echeanceChoisie: false,
  ...c,
});
const jour = (
  selection: Partial<SelectionCockpit> = {},
  modif: Partial<JourCockpit> = {},
): JourCockpit => ({
  programme: { espaceDuJour: 'simatis' },
  selection: {
    candidats: [],
    enCours: null,
    faits: [],
    agenda: [],
    heures: { debut: a('07:30'), fin: a('17:00') },
    off: false,
    reporterAu: '2027-01-14',
    relances: {},
    ...selection,
  },
  presence: { slug: null, inconnus: [], autres: [] },
  agenda: 'ok',
  ouJenSuis: {
    rythme: null,
    reel: { mails: 0, demandes: 0, reponses: 0, rdv: 0, propositions: 0, signes: 0 },
    actifs: { nombre: 2, recurrentMensuel: 0, panier: null },
    objectifMensuel: 0,
    exceptionnelsDuMois: 0,
    taux: [],
    temps: {
      semaine: { debut: JOUR, fin: JOUR, espaces: [] },
      mois: { debut: JOUR, fin: JOUR, espaces: [] },
    },
  },
  seancesFaites: [],
  mandats: [{ slug: 'mandat-a', nom: 'Mandat Alpha', nomAgenda: null }],
  mandatChoisi: null,
  missions: [],
  ...modif,
});
const RDV = { titre: 'Point fictif', debut: a('09:50'), fin: a('10:30'), reserve: false };

const onInbox = vi.fn();
const afficher = async (j: JourCockpit = jour(), aConfirmer = 0) => {
  api.fetchJourCockpit.mockResolvedValue(j);
  render(
    <Aujourdhui
      slug="simatis"
      inbox={{ nom: 'Inbox', etat: '3 à traiter' }}
      onInbox={onInbox}
      aConfirmer={aConfirmer}
      rubriques={[{ id: 'relances', titre: 'Relances', contenu: <p>Relances du jour</p> }]}
    />,
  );
  await screen.findByRole('region', { name: /^À faire/ });
};
const aFaire = () => screen.getByRole('region', { name: /^À faire/ });
const enCours = () => screen.getByRole('region', { name: 'En cours' });
const titres = () =>
  [...aFaire().querySelectorAll('.aj-carte:not(.secondaire) .aj-titre')].map((t) => t.textContent);
const bouton = (name: string | RegExp) => screen.getByRole('button', { name });

describe('Aujourdhui', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(a('09:00')) });
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.resetAllMocks();
    location.hash = '';
  });

  it('présélectionne le temps jusqu’au prochain rendez-vous et n’y met que ce qui tient', async () => {
    await afficher(
      jour({
        agenda: [{ ...RDV, titre: 'B - Marc', debut: a('08:00'), reserve: true }, RDV],
        candidats: [carte('1', { minutes: 30 }), carte('2', { minutes: 45 }), carte('3')],
      }),
    );
    expect(api.fetchJourCockpit).toHaveBeenCalledWith('simatis', JOUR);
    expect(bouton("Jusqu'à 10 h 50 (50 min)").getAttribute('aria-pressed')).toBe('true');
    expect(titres()).toEqual(['Tâche 1', 'Tâche 3']);
    expect(bouton('Plus tard (1)').getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(bouton('15 min'));
    expect(titres()).toEqual(['Tâche 3']);
    expect(bouton(/^Prochain rendez-vous à 10 h 50/).textContent).toContain('Point fictif');
  });

  it('pendant un rendez-vous, le dit et compte à partir de sa fin', async () => {
    vi.setSystemTime(new Date(a('10:00')));
    await afficher(jour({ agenda: [RDV], candidats: [carte('1')] }));
    expect(bouton(/^En ce moment, jusqu'à 11 h 30/)).toBeTruthy();
    expect(screen.getByText('Après le rendez-vous, à 11 h 30')).toBeTruthy();
    expect(bouton("Jusqu'à 18 h (6 h 30)")).toBeTruthy();
  });

  it('« Commencer » met la carte en cours sans changer d’écran ; un double clic compte une fois', async () => {
    const c = carte('1', { fiche: '#/mandat-a/fiche/contact/c1', espace: 'mandat-a' });
    await afficher(jour({ candidats: [c] }));
    api.mettreEnCours.mockResolvedValue({});
    api.fetchJourCockpit.mockResolvedValue(jour({ enCours: { ...c, depuis: a('09:00') } }));
    fireEvent.click(bouton('Commencer : Tâche 1'));
    fireEvent.click(bouton('Commencer : Tâche 1'));
    expect(await within(enCours()).findByText('Commencé à 10 h, 15 min prévues')).toBeTruthy();
    expect(api.mettreEnCours).toHaveBeenCalledTimes(1);
    expect(api.mettreEnCours).toHaveBeenCalledWith('simatis', JOUR, 'tache:1');
    expect(within(enCours()).getByText('Mandat Alpha')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Ouvrir la fiche' }).getAttribute('href')).toBe(
      '#/mandat-a/fiche/contact/c1',
    );
    expect(location.hash).toBe('');
  });

  it('commencer une autre carte remet la première à faire, le dit, et s’annule', async () => {
    await afficher(
      jour({ candidats: [carte('2')], enCours: { ...carte('1'), depuis: a('08:55') } }),
    );
    api.mettreEnCours.mockResolvedValue({});
    fireEvent.click(bouton('Commencer : Tâche 2'));
    expect(await screen.findByText('Remise à faire : Tâche 1')).toBeTruthy();
    fireEvent.click(bouton('Annuler'));
    await waitFor(() =>
      expect(api.mettreEnCours).toHaveBeenLastCalledWith('simatis', JOUR, 'tache:1'),
    );
  });

  it('une séance s’ouvre dans son écran et passe en cours', async () => {
    const seance = carte('mails', {
      id: 'seance:simatis:mails',
      genre: 'seance',
      titre: 'Mails de prospection',
      objectif: 12,
      ecran: '#/simatis/prospection',
    });
    await afficher(jour({ candidats: [seance] }));
    expect(screen.getByText('12 mails')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Reporter/ })).toBeNull();
    api.mettreEnCours.mockResolvedValue({});
    fireEvent.click(bouton('Ouvrir la prospection : Mails de prospection'));
    await waitFor(() => expect(location.hash).toBe('#/simatis/prospection'));
    expect(api.mettreEnCours).toHaveBeenCalledWith('simatis', JOUR, 'seance:simatis:mails');
  });

  it('« Terminé » coche dans l’espace de la tâche, et s’annule', async () => {
    await afficher(jour({ candidats: [carte('1', { espace: 'mandat-a' })] }));
    // La vraie réponse du serveur, où « simulation » est présent mais faux.
    api.marquerTacheFaite.mockResolvedValue({ tache: {}, simulation: false });
    api.updateTache.mockResolvedValue({});
    api.fetchJourCockpit.mockResolvedValue(jour());
    fireEvent.click(screen.getByRole('checkbox', { name: 'Fait : Tâche 1' }));
    expect(await screen.findByText('Terminé : Tâche 1')).toBeTruthy();
    expect(api.marquerTacheFaite).toHaveBeenCalledWith('mandat-a', '1');
    expect(screen.getByText("Tout est fait pour aujourd'hui.")).toBeTruthy();
    fireEvent.click(bouton('Annuler'));
    await waitFor(() =>
      expect(api.updateTache).toHaveBeenCalledWith('mandat-a', '1', { fait: false }),
    );
  });

  it('dit quand HubSpot n’a pas été modifié (simulation), et quand il refuse', async () => {
    await afficher(jour({ candidats: [carte('1')] }));
    api.marquerTacheFaite.mockResolvedValueOnce({ tache: {}, simulation: true });
    fireEvent.click(screen.getByRole('checkbox', { name: 'Fait : Tâche 1' }));
    expect(await screen.findByText(/^Terminé dans l'OS seulement/)).toBeTruthy();
    // La rouvrir passerait par HubSpot : rien d'impossible n'est proposé.
    expect(screen.queryByRole('button', { name: 'Annuler' })).toBeNull();
    await waitFor(() => expect(screen.getByRole<HTMLInputElement>('checkbox').checked).toBe(false));
    api.marquerTacheFaite.mockRejectedValueOnce(new Error('Refusé par HubSpot'));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Fait : Tâche 1' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Refusé par HubSpot');
    expect(titres()).toEqual(['Tâche 1']);
  });

  it('une annulation refusée se dit', async () => {
    await afficher(jour({ candidats: [carte('1')] }));
    api.marquerTacheFaite.mockResolvedValue({ tache: {}, simulation: false });
    api.updateTache.mockResolvedValue({ simulation: true, message: 'Simulation : rien écrit.' });
    fireEvent.click(screen.getByRole('checkbox', { name: 'Fait : Tâche 1' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Annuler' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Simulation : rien écrit.');
  });

  it('coche un sujet et une séance par leur propre circuit', async () => {
    await afficher(
      jour({
        candidats: [
          carte('s1', { id: 'sujet:s1', genre: 'sujet', titre: 'Sujet', espace: 'mandat-a' }),
          carte('mails', { id: 'seance:simatis:mails', genre: 'seance', titre: 'Mails' }),
        ],
      }),
    );
    fireEvent.click(screen.getByRole('checkbox', { name: 'Fait : Sujet' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Fait : Mails' }));
    await waitFor(() =>
      expect(api.marquerSeance).toHaveBeenCalledWith('simatis', JOUR, 'mails', true),
    );
    expect(api.marquerSujetTraite).toHaveBeenCalledWith('mandat-a', 's1');
  });

  it('reporte au jour annoncé, et l’annulation rend la date d’origine', async () => {
    await afficher(jour({ candidats: [carte('1', { espace: 'mandat-a' })] }));
    api.reporterTachesDuJour.mockResolvedValue({});
    api.annulerReportDuJour.mockResolvedValue({});
    fireEvent.click(bouton('Reporter à jeudi : Tâche 1'));
    expect(await screen.findByText('Reporté à jeudi : Tâche 1')).toBeTruthy();
    expect(api.reporterTachesDuJour).toHaveBeenCalledWith('simatis', JOUR, [
      { slug: 'mandat-a', id: '1' },
    ]);
    fireEvent.click(bouton('Annuler'));
    await waitFor(() =>
      expect(api.annulerReportDuJour).toHaveBeenCalledWith('simatis', JOUR, [
        { slug: 'mandat-a', id: '1', echeance: a('11:00'), choisie: false },
      ]),
    );
  });

  it('corrige la durée sur place : Entrée enregistre une fois, Échap abandonne', async () => {
    await afficher(jour({ candidats: [carte('1', { minutes: 30, estimee: true })] }));
    api.changerDureeTache.mockResolvedValue({});
    const duree = bouton(/^Durée : environ 30 min/);
    fireEvent.click(duree);
    let champ = screen.getByRole('spinbutton', { name: 'Durée en minutes : Tâche 1' });
    fireEvent.change(champ, { target: { value: '90' } });
    fireEvent.keyDown(champ, { key: 'Escape' });
    expect(api.changerDureeTache).not.toHaveBeenCalled();
    fireEvent.click(duree);
    champ = screen.getByRole('spinbutton');
    fireEvent.change(champ, { target: { value: '45' } });
    fireEvent.keyDown(champ, { key: 'Enter' });
    await waitFor(() =>
      expect(api.changerDureeTache).toHaveBeenCalledWith(
        'simatis',
        JOUR,
        { slug: 'simatis', id: '1' },
        45,
      ),
    );
    expect(api.changerDureeTache).toHaveBeenCalledTimes(1);
  });

  it('ajoute une tâche à Mon activité pour aujourd’hui, dans l’OS seul', async () => {
    await afficher();
    api.createTache.mockResolvedValue({});
    const champ = screen.getByRole<HTMLInputElement>('textbox', {
      name: "Ajouter une tâche pour aujourd'hui",
    });
    fireEvent.change(champ, { target: { value: '  Appeler le garage  ' } });
    fireEvent.click(bouton('Ajouter'));
    await waitFor(() =>
      expect(api.createTache).toHaveBeenCalledWith('simatis', {
        titre: 'Appeler le garage',
        echeance: a('11:00'),
        hubspot: false,
      }),
    );
    await waitFor(() => expect(champ.value).toBe(''));
  });

  it('une tâche ajoutée reste une chose à faire, même si son titre parle de réunion', async () => {
    await afficher();
    api.createTache.mockResolvedValue({ id: 'n1', type: 'reunion' });
    api.updateTache.mockResolvedValue({});
    fireEvent.change(screen.getByRole('textbox', { name: "Ajouter une tâche pour aujourd'hui" }), {
      target: { value: 'Préparer la réunion' },
    });
    fireEvent.click(bouton('Ajouter'));
    await waitFor(() =>
      expect(api.updateTache).toHaveBeenCalledWith('simatis', 'n1', { type: 'tache' }),
    );
  });

  it('la carte terminée disparaît : le clavier repart du titre de la colonne', async () => {
    await afficher(jour({ candidats: [carte('1'), carte('2')] }));
    api.marquerTacheFaite.mockResolvedValue({ tache: {}, simulation: false });
    api.fetchJourCockpit.mockResolvedValue(jour({ candidats: [carte('2')] }));
    const caseUne = screen.getByRole('checkbox', { name: 'Fait : Tâche 1' });
    caseUne.focus();
    fireEvent.click(caseUne);
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('heading', { name: /^À faire/ })),
    );
  });

  it('un report lointain donne la date, pas seulement le jour', async () => {
    await afficher(jour({ candidats: [carte('1')], reporterAu: '2027-02-01' }));
    expect(bouton('Reporter au lundi 1er février : Tâche 1')).toBeTruthy();
  });

  it('une lecture qui pend ne bloque pas les gestes, et sa réponse tardive est ignorée', async () => {
    await afficher(jour({ candidats: [carte('1')] }));
    let repondre: (j: JourCockpit) => void = () => undefined;
    api.fetchJourCockpit.mockReturnValueOnce(new Promise((r) => (repondre = r)));
    act(() => void document.dispatchEvent(new Event('visibilitychange')));
    api.marquerTacheFaite.mockResolvedValue({ tache: {}, simulation: false });
    api.fetchJourCockpit.mockResolvedValue(jour());
    fireEvent.click(screen.getByRole('checkbox', { name: 'Fait : Tâche 1' }));
    expect(await screen.findByText('Terminé : Tâche 1')).toBeTruthy();
    await waitFor(() => expect(titres()).toEqual([]));
    await act(async () => {
      repondre(jour({ candidats: [carte('1')] }));
      await Promise.resolve();
    });
    expect(titres()).toEqual([]);
  });

  it('une mise à jour en échec se signale ; un nouveau jour ne montre jamais celui d’hier', async () => {
    await afficher(jour({ candidats: [carte('1')] }));
    api.fetchJourCockpit.mockRejectedValue(new Error('réseau coupé'));
    act(() => void document.dispatchEvent(new Event('visibilitychange')));
    expect(await screen.findByText(/pas pu se mettre à jour : réseau coupé/)).toBeTruthy();
    expect(titres()).toEqual(['Tâche 1']);
    vi.setSystemTime(new Date('2027-01-13T07:00:00Z'));
    act(() => void document.dispatchEvent(new Event('visibilitychange')));
    expect(await screen.findByText(/Programme du jour indisponible : réseau coupé/)).toBeTruthy();
    expect(screen.queryByText('Tâche 1')).toBeNull();
    expect(api.fetchJourCockpit).toHaveBeenLastCalledWith('simatis', '2027-01-13');
  });

  it('la borne suit l’horloge : un rendez-vous commencé devient « En ce moment »', async () => {
    await afficher(jour({ agenda: [RDV], candidats: [carte('1')] }));
    vi.setSystemTime(new Date(a('10:00')));
    act(() => void document.dispatchEvent(new Event('visibilitychange')));
    expect(
      await screen.findByRole('button', { name: /^En ce moment, jusqu'à 11 h 30/ }),
    ).toBeTruthy();
  });

  it('relit le jour quand l’Inbox a servi, et prévient quand un sujet est coché ici', async () => {
    const sujet = carte('s', { id: 'sujet:s', genre: 'sujet', titre: 'Sujet' });
    api.fetchJourCockpit.mockResolvedValue(jour({ candidats: [sujet] }));
    const onSujet = vi.fn();
    const ecran = (version: number) => (
      <Aujourdhui
        slug="simatis"
        inbox={{ nom: 'Inbox', etat: '1 à traiter' }}
        onInbox={onInbox}
        onSujet={onSujet}
        version={version}
        aConfirmer={0}
        rubriques={[]}
      />
    );
    const { rerender } = render(ecran(0));
    api.marquerSujetTraite.mockResolvedValue({});
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Fait : Sujet' }));
    await waitFor(() => expect(onSujet).toHaveBeenCalledTimes(1));
    await screen.findByText('Terminé : Sujet');
    api.fetchJourCockpit.mockResolvedValue(jour());
    rerender(ecran(1));
    await waitFor(() => expect(titres()).toEqual([]));
  });

  it('signale une urgence écartée, et « Plus tard » s’ouvre quand rien ne tient', async () => {
    await afficher(
      jour({ agenda: [RDV], candidats: [carte('1', { minutes: 120, urgence: 'retard' })] }),
    );
    expect(screen.getByText('Rien ne tient dans ce temps.')).toBeTruthy();
    expect(screen.getByText('Urgent, mais ne tient pas ici : Tâche 1 (2 h)')).toBeTruthy();
    expect(bouton('Plus tard (1)').getAttribute('aria-expanded')).toBe('true');
    expect(bouton('Commencer : Tâche 1')).toBeTruthy();
  });

  it('jour off : ne propose rien, reporte les seules tâches, ou laisse travailler', async () => {
    const sujet = carte('s', { id: 'sujet:s', genre: 'sujet', titre: 'Sujet' });
    await afficher(jour({ off: true, candidats: [carte('1'), carte('2'), sujet] }));
    expect(aFaire().textContent).toContain("Rien n'est prévu aujourd'hui. 2 tâches attendent.");
    expect(titres()).toEqual([]);
    expect(screen.queryByText("J'ai devant moi")).toBeNull();
    api.reporterTachesDuJour.mockResolvedValue({});
    fireEvent.click(bouton('Reporter à jeudi'));
    expect(await screen.findByText('2 tâches reportées à jeudi')).toBeTruthy();
    expect(api.reporterTachesDuJour.mock.calls[0]?.[2]).toHaveLength(2);
    fireEvent.click(bouton('Travailler quand même'));
    expect(titres()).toHaveLength(3);
  });

  it('montre les cinq derniers faits, puis tous', async () => {
    const faits = Array.from({ length: 7 }, (_, i) => ({
      ...carte(`f${i}`),
      faitAt: a('08:30'),
    }));
    await afficher(jour({ faits }));
    const colonne = screen.getByRole('region', { name: 'Fait 7' });
    expect(within(colonne).getAllByRole('listitem')).toHaveLength(5);
    fireEvent.click(within(colonne).getByRole('button', { name: 'Tout voir (7)' }));
    expect(within(colonne).getAllByRole('listitem')).toHaveLength(7);
  });

  it('une seule ligne d’alerte, la plus importante, et le reste derrière un bouton', async () => {
    await afficher(
      jour(
        {},
        {
          agenda: 'erreur',
          semaineAValider: '2027-01-18',
          presence: { slug: null, inconnus: ['Société fictive'], autres: [] },
        },
      ),
      2,
    );
    expect(screen.getByText(/^Agenda indisponible :/)).toBeTruthy();
    expect(screen.queryByText('2 rendez-vous à confirmer')).toBeNull();
    fireEvent.click(bouton('et 3 autres'));
    const fenetre = screen.getByRole('dialog', { name: 'À régler' });
    expect(within(fenetre).getAllByRole('listitem')).toHaveLength(4);
    expect(
      within(fenetre).getByRole('link', { name: 'Voir les rendez-vous' }).getAttribute('href'),
    ).toBe('#/simatis/rendez-vous');
  });

  describe('routines bloquées', () => {
    const bilan = (b: Partial<BilanRoutines> = {}): BilanRoutines => ({
      jour: JOUR,
      poste: { etat: 'eveille', claude: 'ok' },
      blocage: null,
      enAttente: 0,
      echecs: [],
      espaces: [],
      ...b,
    });
    const echec = (routine: string, espace: string) => ({
      slug: 'mandat-a',
      espace,
      routine,
      detail: 'Panne fictive',
    });

    it('Claude déconnecté passe en tête ; un clic ouvre la connexion sur le Mac', async () => {
      api.fetchBilanRoutines.mockResolvedValue(
        bilan({ blocage: { type: 'deconnecte', depuis: a('05:10') }, enAttente: 4 }),
      );
      api.reconnecterClaude.mockResolvedValue({ ok: true });
      await afficher(jour({}, { agenda: 'erreur' }));
      expect(
        await screen.findByText('Claude est déconnecté depuis 6 h 10 : 4 routines attendent.'),
      ).toBeTruthy();
      expect(screen.queryByText(/^Agenda indisponible :/)).toBeNull();
      fireEvent.click(bouton('Reconnecter Claude'));
      expect(await screen.findByText(/^La page de connexion s’ouvre sur le Mac/)).toBeTruthy();
      expect(api.reconnecterClaude).toHaveBeenCalledWith('simatis');
      expect(bouton('Rouvrir la page')).toBeTruthy();
    });

    it('une nouvelle déconnexion repart de zéro, sans le message du clic précédent', async () => {
      const deconnecte = (depuis: string) =>
        bilan({ blocage: { type: 'deconnecte', depuis }, enAttente: 1 });
      vi.useFakeTimers({ now: new Date(a('09:00')), shouldAdvanceTime: true });
      api.fetchBilanRoutines.mockResolvedValue(deconnecte(a('05:10')));
      api.reconnecterClaude.mockResolvedValue({ ok: true });
      await afficher();
      fireEvent.click(await screen.findByRole('button', { name: 'Reconnecter Claude' }));
      await screen.findByText(/^La page de connexion s’ouvre/);
      api.fetchBilanRoutines.mockResolvedValue(deconnecte(a('08:30')));
      await act(() => vi.advanceTimersByTimeAsync(31_000));
      expect(
        screen.getByText('Claude est déconnecté depuis 9 h 30 : 1 routine attend.'),
      ).toBeTruthy();
    });

    it('Mac muet au moment du clic : la raison remplace l’attente', async () => {
      api.fetchBilanRoutines.mockResolvedValue(
        bilan({ blocage: { type: 'deconnecte', depuis: a('05:10') } }),
      );
      api.reconnecterClaude.mockRejectedValue(new Error('Le Mac ne répond pas.'));
      await afficher();
      fireEvent.click(await screen.findByRole('button', { name: 'Reconnecter Claude' }));
      expect(await screen.findByText('Le Mac ne répond pas.')).toBeTruthy();
      expect(bouton('Reconnecter Claude')).toBeTruthy();
    });

    it.each([
      ['page ouverte', 4 * 60_000, 6 * 60_000, /^La page de connexion s’ouvre/],
      ['refus', 20_000, 70_000, /^Le Mac ne répond pas\.$/],
    ] as const)(
      '%s : le message du clic s’efface quand il n’est plus vrai',
      async (cas, encore, fini, texte) => {
        vi.useFakeTimers({ now: new Date(a('09:00')), shouldAdvanceTime: true });
        api.fetchBilanRoutines.mockImplementation(() =>
          Promise.resolve(bilan({ blocage: { type: 'deconnecte', depuis: a('05:10') } })),
        );
        if (cas === 'refus')
          api.reconnecterClaude.mockRejectedValue(new Error('Le Mac ne répond pas.'));
        else api.reconnecterClaude.mockResolvedValue({ ok: true });
        await afficher();
        fireEvent.click(await screen.findByRole('button', { name: 'Reconnecter Claude' }));
        await screen.findByText(texte);
        await act(() => vi.advanceTimersByTimeAsync(encore));
        expect(screen.queryByText(texte)).toBeTruthy();
        await act(() => vi.advanceTimersByTimeAsync(fini - encore));
        expect(screen.queryByText(texte)).toBeNull();
        expect(bouton('Reconnecter Claude')).toBeTruthy();
      },
    );

    it.each([
      ['limite', 1, 'Limite d’usage de Claude atteinte : 1 routine attend et partira toute seule.'],
      [
        'reseau',
        2,
        'Claude ne répond pas : 2 routines attendent. Nouvel essai toutes les 10 minutes.',
      ],
      ['mac', 3, 'Le Mac ne répond plus depuis 6 h 10 : 3 routines partiront à son réveil.'],
    ] as const)('%s : le dit, sans geste à faire', async (type, enAttente, texte) => {
      api.fetchBilanRoutines.mockResolvedValue(
        bilan({ blocage: { type, depuis: a('05:10') }, enAttente }),
      );
      await afficher();
      const alerte = (await screen.findByText(texte)).closest('.aj-alerte') as HTMLElement;
      expect(within(alerte).queryByRole('button')).toBeNull();
    });

    it('routines en échec : nomme la seule, compte les autres, et mène au détail', async () => {
      api.fetchBilanRoutines.mockResolvedValue(
        bilan({ echecs: [echec('Routine Inbox', 'Mandat Alpha')] }),
      );
      await afficher();
      expect(await screen.findByText('Routine Inbox : échec pour Mandat Alpha.')).toBeTruthy();
      expect(screen.getByRole('link', { name: 'Voir les routines' }).getAttribute('href')).toBe(
        '#/simatis/parametres/onglet/routines',
      );
      cleanup();
      api.fetchBilanRoutines.mockResolvedValue(
        bilan({ echecs: [echec('Routine Inbox', 'A'), echec('Revue hebdomadaire', 'B')] }),
      );
      await afficher();
      expect(await screen.findByText('2 routines en échec aujourd’hui.')).toBeTruthy();
    });

    it('bilan illisible ou sans problème : aucune alerte', async () => {
      api.fetchBilanRoutines.mockRejectedValueOnce(new Error('panne fictive'));
      await afficher();
      expect(document.querySelector('.aj-alerte')).toBeNull();
      cleanup();
      api.fetchBilanRoutines.mockResolvedValue(bilan());
      await afficher();
      expect(document.querySelector('.aj-alerte')).toBeNull();
    });
  });

  it('programme indisponible : « Réessayer » relit, l’Inbox et « Plus » restent ouverts', async () => {
    api.fetchJourCockpit.mockRejectedValueOnce(new Error('panne fictive'));
    render(
      <Aujourdhui
        slug="simatis"
        inbox={{ nom: 'Inbox', etat: '3 à traiter' }}
        onInbox={onInbox}
        aConfirmer={0}
        rubriques={[{ id: 'relances', titre: 'Relances', contenu: <p>Relances du jour</p> }]}
      />,
    );
    expect(await screen.findByText(/panne fictive/)).toBeTruthy();
    fireEvent.click(bouton('Inbox 3 à traiter'));
    expect(onInbox).toHaveBeenCalled();
    fireEvent.click(bouton('Plus'));
    fireEvent.click(bouton('Relances'));
    expect(screen.getByText('Relances du jour')).toBeTruthy();
    fireEvent.click(bouton('Fermer'));
    api.fetchJourCockpit.mockResolvedValue(jour({ candidats: [carte('1')] }));
    fireEvent.click(bouton('Réessayer'));
    await waitFor(() => expect(titres()).toEqual(['Tâche 1']));
    expect(screen.queryByText(/panne fictive/)).toBeNull();
  });

  it('« Plus » se ferme avec Échap et rend le focus ; une fenêtre aussi', async () => {
    await afficher();
    const plus = bouton('Plus');
    fireEvent.click(plus);
    expect(
      within(plus.parentElement!)
        .getAllByRole('listitem')
        .map((l) => l.textContent),
    ).toEqual([
      'Planifier la semaine',
      'Relances',
      'Temps par espace',
      'Missions confiées',
      'Mandat du jour',
    ]);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(plus.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(plus);
    fireEvent.click(plus);
    fireEvent.click(bouton('Mandat du jour'));
    expect(screen.getByRole('dialog', { name: 'Mandat du jour' })).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(plus);
  });

  it('choisit le mandat du jour, ou rend la main à l’agenda', async () => {
    await afficher();
    api.choisirMandatDuJour.mockResolvedValue({});
    fireEvent.click(bouton('Plus'));
    fireEvent.click(bouton('Mandat du jour'));
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'mandat-a' } });
    await waitFor(() =>
      expect(api.choisirMandatDuJour).toHaveBeenCalledWith('simatis', JOUR, 'mandat-a'),
    );
    await waitFor(() => expect(api.fetchJourCockpit).toHaveBeenCalledTimes(2));
    fireEvent.change(screen.getByRole('combobox'), { target: { value: '' } });
    await waitFor(() =>
      expect(api.choisirMandatDuJour).toHaveBeenLastCalledWith('simatis', JOUR, null),
    );
  });

  it('relit le jour au retour sur l’onglet', async () => {
    await afficher();
    api.fetchJourCockpit.mockResolvedValue(jour({ candidats: [carte('neuve')] }));
    act(() => void document.dispatchEvent(new Event('visibilitychange')));
    await waitFor(() => expect(titres()).toEqual(['Tâche neuve']));
  });

  describe('relances regroupées', () => {
    const relance = (id: string, c: Partial<CandidatCockpit> = {}) =>
      carte(id, {
        espace: 'mandat-a',
        titre: `Relancer ${id}`,
        minutes: 5,
        estimee: true,
        mail: 'relance',
        personne: id,
        ...c,
      });
    // Deux contacts d'une même entreprise fictive.
    const tache = (id: string) => ({
      id,
      titre: `Relancer ${id}`,
      canal: 'email',
      type: 'email',
      fait: false,
      echeance: a('08:00'),
      contact: { id, nom: `Camille ${id}`, email: `${id}@exemple.test`, telephone: null },
      entreprise: { id: 'e1', nom: 'Société fictive' },
      opportunite: null,
      instance: { slug: 'mandat-a', nom: 'Mandat Alpha', couleur: null },
    });
    beforeEach(() => {
      api.fetchTaches.mockResolvedValue({ enRetard: [tache('m1')], taches: [tache('m2')] });
      api.fetchBrouillonsPrepares.mockResolvedValue([]);
      api.fetchMasqueesRelance.mockResolvedValue({});
      api.fetchProspection.mockResolvedValue({ signatures: [] });
      api.fetchMailsFiche.mockResolvedValue({ mails: [], adresses: 1 });
      api.fetchFiche.mockResolvedValue(null);
      api.envoyerMailRelanceProspection.mockResolvedValue({ simulation: false });
      api.decider.mockResolvedValue({ statut: 'ecartee', resultat: null });
      for (const f of [api.createTache, api.marquerTacheFaite, api.masquerRelance, api.updateTache])
        f.mockResolvedValue({});
    });
    const ouvrir = async () => {
      await afficher(jour({ candidats: [relance('m1'), relance('m2')] }));
      fireEvent.click(bouton('Commencer : Relancer 2 contacts, Mandat Alpha'));
      await screen.findByText(/Action 1 sur 2/);
    };

    it('une seule carte par espace, dont le détail montre chaque mail', async () => {
      await afficher(jour({ candidats: [relance('m1'), carte('1'), relance('m2')] }));
      expect(titres()).toEqual(['Relancer 2 contacts', 'Tâche 1']);
      expect(screen.queryByText('Relancer m1')).toBeNull();
      const voir = bouton(/^Voir le détail/);
      expect(voir.getAttribute('aria-expanded')).toBe('false');
      fireEvent.click(voir);
      expect(screen.getByText('Relancer m1')).toBeTruthy();
      fireEvent.click(screen.getByRole('checkbox', { name: 'Fait : Relancer m2' }));
      await waitFor(() => expect(api.marquerTacheFaite).toHaveBeenCalledWith('mandat-a', 'm2'));
      expect(api.marquerTacheFaite).toHaveBeenCalledTimes(1);
    });

    it('les mails sans personne liée ont leur carte : la note se lit, aucune séquence ne s’ouvre', async () => {
      const autre = (id: string, note: string) =>
        relance(id, { mail: 'autre', titre: `Envoi ${id}`, personne: undefined, note });
      await afficher(
        jour({
          candidats: [
            autre('x1', '<p>Destinataire : <b>accueil@exemple.test</b></p>'),
            relance('m1'),
            autre('x2', '<div><p><br></p></div>'),
            relance('m2'),
          ],
        }),
      );
      expect(titres()).toEqual(['Traiter 2 mails', 'Relancer 2 contacts']);
      const voir = bouton('Voir les mails : Traiter 2 mails, Mandat Alpha');
      expect(voir.textContent).toBe('Voir les mails');
      fireEvent.click(voir);
      expect(screen.getByText('Destinataire : accueil@exemple.test')).toBeTruthy();
      expect(document.querySelectorAll('.aj-note')).toHaveLength(1);
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(api.fetchTaches).not.toHaveBeenCalled();
      expect(bouton('Commencer : Envoi x1')).toBeTruthy();
      expect(bouton('Reporter à jeudi : Traiter 2 mails, Mandat Alpha')).toBeTruthy();
    });

    it('les mails déjà rédigés par une campagne s’ouvrent dans la campagne', async () => {
      const mail = (id: string) =>
        relance(id, {
          mail: 'campagne',
          campagne: 'k1',
          ecran: '#/mandat-a/prospection/ouvrir/k1',
          personne: undefined,
        });
      await afficher(jour({ candidats: [mail('m1'), mail('m2')] }));
      expect(titres()).toEqual(['Relire 2 relances de campagne']);
      fireEvent.click(bouton('Ouvrir la campagne : Relire 2 relances de campagne, Mandat Alpha'));
      expect(location.hash).toBe('#/mandat-a/prospection/ouvrir/k1');
      expect(screen.queryByRole('dialog')).toBeNull();
      location.hash = '';
    });

    describe('préparées par Claude', () => {
      const routine = { max: 8, preparation: null };
      const brouillon = (id: string, contenu: Record<string, unknown> = {}) => ({
        id: `p-${id}`,
        type: 'email.brouillon',
        statut: 'proposee',
        contenu: {
          contactId: id,
          tacheIds: [id],
          to: `${id}@exemple.test`,
          objet: `Suite ${id}`,
          corps: `<p>Texte de Claude pour ${id}</p>`,
          raison: 'Sans réponse depuis trois semaines.',
          ...contenu,
        },
      });
      const conseil = (id: string, suite: Record<string, unknown>) => ({
        ...brouillon(id, { objet: undefined, corps: undefined, to: undefined, suite }),
        type: 'relance.ecartee',
      });
      const relire = async (prepares: unknown[]) => {
        api.fetchBrouillonsPrepares.mockResolvedValue(prepares);
        const prete = (id: string) => relance(id, { mail: 'prete' });
        await afficher(
          jour({ candidats: [prete('m1'), prete('m2')], relances: { 'mandat-a': routine } }),
        );
        fireEvent.click(bouton('Relire : Relire 2 relances préparées, Mandat Alpha'));
        await screen.findByText(/Action 1 sur 2/);
      };

      it('celles que Claude préparera attendent dans « Plus tard », sans prendre de temps', async () => {
        const attendue = (id: string) => relance(id, { mail: 'attendue' });
        await afficher(
          jour({
            candidats: [
              relance('m0', { mail: 'prete' }),
              attendue('m1'),
              attendue('m2'),
              carte('1'),
            ],
            relances: { 'mandat-a': routine },
          }),
        );
        expect(titres()).toEqual(['Relire 1 relance préparée', 'Tâche 1']);
        expect(within(aFaire()).getByText('environ 20 min')).toBeTruthy();
        fireEvent.click(bouton('Plus tard (1)'));
        expect(screen.getByText('2 relances à préparer')).toBeTruthy();
        expect(screen.getByText('Claude en prépare 8 à la fois')).toBeTruthy();
        api.lancerRoutine.mockResolvedValue({});
        api.fetchJourCockpit.mockResolvedValue(
          jour({
            candidats: [attendue('m1'), attendue('m2')],
            relances: { 'mandat-a': { max: 8, preparation: 'demandee' } },
          }),
        );
        fireEvent.click(bouton('Préparer maintenant : 2 relances à préparer, Mandat Alpha'));
        await waitFor(() =>
          expect(api.lancerRoutine).toHaveBeenCalledWith('mandat-a', 'quotidienne'),
        );
        expect(await screen.findByText('Claude va bientôt les préparer')).toBeTruthy();
        expect(screen.queryByRole('button', { name: /^Préparer maintenant/ })).toBeNull();
      });

      it('ne dit que Claude y travaille que lorsqu’il a commencé', async () => {
        await afficher(
          jour({
            candidats: [relance('m1', { mail: 'attendue' })],
            relances: { 'mandat-a': { max: 8, preparation: 'en_cours' } },
          }),
        );
        expect(screen.getByText('Claude les prépare en ce moment')).toBeTruthy();
      });

      it('le lot plein, il faut d’abord le relire', async () => {
        await afficher(
          jour({
            candidats: [relance('m0', { mail: 'prete' }), relance('m1', { mail: 'attendue' })],
            relances: { 'mandat-a': { max: 1, preparation: null } },
          }),
        );
        fireEvent.click(bouton('Plus tard (1)'));
        expect(screen.getByText(/relisez d’abord celles qui sont prêtes/)).toBeTruthy();
        expect(screen.queryByRole('button', { name: /^Préparer maintenant/ })).toBeNull();
      });

      it('montre le mail et sa raison ; envoyé, il quitte la file', async () => {
        await relire([brouillon('m1'), brouillon('m2')]);
        expect(screen.getByText('Sans réponse depuis trois semaines.')).toBeTruthy();
        expect(screen.getByDisplayValue('Texte de Claude pour m1')).toBeTruthy();
        fireEvent.click(bouton(/Envoyer le mail/));
        await screen.findByText(/Action 2 sur 2/);
        expect(api.decider).toHaveBeenCalledWith('mandat-a', 'p-m1', 'ecarter');
        expect(screen.getByDisplayValue('Texte de Claude pour m2')).toBeTruthy();
      });

      it('« ne pas relancer » : un clic applique la suite, sans mail', async () => {
        api.decider.mockResolvedValue({ statut: 'appliquee', resultat: { simulation: false } });
        await relire([conseil('m1', { action: 'reporter', date: '2027-01-25' }), brouillon('m2')]);
        expect(screen.getByText('Ne pas relancer Camille m1')).toBeTruthy();
        expect(screen.getByText('Sans réponse depuis trois semaines.')).toBeTruthy();
        fireEvent.click(bouton('Reporter au lundi 25 janvier'));
        await screen.findByText(/Action 2 sur 2/);
        expect(api.decider).toHaveBeenCalledWith('mandat-a', 'p-m1', 'valider', undefined);
        expect(api.envoyerMailRelanceProspection).not.toHaveBeenCalled();
        expect(api.updateTache).not.toHaveBeenCalled();
      });

      it('un conseil qui n’a pas pu s’appliquer le dit et reste à l’écran', async () => {
        api.decider.mockResolvedValue({ statut: 'echec', resultat: { erreur: 'CRM fermé' } });
        await relire([conseil('m1', { action: 'clore' }), brouillon('m2')]);
        fireEvent.click(bouton('Clore la tâche'));
        expect((await screen.findByRole('alert')).textContent).toContain('CRM fermé');
        expect(screen.getByText(/Action 1 sur 2/)).toBeTruthy();
        // La décision est prise côté serveur : la rejouer ne donnerait qu'une seconde erreur.
        expect(bouton('Clore la tâche').hasAttribute('disabled')).toBe(true);
        expect(bouton('Relancer quand même').hasAttribute('disabled')).toBe(false);
      });

      it('dit ce que Claude demande de vérifier avant l’envoi', async () => {
        await relire([
          brouillon('m1', { controles: ['Date du devis incertaine.'] }),
          brouillon('m2'),
        ]);
        expect(
          within(screen.getByRole('list', { name: 'À vérifier avant d’envoyer' })).getByText(
            'Date du devis incertaine.',
          ),
        ).toBeTruthy();
      });

      it('deux fiches d’une même personne : un seul mail, qui règle les deux tâches', async () => {
        const double = tache('m2');
        double.contact.email = tache('m1').contact.email;
        api.fetchTaches.mockResolvedValue({ enRetard: [tache('m1')], taches: [double] });
        api.fetchBrouillonsPrepares.mockResolvedValue([brouillon('m1', { tacheIds: ['m1'] })]);
        const prete = (id: string) => relance(id, { mail: 'prete', personne: 'm1' });
        await afficher(
          jour({ candidats: [prete('m1'), prete('m2')], relances: { 'mandat-a': routine } }),
        );
        fireEvent.click(bouton('Relire : Relire 1 relance préparée, Mandat Alpha'));
        await screen.findByText(/Action 1 sur 1/);
        fireEvent.click(bouton(/Envoyer le mail/));
        await screen.findByRole('dialog', { name: 'Séquence terminée' });
        expect(api.envoyerMailRelanceProspection).toHaveBeenCalledTimes(1);
        expect(api.marquerTacheFaite.mock.calls.map((c) => String(c[1]))).toEqual(['m1', 'm2']);
      });

      it('« Mail envoyé » range aussi le texte préparé : il ne reviendra pas', async () => {
        await relire([brouillon('m1'), brouillon('m2')]);
        fireEvent.click(bouton('Mail envoyé'));
        await screen.findByText(/Action 2 sur 2/);
        expect(api.decider).toHaveBeenCalledWith('mandat-a', 'p-m1', 'ecarter');
        expect(api.envoyerMailRelanceProspection).not.toHaveBeenCalled();
      });

      it('un conseil suivi compte comme une relance reportée, pas comme un mail envoyé', async () => {
        await relire([
          conseil('m1', { action: 'reporter', date: '2099-01-11' }),
          conseil('m2', { action: 'clore' }),
        ]);
        fireEvent.click(bouton(/^Reporter au/));
        await screen.findByText(/Action 2 sur 2/);
        fireEvent.click(bouton(/^Clore/));
        const bilan = await screen.findByRole('dialog', { name: 'Séquence terminée' });
        expect(bilan.textContent).toContain('0 faite(s), 2 reportée(s)');
      });

      it('Marc peut relancer quand même : l’OS propose son texte', async () => {
        await relire([conseil('m1', { action: 'clore' }), brouillon('m2')]);
        fireEvent.click(bouton('Relancer quand même'));
        fireEvent.click(await screen.findByRole('button', { name: /Envoyer le mail/ }));
        await screen.findByText(/Action 2 sur 2/);
        expect(api.envoyerMailRelanceProspection).toHaveBeenCalledTimes(1);
        expect(api.decider).toHaveBeenCalledWith('mandat-a', 'p-m1', 'ecarter');
      });
    });

    it('déroule un mail par contact, même dans une même entreprise, et rien ne part sans clic', async () => {
      await ouvrir();
      expect(api.fetchTaches).toHaveBeenCalledWith('mandat-a', JOUR, JOUR);
      expect(api.fetchBrouillonsPrepares).toHaveBeenCalledWith('mandat-a');
      expect(screen.queryByRole('button', { name: 'Pas pertinent' })).toBeNull();
      expect(api.envoyerMailRelanceProspection).not.toHaveBeenCalled();
      fireEvent.click(bouton(/Envoyer le mail/));
      await screen.findByText(/Action 2 sur 2/);
      expect(api.envoyerMailRelanceProspection).toHaveBeenCalledWith(
        'mandat-a',
        expect.objectContaining({ to: 'm1@exemple.test', mode: 'envoi' }),
      );
      expect(api.marquerTacheFaite.mock.calls).toEqual([['mandat-a', 'm1']]);
      expect(screen.getByText('m2@exemple.test')).toBeTruthy();
      fireEvent.click(bouton('Passer'));
      expect(await screen.findByRole('dialog', { name: 'Séquence terminée' })).toBeTruthy();
      const lectures = api.fetchJourCockpit.mock.calls.length;
      fireEvent.click(
        within(screen.getByRole('dialog')).getAllByRole('button', { name: 'Fermer' })[1]!,
      );
      await waitFor(() => expect(api.fetchJourCockpit.mock.calls.length).toBe(lectures + 1));
      expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('reporter un contact change sa date dans l’OS seul ; un échec se dit à la fermeture', async () => {
      await ouvrir();
      api.updateTache.mockRejectedValueOnce(new Error('hors ligne'));
      fireEvent.click(bouton('+3 jours'));
      await screen.findByText(/Action 2 sur 2/);
      expect(api.updateTache).toHaveBeenCalledWith(
        'mandat-a',
        'm1',
        expect.objectContaining({ localSeul: true }),
      );
      fireEvent.click(bouton('Fermer'));
      expect((await screen.findByRole('alert')).textContent).toBe('1 tâche à reporter de nouveau.');
    });

    it('passé minuit, la séquence ouverte ne se relit pas : chaque texte garde son destinataire', async () => {
      vi.useFakeTimers({ toFake: ['Date', 'setInterval'], now: new Date(a('22:50')) });
      await ouvrir();
      fireEvent.click(bouton('Passer'));
      await screen.findByText(/Action 2 sur 2/);
      vi.setSystemTime(new Date(a('23:10')));
      act(() => void vi.advanceTimersByTime(30_000));
      await waitFor(() =>
        expect(api.fetchJourCockpit).toHaveBeenLastCalledWith('simatis', '2027-01-13'),
      );
      expect(api.fetchTaches).toHaveBeenCalledTimes(1);
      expect(screen.getByText(/Action 2 sur 2/)).toBeTruthy();
      expect(screen.getByText('m2@exemple.test')).toBeTruthy();
    });

    it('pendant un envoi, ni fermeture ni « Passer » : aucun contact n’est sauté', async () => {
      await ouvrir();
      let finir: (r: unknown) => void = () => undefined;
      api.envoyerMailRelanceProspection.mockReturnValueOnce(new Promise((r) => (finir = r)));
      fireEvent.click(bouton(/Envoyer le mail/));
      expect((bouton('Passer') as HTMLButtonElement).disabled).toBe(true);
      expect((bouton('Demain') as HTMLButtonElement).disabled).toBe(true);
      fireEvent.keyDown(document, { key: 'Escape' });
      expect(await screen.findByText(/Envoi en cours/)).toBeTruthy();
      act(() => finir({ simulation: false }));
      expect(await screen.findByText(/Action 2 sur 2/)).toBeTruthy();
    });

    it('CRM qui refuse de cocher après l’envoi : « Continuer » décale la tâche dans l’OS seul', async () => {
      await ouvrir();
      api.marquerTacheFaite.mockRejectedValue(new Error('CRM en lecture seule'));
      fireEvent.click(bouton(/Envoyer le mail/));
      expect(await screen.findByText(/CRM en lecture seule/)).toBeTruthy();
      fireEvent.click(bouton('Continuer'));
      await screen.findByText(/Action 2 sur 2/);
      expect(api.updateTache).toHaveBeenCalledWith(
        'mandat-a',
        'm1',
        expect.objectContaining({ localSeul: true }),
      );
      expect(api.envoyerMailRelanceProspection).toHaveBeenCalledTimes(1);
    });

    it('le bilan dit ce que HubSpot n’a pas reçu et les contacts déjà traités ; « Pas pertinent » est gardé', async () => {
      api.fetchMasqueesRelance.mockResolvedValue({ 'mandat-a|ent:societe fictive': 8.64e15 });
      api.fetchTaches.mockResolvedValue({ enRetard: [tache('m1')], taches: [] });
      api.marquerTacheFaite.mockResolvedValue({ simulation: true });
      await afficher(jour({ candidats: [relance('m1'), relance('m2')] }));
      fireEvent.click(bouton(/^Commencer : Relancer/));
      await screen.findByText(/Action 1 sur 1/);
      fireEvent.click(bouton('Mail envoyé'));
      expect(await screen.findByText(/HubSpot n'a pas été modifié/)).toBeTruthy();
      expect(screen.getByText(/1 autre\(s\) contact\(s\)/)).toBeTruthy();
      expect(api.masquerRelance).not.toHaveBeenCalled();
    });

    it('reporte toutes les relances de la carte d’un coup, avec annulation', async () => {
      await afficher(jour({ candidats: [relance('m1'), relance('m2')] }));
      api.reporterTachesDuJour.mockResolvedValue({});
      fireEvent.click(bouton('Reporter à jeudi : Relancer 2 contacts, Mandat Alpha'));
      expect(await screen.findByText('2 tâches reportées à jeudi')).toBeTruthy();
      expect(api.reporterTachesDuJour).toHaveBeenCalledWith('simatis', JOUR, [
        { slug: 'mandat-a', id: 'm1' },
        { slug: 'mandat-a', id: 'm2' },
      ]);
      expect(bouton('Annuler')).toBeTruthy();
    });

    it('préparation en échec : « Réessayer » ; tâches déjà faites ailleurs : le dit', async () => {
      await afficher(jour({ candidats: [relance('m1'), relance('m2')] }));
      api.fetchTaches.mockRejectedValueOnce(new Error('hors ligne'));
      fireEvent.click(bouton(/^Commencer : Relancer/));
      expect((await screen.findByRole('alert')).textContent).toContain('hors ligne');
      api.fetchTaches.mockResolvedValue({ enRetard: [], taches: [] });
      fireEvent.click(bouton('Réessayer'));
      expect(await screen.findByText('Ces relances ont déjà été traitées.')).toBeTruthy();
    });
  });
});
