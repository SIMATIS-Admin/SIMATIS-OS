// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CandidatCockpit, JourCockpit, SelectionCockpit } from '../../api.js';

const api = vi.hoisted(() => ({
  annulerReportDuJour: vi.fn(),
  changerDureeTache: vi.fn(),
  choisirMandatDuJour: vi.fn(),
  createTache: vi.fn(),
  fetchJourCockpit: vi.fn(),
  fetchSemaineCockpit: vi.fn(),
  marquerSeance: vi.fn(),
  marquerSujetTraite: vi.fn(),
  marquerTacheFaite: vi.fn(),
  mettreEnCours: vi.fn(),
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
});
