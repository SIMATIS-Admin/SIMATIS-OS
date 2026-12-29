// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ActionDuPlan, CandidatCockpit, CockpitClient } from '../../api.js';

const api = vi.hoisted(() => ({
  annulerReportChezClient: vi.fn(),
  changerDureeChezClient: vi.fn(),
  fetchBilanRoutines: vi.fn(),
  fetchCockpitClient: vi.fn(),
  fetchRadar: vi.fn(),
  lancerRoutine: vi.fn(),
  marquerSujetTraite: vi.fn(),
  marquerTacheFaite: vi.fn(),
  reconnecterClaude: vi.fn(),
  remettreSujet: vi.fn(),
  reporterChezClient: vi.fn(),
  updateTache: vi.fn(),
}));
vi.mock('../../api.js', () => api);

import { Client } from './Client.js';

// Mardi 12 janvier 2027, 10 h à Paris. Données fictives.
const JOUR = '2027-01-12';
const carte = (id: string, c: Partial<CandidatCockpit> = {}): CandidatCockpit => ({
  id: `tache:${id}`,
  genre: 'tache',
  sourceId: id,
  espace: 'mandat-a',
  titre: `Tâche ${id}`,
  minutes: 15,
  estimee: false,
  urgence: null,
  echeance: `${JOUR}T11:00:00.000Z`,
  echeanceChoisie: false,
  ...c,
});
const action = (id: string, a: Partial<ActionDuPlan> = {}): ActionDuPlan => ({
  id,
  ref: id,
  titre: `Action ${id}`,
  fin: '2027-01-20',
  retard: 0,
  bloquee: false,
  qui: { nom: 'Marc', prenom: null, camp: 'pilote' },
  ...a,
});
const LEA = { nom: 'Léa Fontaine', prenom: 'Léa', camp: 'client' as const };
const plan = (p: Partial<NonNullable<CockpitClient['plan']>> = {}): CockpitClient['plan'] => ({
  id: 'p1',
  faites: 9,
  total: 14,
  retards: 1,
  actions: [action('1.4', { fin: '2026-12-31', retard: 12, qui: LEA }), action('2.1')],
  indicateurs: [
    { id: 'i1', libelle: 'Rendez-vous', valeur: 8, unite: 'nombre', cible: 12, progression: 50 },
    {
      id: 'i2',
      libelle: 'Devis relancés',
      valeur: 58,
      unite: 'pourcent',
      cible: null,
      progression: null,
    },
  ],
  ...p,
});
const lu = (c: Partial<CockpitClient> = {}, candidats: CandidatCockpit[] = []): CockpitClient => ({
  agenda: 'ok',
  selection: { candidats, enCours: null, relances: {}, reporterAu: '2027-01-14' },
  attente: {
    inbox: { n: 0, natures: {}, proposees: 0 },
    mails: { n: 0, noms: [] },
    campagnes: [],
  },
  rdv: [],
  plan: null,
  dates: [],
  ...c,
});
const RUBRIQUES = ['État commercial', 'Relances', 'Activité récente'].map((titre) => ({
  id: titre,
  titre,
  contenu: <p>Contenu : {titre}</p>,
}));
const afficher = async (c: CockpitClient = lu(), aConfirmer = 0) => {
  api.fetchCockpitClient.mockResolvedValue(c);
  render(
    <Client
      slug="mandat-a"
      nom="Mandat Alpha"
      dansBoite="dans l’Inbox"
      aConfirmer={aConfirmer}
      rubriques={RUBRIQUES}
    />,
  );
  await screen.findByRole('region', { name: 'Prochaines dates' });
};
const phrase = () => screen.getByRole('heading', { level: 2 }).textContent;
const bloc = (name: string) => screen.getByRole('region', { name });

