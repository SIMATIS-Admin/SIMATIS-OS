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
  attente: { inbox: { n: 0, natures: {}, proposees: 0 }, mails: { n: 0, noms: [] } },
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
const bilan = (b: Partial<BilanRoutines> = {}): BilanRoutines => ({
  jour: JOUR,
  poste: { etat: 'eveille', claude: 'ok' },
  blocage: null,
  enAttente: 0,
  echecs: [],
  espaces: [],
  ...b,
});
const RDV = {
  titre: 'V - Nordalis x Marc - Diagnostic',
  debut: a('09:50'),
  fin: a('10:30'),
  reserve: false,
  lien: '#/mandat-a/fiche/rdv/e1',
};

const ecran = (aConfirmer = 0) => (
  <Aujourdhui
    slug="simatis"
    dansBoite="dans l’Inbox"
    aConfirmer={aConfirmer}
    rubriques={[{ id: 'relances', titre: 'Relances', contenu: <p>Relances du jour</p> }]}
  />
);
const afficher = async (j: JourCockpit = jour(), aConfirmer = 0) => {
  api.fetchJourCockpit.mockResolvedValue(j);
  render(ecran(aConfirmer));
  await screen.findByRole('region', { name: 'Ma journée' });
};
const afficherConge = async (selection: Partial<SelectionCockpit>) => {
  api.fetchJourCockpit.mockResolvedValue(
    jour({ off: true, ...selection }, { semaineAValider: '2027-01-18' }),
  );
  render(ecran());
  await screen.findByText("Vous êtes en congé aujourd'hui");
};
const phrase = () =>
  screen.getByRole('heading', { level: 2 }).textContent.replaceAll('\u00a0', ' ');
const aValider = () => screen.getByRole('region', { name: 'À valider' });
const aFaire = () => screen.getByRole('region', { name: 'À faire vous-même' });
const enCours = () => screen.getByRole('region', { name: 'En cours' });
const titres = () =>
  [...aFaire().querySelectorAll('.aj-carte:not(.secondaire) .aj-titre')].map((t) => t.textContent);
const bouton = (name: string | RegExp) => screen.getByRole('button', { name });
const visible = () => act(() => void document.dispatchEvent(new Event('visibilitychange')));