describe('Cockpit d’un client', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(`${JOUR}T09:00:00Z`) });
    location.hash = '';
    api.fetchBilanRoutines.mockResolvedValue(null);
    api.fetchRadar.mockResolvedValue({ ontRepondu: { total: 0 } });
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.resetAllMocks();
  });

  it('sans plan validé, garde le même écran sans ce bloc', async () => {
    await afficher(lu({}, [carte('a')]));
    expect(screen.getByText('Mardi 12 janvier')).toBeTruthy();
    expect(phrase()).toBe('Une tâche vous attend');
    expect(screen.queryByRole('region', { name: 'Plan d’action' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Depuis le début du mandat' })).toBeNull();
    expect(within(bloc('À faire vous-même')).getByText('Tâche a')).toBeTruthy();
    expect(bloc('Prochaines dates').textContent).toContain('Aucune date à venir.');
  });

  it('montre les actions du plan, leurs chiffres et les prochaines dates', async () => {
    await afficher(
      lu({
        plan: plan(),
        dates: [
          {
            genre: 'rdv',
            titre: 'V - Alpha x Marc - Comité commercial',
            date: `${JOUR}T13:00:00.000Z`,
            lien: '#/simatis/fiche/rdv/e1',
          },
          { genre: 'jalon', titre: 'Lancement', date: '2027-01-20', lien: '#/plan' },
        ],
      }),
    );
    const [tard, aLheure] = within(bloc('Plan d’action')).getAllByRole('listitem');
    expect(tard?.textContent).toContain('Léa Fontaine, pour le 31 décembre');
    expect(tard?.textContent).toContain('12 jours de retard');
    expect(aLheure?.textContent).toContain('Vous, pour le 20 janvier');
    expect(
      within(aLheure!).getByRole('link', { name: 'Ouvrir : Action 2.1' }).getAttribute('href'),
    ).toBe('#/mandat-a/plan-action/ouvrir/p1');

    const chiffres = bloc('Depuis le début du mandat').textContent.replaceAll('\u00a0', ' ');
    expect(chiffres).toContain('Actions terminées9 sur 14');
    expect(chiffres).toContain('Rendez-vous8, cible 12');
    expect(chiffres).toMatch(/Devis relancés58 %$/);
    const dates = within(bloc('Prochaines dates')).getAllByRole('listitem');
    expect(dates.map((x) => x.textContent)).toEqual([
      'Comité commercial14 h',
      'LancementJalon du planmer. 20 janv.',
    ]);
  });

  it('relancer prépare un message à relire et à copier, sans rien envoyer', async () => {
    await afficher(lu({ plan: plan() }));
    fireEvent.click(screen.getByRole('button', { name: 'Relancer Léa' }));
    const fenetre = screen.getByRole('dialog', { name: 'Relancer Léa Fontaine' });
    const texte = within(fenetre).getByRole<HTMLTextAreaElement>('textbox');
    expect(texte.value).toMatch(/^Bonjour Léa,\n\nNous avions prévu «\u00a0Action 1.4\u00a0»/);
    fireEvent.change(texte, { target: { value: 'Autre texte' } });
    expect(texte.value).toBe('Autre texte');
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Fermer' }));
    // Le même geste depuis la ligne du plan.
    fireEvent.click(screen.getByRole('button', { name: 'Relancer Léa : Action 1.4' }));
    expect(screen.getByRole('dialog', { name: 'Relancer Léa Fontaine' })).toBeTruthy();
  });

  it('coche une tâche dans l’espace du client, et l’annule', async () => {
    api.marquerTacheFaite.mockResolvedValue({ simulation: false });
    api.updateTache.mockResolvedValue({});
    await afficher(lu({}, [carte('a')]));
    api.fetchCockpitClient.mockResolvedValue(lu());
    fireEvent.click(screen.getByRole('checkbox', { name: 'Fait : Tâche a' }));
    await waitFor(() => expect(phrase()).toBe('Rien ne vous attend chez Mandat Alpha'));
    expect(api.marquerTacheFaite).toHaveBeenCalledWith('mandat-a', 'a');
    fireEvent.click(await screen.findByRole('button', { name: 'Annuler' }));
    await waitFor(() =>
      expect(api.updateTache).toHaveBeenCalledWith('mandat-a', 'a', { fait: false }),
    );
  });

  it('reporte au jour annoncé, puis rend sa date', async () => {
    api.reporterChezClient.mockResolvedValue({ ok: true });
    api.annulerReportChezClient.mockResolvedValue({ ok: true });
    await afficher(lu({}, [carte('a')]));
    fireEvent.click(screen.getByRole('button', { name: 'Reporter à jeudi : Tâche a' }));
    expect(await screen.findByText('Reporté à jeudi : Tâche a')).toBeTruthy();
    expect(api.reporterChezClient).toHaveBeenCalledWith('mandat-a', '2027-01-14', ['a']);
    fireEvent.click(screen.getByRole('button', { name: 'Annuler' }));
    await waitFor(() =>
      expect(api.annulerReportChezClient).toHaveBeenCalledWith('mandat-a', [
        { slug: 'mandat-a', id: 'a', echeance: `${JOUR}T11:00:00.000Z`, choisie: false },
      ]),
    );
  });

  it('commencer ouvre la fiche, la page où l’on écrit, ou à défaut la liste des tâches', async () => {
    await afficher(
      lu({}, [
        carte('a', { fiche: '#/mandat-a/fiche/contact/c1' }),
        carte('b'),
        carte('c', { mail: 'prete', personne: 'p' }),
      ]),
    );
    const ouvrir = (nom: string) => {
      fireEvent.click(screen.getByRole('button', { name: nom }));
      return location.hash;
    };
    expect(ouvrir('Commencer : Tâche a')).toBe('#/mandat-a/fiche/contact/c1');
    expect(ouvrir('Commencer : Tâche b')).toBe('#/mandat-a/taches');
    expect(
      within(bloc('À valider'))
        // Le nom du client ne se répète pas sous le lot.
        .getByRole('link', { name: /^1 relance à relire ?15 min$/ })
        .getAttribute('href'),
    ).toBe('#/mandat-a/cockpit/enchainer/relances');
  });

  it('« Plus » garde les rubriques et dit combien de contacts ont répondu', async () => {
    api.fetchRadar.mockResolvedValue({ ontRepondu: { total: 3 } });
    await afficher(lu(), 2);
    fireEvent.click(screen.getByRole('button', { name: 'Plus' }));
    expect(
      await screen.findByRole('button', { name: 'Contacts qui ont répondu (3)' }),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Relances' }));
    expect(
      within(screen.getByRole('dialog', { name: 'Relances' })).getByText(/Contenu/),
    ).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Voir les rendez-vous' }).getAttribute('href')).toBe(
      '#/mandat-a/rendez-vous',
    );
  });

  it('dit que l’agenda ne répond pas, et propose de réessayer quand rien ne se lit', async () => {
    await afficher(lu({ agenda: 'erreur' }));
    expect(screen.getByText('Agenda indisponible : des rendez-vous peuvent manquer.')).toBeTruthy();
    expect(bloc('Prochaines dates').textContent).toContain('L’agenda n’a pas pu être lu.');
    cleanup();
    api.fetchCockpitClient.mockRejectedValue(new TypeError('coupé'));
    render(
      <Client slug="mandat-a" nom="Mandat Alpha" dansBoite="" aConfirmer={0} rubriques={[]} />,
    );
    expect(await screen.findByText(/L'OS ne répond pas/)).toBeTruthy();
    expect(phrase()).toBe("Le Cockpit n'a pas pu s'afficher");
    api.fetchCockpitClient.mockResolvedValue(lu());
    fireEvent.click(screen.getByRole('button', { name: 'Réessayer' }));
    await waitFor(() => expect(phrase()).toBe('Rien ne vous attend chez Mandat Alpha'));
  });
});