describe('Aujourdhui', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(a('09:00')) });
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.resetAllMocks();
    location.hash = '';
    sessionStorage.clear();
  });

  it('dit le temps devant soi, et « Commencer » ouvre ce qu’il annonce', async () => {
    const devis = carte('1', { titre: 'Finir le devis', ecran: '#/mandat-a/devis/ouvrir/d1' });
    await afficher(jour({ agenda: [RDV], candidats: [devis] }));
    expect(api.fetchJourCockpit).toHaveBeenCalledWith('simatis', JOUR);
    expect(phrase()).toBe('50 minutes devant vous avant Nordalis');
    expect(screen.getByText('Commencez par « Finir le devis », 15 min environ.')).toBeTruthy();
    api.mettreEnCours.mockResolvedValue({});
    fireEvent.click(bouton('Commencer'));
    await waitFor(() => expect(location.hash).toBe('#/mandat-a/devis/ouvrir/d1'));
    expect(api.mettreEnCours).toHaveBeenCalledWith('simatis', JOUR, 'tache:1');
  });

  it('un lot préparé passe avant les tâches ; en rendez-vous, c’est la fiche', async () => {
    const attente = {
      inbox: { n: 2, natures: { linkedin: 2 }, proposees: 0 },
      mails: { n: 0, noms: [] },
    };
    await afficher(jour({ agenda: [RDV], candidats: [carte('1')] }, { attente }));
    expect(screen.getByRole('link', { name: 'Commencer' }).getAttribute('href')).toBe(
      '#/simatis/messages/onglet/inbox',
    );
    // Un seul bouton plein sur l'écran.
    expect(document.querySelectorAll('.btn.go, .btn.primary')).toHaveLength(1);
    vi.setSystemTime(new Date(a('10:00')));
    visible();
    await waitFor(() => expect(phrase()).toBe("Nordalis, jusqu'à 11 h 30"));
    expect(screen.getByRole('link', { name: 'Ouvrir la fiche' }).getAttribute('href')).toBe(
      '#/mandat-a/fiche/rdv/e1',
    );
  });

  describe('« Commencer » ouvre l’objet de la tâche', () => {
    const seance = {
      id: 'seance:simatis:mails',
      sourceId: 'mails',
      genre: 'seance',
      titre: 'Tâche 1',
      objectif: 12,
      ecran: '#/simatis/prospection',
    } as const;
    it.each([
      ['une séance', seance, 'Ouvrir la prospection', '#/simatis/prospection'],
      [
        'une affaire avec un devis en brouillon',
        { ecran: '#/mandat-a/devis/ouvrir/d1', fiche: '#/mandat-a/fiche/contact/c1' },
        'Commencer',
        '#/mandat-a/devis/ouvrir/d1',
      ],
      [
        'une tâche liée',
        { fiche: '#/mandat-a/fiche/contact/c1' },
        'Commencer',
        '#/mandat-a/fiche/contact/c1',
      ],
      ['une tâche sans lien', { note: 'Voir le dossier' }, 'Commencer', ''],
    ])('%s ; un double clic compte une fois', async (_, c, texte, adresse) => {
      await afficher(jour({ candidats: [carte('1', c)] }));
      api.mettreEnCours.mockResolvedValue({});
      const geste = bouton(`${texte} : Tâche 1`);
      fireEvent.click(geste);
      fireEvent.click(geste);
      await waitFor(() => expect(location.hash).toBe(adresse));
      await waitFor(() => expect(api.fetchJourCockpit).toHaveBeenCalledTimes(2));
      expect(api.mettreEnCours).toHaveBeenCalledTimes(1);
    });

    it('refusée, elle reste là et l’écran le dit', async () => {
      await afficher(jour({ candidats: [carte('1', { fiche: '#/mandat-a/fiche/contact/c1' })] }));
      api.mettreEnCours.mockRejectedValue(new Error('réseau coupé'));
      fireEvent.click(bouton('Commencer : Tâche 1'));
      expect((await screen.findByRole('alert')).textContent).toBe('réseau coupé');
      expect(location.hash).toBe('');
    });
  });

  it('le bandeau « En cours » : reprendre, terminer, mettre en pause', async () => {
    const c = carte('1', {
      espace: 'mandat-a',
      fiche: '#/mandat-a/fiche/contact/c1',
      note: '<p>Voir le dossier</p>',
    });
    await afficher(jour({ enCours: { ...c, depuis: a('08:40') }, candidats: [carte('2')] }));
    const bandeau = within(enCours());
    expect(bandeau.getByText('En cours depuis 9 h 40, Mandat Alpha')).toBeTruthy();
    expect(bandeau.getByText('Voir le dossier')).toBeTruthy();
    expect(bandeau.getByRole('link', { name: 'Reprendre' }).getAttribute('href')).toBe(
      '#/mandat-a/fiche/contact/c1',
    );
    expect(screen.queryByRole('button', { name: 'Commencer' })).toBeNull();
    api.mettreEnCours.mockResolvedValue({});
    fireEvent.click(bandeau.getByRole('button', { name: 'Mettre en pause' }));
    await waitFor(() => expect(api.mettreEnCours).toHaveBeenCalledWith('simatis', JOUR, null));
    expect(await screen.findByText('Remise à faire : Tâche 1')).toBeTruthy();
    await waitFor(() => expect(enCours().getAttribute('aria-busy')).toBe('false'));
    api.marquerTacheFaite.mockResolvedValue({ tache: {}, simulation: false });
    api.fetchJourCockpit.mockResolvedValue(jour());
    fireEvent.click(bandeau.getByRole('button', { name: 'Terminé' }));
    expect(await screen.findByText('Terminé : Tâche 1')).toBeTruthy();
    expect(api.marquerTacheFaite).toHaveBeenCalledWith('mandat-a', '1');
    expect(screen.queryByRole('region', { name: 'En cours' })).toBeNull();
  });

  it('commencer une autre tâche remet la première à faire, le dit, et s’annule', async () => {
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

  it('une entrée de l’Inbox encore en cours y ramène, et se coche par son circuit', async () => {
    const sujet = carte('s1', { id: 'sujet:s1', genre: 'sujet', espace: 'mandat-a' });
    const seance = carte('mails', { id: 'seance:simatis:mails', genre: 'seance', titre: 'Mails' });
    await afficher(
      jour({ enCours: { ...sujet, depuis: a('08:40') }, candidats: [seance, { ...sujet }] }),
    );
    expect(screen.getByRole('link', { name: 'Reprendre' }).getAttribute('href')).toBe(
      '#/simatis/messages/onglet/inbox',
    );
    // Les entrées de l'Inbox ont leur lot : elles ne sont plus dans la liste.
    expect(titres()).toEqual(['Mails']);
    fireEvent.click(within(enCours()).getByRole('button', { name: 'Terminé' }));
    await waitFor(() => expect(api.marquerSujetTraite).toHaveBeenCalledWith('mandat-a', 's1'));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Fait : Mails' }));
    await waitFor(() =>
      expect(api.marquerSeance).toHaveBeenCalledWith('simatis', JOUR, 'mails', true),
    );
  });

  it('cinq tâches au plus, le reste sous « Plus tard », quel que soit le temps restant', async () => {
    const candidats = Array.from({ length: 7 }, (_, n) => carte(`${n}`, { minutes: 120 }));
    await afficher(jour({ agenda: [RDV], candidats }));
    expect(titres()).toHaveLength(5);
    const plusTard = bouton('Plus tard (2)');
    expect(plusTard.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(plusTard);
    expect(bouton('Commencer : Tâche 6')).toBeTruthy();
  });

  it('une séance dit son objectif et ne se reporte pas', async () => {
    const seance = carte('mails', { genre: 'seance', titre: 'Mails', objectif: 12 });
    await afficher(jour({ candidats: [seance] }));
    expect(screen.getByText('12 mails')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Reporter/ })).toBeNull();
  });

  describe('À valider', () => {
    const attente = {
      inbox: { n: 3, natures: { compte_rendu: 2, linkedin: 1 }, proposees: 0 },
      mails: { n: 1, noms: ['Camille Exemple'] },
    };
    it('chaque lot mène là où il se traite', async () => {
      await afficher(jour({}, { attente }));
      const liens = within(aValider()).getAllByRole('link');
      expect(liens.map((l) => [l.textContent, l.getAttribute('href')])).toEqual([
        ['1 mail à répondreCamille Exemple5 min', '#/simatis/messages/onglet/mails'],
        [
          '3 entrées dans l’Inbox2 comptes rendus à écrire et 1 message LinkedIn15 min',
          '#/simatis/messages/onglet/inbox',
        ],
      ]);
    });

    it('un lot vidé reste en vert, même en revenant sur l’écran ; pas le lendemain', async () => {
      // Un jour que les autres tests n'ont pas rempli.
      vi.setSystemTime(new Date('2027-01-20T09:00:00Z'));
      await afficher(jour({}, { attente }));
      cleanup();
      await afficher(jour({}, { attente: { ...attente, mails: { n: 0, noms: [] } } }));
      expect(within(aValider()).getByText('Mails à jour')).toBeTruthy();
      expect(within(aValider()).getAllByRole('link')).toHaveLength(1);
      cleanup();
      await afficher(jour());
      expect(within(aValider()).getByText('Tout est validé')).toBeTruthy();
      expect(within(aValider()).getByText('Mails à jour, Inbox à jour.')).toBeTruthy();
      cleanup();
      vi.setSystemTime(new Date('2027-01-21T09:00:00Z'));
      await afficher(jour());
      expect(within(aValider()).getByText('Rien à valider pour le moment.')).toBeTruthy();
    });
  });

  describe('Ma journée et le cap', () => {
    it('la frise mène à la fiche, et dit le temps libre ou réservé', async () => {
      await afficher(
        jour({
          agenda: [
            { ...RDV, titre: 'Point passé', debut: a('08:00'), fin: a('08:30') },
            RDV,
            {
              titre: 'B - Marc',
              debut: a('10:30'),
              fin: a('17:00'),
              reserve: true,
              lien: null,
            },
          ],
        }),
      );
      const frise = within(screen.getByRole('region', { name: 'Ma journée' }));
      expect(frise.getAllByRole('listitem').map((l) => l.textContent)).toEqual([
        '9 hPoint passé',
        '10 hmaintenant',
        '50 min libres',
        '10 h 50NordalisDiagnostic, 40 min',
        '11 h 306 h 30 réservées',
      ]);
      expect(frise.getAllByRole('link')).toHaveLength(2);
    });

    it('sans rendez-vous ou sans agenda, le dit simplement', async () => {
      await afficher();
      expect(screen.getByText('Aucun rendez-vous.')).toBeTruthy();
      cleanup();
      // Un créneau réservé n'est pas un rendez-vous, mais il se voit, avec son heure.
      const reserve = { ...RDV, debut: a('10:00'), fin: a('12:00'), reserve: true, lien: null };
      await afficher(jour({ agenda: [reserve] }));
      const frise = within(screen.getByRole('region', { name: 'Ma journée' }));
      expect(frise.getAllByRole('listitem').map((l) => l.textContent)).toContain(
        '11 h2 h réservées',
      );
      cleanup();
      await afficher(jour({}, { agenda: 'erreur' }));
      expect(screen.getByText("L'agenda n'a pas pu être lu.")).toBeTruthy();
      expect(phrase()).toBe('Votre journée');
    });

    it('le cap : rendez-vous obtenus sur le rythme, ou un objectif à définir', async () => {
      await afficher();
      fireEvent.click(bouton('Définir le cap'));
      expect(screen.getByRole('dialog', { name: 'Cap du mois' })).toBeTruthy();
      cleanup();
      const base = jour().ouJenSuis;
      const parSemaine = { contact: 40, reponse: 8, rdv: 2.4, proposition: 1, signe: 0.3 };
      await afficher(
        jour(
          {},
          {
            ouJenSuis: {
              ...base,
              objectifMensuel: 1000,
              reel: { ...base.reel, rdv: 1 },
              rythme: {
                mandatsNecessaires: 4,
                manque: 2,
                signaturesParMois: 1,
                entretien: false,
                parSemaine,
              },
            },
          },
        ),
      );
      expect(bouton(/^Rendez-vous obtenus.*1 sur 3/)).toBeTruthy();
    });
  });

  it('congé : aucune liste, aucune semaine réclamée ; reporter, ou travailler quand même', async () => {
    const sujet = carte('s', { id: 'sujet:s', genre: 'sujet', titre: 'Sujet' });
    await afficherConge({ candidats: [carte('1'), carte('2'), sujet] });
    expect(phrase()).toBe("Vous êtes en congé aujourd'hui");
    expect(screen.getByText('2 tâches attendent votre retour.')).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'À faire vous-même' })).toBeNull();
    expect(screen.queryByText(/à valider/)).toBeNull();
    api.reporterTachesDuJour.mockResolvedValue({});
    fireEvent.click(bouton('Reporter les 2 tâches à jeudi'));
    expect(await screen.findByText('2 tâches reportées à jeudi')).toBeTruthy();
    expect(api.reporterTachesDuJour.mock.calls[0]?.[2]).toHaveLength(2);
    fireEvent.click(bouton('Travailler quand même'));
    expect(titres()).toHaveLength(2);
    // Revenu d'une fiche, le pilote retrouve sa journée de travail.
    cleanup();
    await afficher(jour({ off: true, candidats: [carte('1')] }));
    expect(titres()).toHaveLength(1);
    cleanup();
    sessionStorage.clear();
    await afficherConge({});
    expect(screen.getByText('Rien ne vous est demandé.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Reporter/ })).toBeNull();
  });

  it('congé : la tâche en cours reste à portée, les rendez-vous à confirmer attendent', async () => {
    api.fetchJourCockpit.mockResolvedValue(
      jour({ off: true, enCours: { ...carte('1'), depuis: a('08:40') } }),
    );
    render(ecran(2));
    await screen.findByText("Vous êtes en congé aujourd'hui");
    expect(within(enCours()).getByRole('button', { name: 'Terminé' })).toBeTruthy();
    expect(screen.queryByText('Rien ne vous est demandé.')).toBeNull();
    expect(screen.queryByText('2 rendez-vous à confirmer')).toBeNull();
  });

  it('réponse tardive : ne ramène pas le pilote parti sur un autre écran', async () => {
    await afficher(jour({ candidats: [carte('1', { fiche: '#/mandat-a/fiche/contact/c1' })] }));
    let repondre = () => {};
    api.mettreEnCours.mockReturnValue(new Promise<void>((ok) => (repondre = ok)));
    fireEvent.click(bouton('Commencer : Tâche 1'));
    location.hash = '#/simatis/messages';
    await act(async () => {
      repondre();
      await Promise.resolve();
    });
    await waitFor(() => expect(api.fetchJourCockpit).toHaveBeenCalledTimes(2));
    expect(location.hash).toBe('#/simatis/messages');
  });

  it('terminé : le nombre de choses faites, et le prochain jour travaillé', async () => {
    const faits = [{ ...carte('f1'), faitAt: a('08:30') }];
    const suivant = jour({
      agenda: [{ ...RDV, debut: '2027-01-14T09:00:00.000Z', fin: '2027-01-14T10:00:00.000Z' }],
      candidats: [carte('1'), carte('2'), carte('s', { genre: 'sujet' })],
    });
    api.fetchJourCockpit.mockImplementation((_: string, j: string) =>
      Promise.resolve(j === JOUR ? jour({ faits }) : suivant),
    );
    render(ecran());
    expect(await screen.findByText("C'est terminé pour aujourd'hui")).toBeTruthy();
    expect(screen.getByText('Une chose faite.')).toBeTruthy();
    const apercu = within(await screen.findByRole('region', { name: 'Jeudi 14 janvier' }));
    expect(apercu.getByText('Nordalis à 10 h')).toBeTruthy();
    expect(apercu.getByText('2 tâches prévues')).toBeTruthy();
    expect(api.fetchJourCockpit).toHaveBeenCalledWith('simatis', '2027-01-14');
    // Un agenda illisible n'est pas une journée vide.
    cleanup();
    api.fetchJourCockpit.mockImplementation((_: string, j: string) =>
      Promise.resolve(j === JOUR ? jour({ faits }) : jour({}, { agenda: 'erreur' })),
    );
    render(ecran());
    const illisible = within(await screen.findByRole('region', { name: 'Jeudi 14 janvier' }));
    expect(illisible.getByText('Aucune tâche prévue')).toBeTruthy();
    expect(illisible.queryByText('Aucun rendez-vous')).toBeNull();
    // Ajouter reste possible.
    expect(
      screen.getByRole('textbox', { name: "Ajouter une tâche pour aujourd'hui" }),
    ).toBeTruthy();
  });

  it('« Fait aujourd’hui » se déplie', async () => {
    const faits = Array.from({ length: 7 }, (_, i) => ({ ...carte(`f${i}`), faitAt: a('08:30') }));
    await afficher(jour({ faits, candidats: [carte('1')] }));
    expect(screen.queryByText('Tâche f0')).toBeNull();
    const deplier = bouton("Fait aujourd'hui (7)");
    fireEvent.click(deplier);
    expect(deplier.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByText('Tâche f6')).toBeTruthy();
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
    expect(phrase()).toBe("Rien ne vous attend aujourd'hui");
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

  it('reporte au jour annoncé, et l’annulation rend la date d’origine', async () => {
    await afficher(jour({ candidats: [carte('1', { espace: 'mandat-a' })] }));
    api.reporterTachesDuJour.mockResolvedValue({});
    api.annulerReportDuJour.mockResolvedValue({});
    const reporter = bouton('Reporter à jeudi : Tâche 1');
    // Le verbe se lit : au téléphone, aucune infobulle ne le donne.
    expect(reporter.textContent).toBe('Reporter à jeudi');
    fireEvent.click(reporter);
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
    // Derrière cinq autres, elle est repliée : le message dit qu'elle existe.
    expect(screen.getByText("Ajoutée pour aujourd'hui : Appeler le garage")).toBeTruthy();
  });

  it('le message d’un report en nombre laisse le temps de l’annuler', async () => {
    vi.useFakeTimers({ now: new Date(a('09:00')), shouldAdvanceTime: true });
    await afficherConge({ candidats: [carte('1'), carte('2')] });
    api.reporterTachesDuJour.mockResolvedValue({});
    fireEvent.click(bouton('Reporter les 2 tâches à jeudi'));
    await screen.findByText('2 tâches reportées à jeudi');
    await act(() => vi.advanceTimersByTimeAsync(15_000));
    expect(bouton('Annuler')).toBeTruthy();
    await act(() => vi.advanceTimersByTimeAsync(6_000));
    expect(screen.queryByRole('button', { name: 'Annuler' })).toBeNull();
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
      expect(document.activeElement).toBe(
        screen.getByRole('heading', { name: 'À faire vous-même' }),
      ),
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
    visible();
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
    visible();
    expect(await screen.findByText("L'écran n'est plus à jour. réseau coupé")).toBeTruthy();
    expect(titres()).toEqual(['Tâche 1']);
    vi.setSystemTime(new Date('2027-01-13T07:00:00Z'));
    visible();
    expect(await screen.findByText('réseau coupé')).toBeTruthy();
    expect(screen.queryByText('Tâche 1')).toBeNull();
    expect(api.fetchJourCockpit).toHaveBeenLastCalledWith('simatis', '2027-01-13');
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
    fireEvent.click(bouton('et 3 autres alertes'));
    const fenetre = screen.getByRole('dialog', { name: 'À régler' });
    expect(within(fenetre).getAllByRole('listitem')).toHaveLength(4);
    expect(
      within(fenetre).getByRole('link', { name: 'Voir les rendez-vous' }).getAttribute('href'),
    ).toBe('#/simatis/rendez-vous');
  });

  describe('routines bloquées', () => {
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
      // Elle a sa place à part ; les autres gardent leur ligne.
      expect(document.querySelector('.aj-alerte.rouge')?.textContent).toContain('Claude');
      expect(screen.getByText(/^Agenda indisponible :/)).toBeTruthy();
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

  it('programme indisponible : « Réessayer » relit, « Plus » reste ouvert', async () => {
    api.fetchJourCockpit.mockRejectedValueOnce(new Error('panne fictive'));
    render(ecran());
    expect(await screen.findByText(/panne fictive/)).toBeTruthy();
    expect(phrase()).toBe("Votre journée n'a pas pu s'afficher");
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
    await afficher(jour({ candidats: [carte('1')] }));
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
    visible();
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
      expect(titres()).toEqual([]);
      expect(
        within(aValider())
          .getByRole('link', { name: /^2 relances de campagne à relire/ })
          .getAttribute('href'),
      ).toBe('#/mandat-a/prospection/ouvrir/k1');
    });

    it('un appel ouvre la fiche d’appel sur place, sans passer en cours', async () => {
      const contact = { ...tache('m1').contact, telephone: '0600000000' };
      api.fetchTaches.mockResolvedValue({
        enRetard: [{ ...tache('m1'), type: 'appel', canal: 'appel', contact }],
        taches: [],
      });
      const appel = relance('m1', { mail: undefined, appel: true, titre: 'Appeler Camille' });
      await afficher(jour({ candidats: [appel, carte('2')] }));
      fireEvent.click(bouton('Commencer : Appeler Camille'));
      expect(await screen.findByText("Objectif de l'appel")).toBeTruthy();
      expect(api.mettreEnCours).not.toHaveBeenCalled();
    });

    // Deux tâches pour la même personne : un seul mail, qui coche les deux.
    const memePersonne = () => {
      const { contact } = tache('m1');
      api.fetchTaches.mockResolvedValue({
        enRetard: [tache('m1'), { ...tache('m2'), contact }],
        taches: [],
      });
    };
    const envoyer = async () => {
      await screen.findByText(/Action 1 sur 1/);
      expect(api.mettreEnCours).not.toHaveBeenCalled();
      fireEvent.click(bouton(/Envoyer le mail/));
      await screen.findByRole('dialog', { name: 'Séquence terminée' });
      expect(api.marquerTacheFaite.mock.calls).toEqual(
        expect.arrayContaining([
          ['mandat-a', 'm1'],
          ['mandat-a', 'm2'],
        ]),
      );
    };

    it('un mail seul s’ouvre comme les autres, avec toutes les tâches de la personne', async () => {
      memePersonne();
      await afficher(jour({ candidats: [relance('m1'), relance('m2', { personne: 'm1' })] }));
      fireEvent.click(bouton(/^Voir le détail/));
      fireEvent.click(bouton('Commencer : Relancer m1'));
      await envoyer();
    });

    it.each([
      ['« Reprendre »', 'Reprendre'],
      ['le lot', /^1 relance à relire/],
    ])('%s n’oublie pas la tâche déjà en cours pour la même personne', async (_, nom) => {
      memePersonne();
      const prete = (id: string) => relance(id, { mail: 'prete', personne: 'm1' });
      await afficher(
        jour({ enCours: { ...prete('m1'), depuis: a('08:40') }, candidats: [prete('m2')] }),
      );
      fireEvent.click(bouton(nom));
      await envoyer();
    });

    it.each([
      ['à heure fixée', { mail: undefined, ecrire: true, urgence: 'heure' }],
      ['que Claude doit encore préparer', { mail: 'attendue' }],
    ] as const)('un mail %s s’écrit aussi sur place', async (_, c) => {
      await afficher(
        jour({
          candidats: [relance('m1', { ...c, fiche: '#/mandat-a/fiche/contact/m1' })],
          relances: { 'mandat-a': { max: 8, preparation: 'demandee' } },
        }),
      );
      const liste = screen.queryByRole('button', { name: /^Voir la liste/ });
      if (liste) fireEvent.click(liste);
      fireEvent.click(bouton('Commencer : Relancer m1'));
      await screen.findByText(/Action 1 sur 1/);
      expect(api.mettreEnCours).not.toHaveBeenCalled();
    });

    it('un lot sur plusieurs espaces : chaque mail se lit et s’écrit dans le sien', async () => {
      const mienne = { ...tache('m9'), instance: { slug: 'simatis', nom: 'Mon activité' } };
      api.fetchTaches.mockImplementation((espace: string) =>
        Promise.resolve({ enRetard: [espace === 'simatis' ? mienne : tache('m1')], taches: [] }),
      );
      const prete = (id: string, espace: string) => relance(id, { mail: 'prete', espace });
      await afficher(jour({ candidats: [prete('m9', 'simatis'), prete('m1', 'mandat-a')] }));
      fireEvent.click(bouton(/^2 relances à relire/));
      await screen.findByText(/Action 1 sur 2/);
      fireEvent.click(bouton('+3 jours'));
      await screen.findByText(/Action 2 sur 2/);
      fireEvent.click(bouton('+3 jours'));
      await screen.findByRole('dialog', { name: 'Séquence terminée' });
      expect(api.updateTache.mock.calls.map((c) => c.slice(0, 2) as unknown)).toEqual([
        ['simatis', 'm9'],
        ['mandat-a', 'm1'],
      ]);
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
        fireEvent.click(bouton(/^2 relances à relire/));
        await screen.findByText(/Action 1 sur 2/);
      };

      const attendue = (id: string) => relance(id, { mail: 'attendue' });
      it('celles que Claude préparera se disent sous les lots, et se lancent d’un clic', async () => {
        await afficher(
          jour({
            candidats: [relance('m0', { mail: 'prete' }), attendue('m1'), attendue('m2')],
            relances: { 'mandat-a': routine },
          }),
        );
        expect(titres()).toEqual([]);
        expect(
          screen.getByText('Claude doit encore préparer 2 relances pour Mandat Alpha.'),
        ).toBeTruthy();
        fireEvent.click(bouton('Voir la liste : Mandat Alpha'));
        expect(screen.getByRole('checkbox', { name: 'Fait : Relancer m1' })).toBeTruthy();
        api.lancerRoutine.mockResolvedValue({});
        api.fetchJourCockpit.mockResolvedValue(
          jour({
            candidats: [attendue('m1'), attendue('m2')],
            relances: { 'mandat-a': { max: 8, preparation: 'demandee' } },
          }),
        );
        fireEvent.click(bouton('Préparer maintenant : Mandat Alpha'));
        await waitFor(() =>
          expect(api.lancerRoutine).toHaveBeenCalledWith('mandat-a', 'quotidienne'),
        );
        expect(
          await screen.findByText('Claude va bientôt préparer 2 relances pour Mandat Alpha.'),
        ).toBeTruthy();
        expect(screen.queryByRole('button', { name: /^Préparer maintenant/ })).toBeNull();
      });

      it('ne promet pas « bientôt » quand le Mac dort', async () => {
        api.fetchBilanRoutines.mockResolvedValue(
          bilan({ blocage: { type: 'mac', depuis: null }, enAttente: 1 }),
        );
        await afficher(
          jour({
            candidats: [attendue('m1')],
            relances: { 'mandat-a': { max: 8, preparation: 'demandee' } },
          }),
        );
        expect(
          await screen.findByText(
            'Claude préparera 1 relance pour Mandat Alpha dès que le Mac sera réveillé.',
          ),
        ).toBeTruthy();
      });

      it('ne dit que Claude y travaille que lorsqu’il a commencé', async () => {
        await afficher(
          jour({
            candidats: [attendue('m1')],
            relances: { 'mandat-a': { max: 8, preparation: 'en_cours' } },
          }),
        );
        expect(
          screen.getByText('Claude prépare 1 relance pour Mandat Alpha en ce moment.'),
        ).toBeTruthy();
      });

      it('le lot plein, il faut d’abord le relire', async () => {
        await afficher(
          jour({
            candidats: [relance('m0', { mail: 'prete' }), attendue('m1')],
            relances: { 'mandat-a': { max: 1, preparation: null } },
          }),
        );
        expect(
          screen.getByText('1 autre relance pour Mandat Alpha, dès que celles-ci seront relues.'),
        ).toBeTruthy();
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
        fireEvent.click(bouton(/^1 relance à relire/));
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
