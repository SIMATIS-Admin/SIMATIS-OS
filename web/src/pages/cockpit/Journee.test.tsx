// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ElementProgramme, JourCockpit } from '../../api.js';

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
}));
vi.mock('../../api.js', () => api);

import { Journee } from './Journee.js';

// Données fictives : un espace Mon activité « simatis » et un mandat « mandat-a ».
const aujourdhui = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Paris',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
}).format(new Date());

const el = (
  e: Partial<ElementProgramme> & Pick<ElementProgramme, 'id' | 'genre' | 'titre'>,
): ElementProgramme => ({
  espace: 'simatis',
  debut: null,
  minutes: 30,
  source: { type: 'tache', id: e.id, slug: 'simatis' },
  retard: false,
  ...e,
});

const jour = (modif: Partial<JourCockpit> = {}): JourCockpit => ({
  programme: {
    jour: aujourdhui,
    espaceDuJour: 'simatis',
    elements: [],
    aPlacer: [],
    debordement: [],
    genereAt: '2026-12-11T06:45:00.000Z',
  },
  presence: { slug: null, inconnus: [], autres: [] },
  agenda: 'ok',
  ouJenSuis: {
    rythme: {
      mandatsNecessaires: 4,
      manque: 2,
      signaturesParMois: 1,
      parSemaine: { contact: 40, reponse: 8, rdv: 2, proposition: 1, signe: 0.25 },
      entretien: false,
    },
    reel: { mails: 12, demandes: 6, reponses: 3, rdv: 1, propositions: 0, signes: 0 },
    actifs: { nombre: 2, recurrentMensuel: 3000, panier: 1500 },
    objectifMensuel: 6000,
    exceptionnelsDuMois: 0,
    taux: [{ de: 'contact', valeur: 0.2, origine: 'estime' }],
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

const avec = (elements: ElementProgramme[], modif: Partial<JourCockpit> = {}) => {
  const j = jour(modif);
  return { ...j, programme: { ...j.programme, ...modif.programme, elements } };
};

const programme = () => screen.findByRole('region', { name: 'Programme' });

describe('Journee', () => {
  afterEach(() => {
    cleanup();
    vi.resetAllMocks();
  });

  it("« Réglages » ouvre la fenêtre de l'objectif", async () => {
    api.fetchJourCockpit.mockResolvedValue(jour());
    api.fetchObjectifCockpit.mockReturnValue(new Promise(() => undefined));
    api.fetchPipeline.mockReturnValue(new Promise(() => undefined));
    render(<Journee slug="simatis" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Réglages' }));
    expect(screen.getByRole('dialog', { name: "Réglages de l'objectif" })).toBeTruthy();
    expect(api.fetchObjectifCockpit).toHaveBeenCalledWith('simatis');
  });

  it("demande le programme du jour de Paris et l'affiche dans l'ordre des heures", async () => {
    api.fetchJourCockpit.mockResolvedValue(
      avec([
        el({
          id: 'tache:2',
          genre: 'tache',
          titre: 'Préparer la revue',
          debut: '2026-12-11T13:00:00Z',
        }),
        el({
          id: 'evenement:1',
          genre: 'rdv',
          titre: 'Point dirigeant',
          debut: '2026-12-11T09:00:00Z',
          source: { type: 'evenement', id: '1', slug: 'simatis' },
        }),
      ]),
    );
    render(<Journee slug="simatis" />);
    const liste = await programme();
    expect(api.fetchJourCockpit).toHaveBeenCalledWith('simatis', aujourdhui);
    const texte = liste.textContent ?? '';
    expect(texte.indexOf('Point dirigeant')).toBeLessThan(texte.indexOf('Préparer la revue'));
    expect(texte).toContain('10:00');
  });

  it("coche une tâche d'un mandat avec le slug du mandat, puis recharge la journée", async () => {
    const tache = el({
      id: 'tache:t1',
      genre: 'tache',
      titre: 'Cartographie du segment',
      espace: 'mandat-a',
      debut: '2026-12-11T09:00:00Z',
      source: { type: 'tache', id: 't1', slug: 'mandat-a' },
    });
    api.fetchJourCockpit.mockResolvedValue(avec([tache]));
    api.marquerTacheFaite.mockResolvedValue({});
    render(<Journee slug="simatis" />);
    const liste = await programme();
    // L'espace d'un autre mandat se lit en étiquette (le sélecteur d'espace porte aussi son nom).
    expect(liste.querySelector('.badge.blue')?.textContent).toBe('Mandat Alpha');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Fait : Cartographie du segment' }));
    await waitFor(() => expect(api.marquerTacheFaite).toHaveBeenCalledWith('mandat-a', 't1'));
    await waitFor(() => expect(api.fetchJourCockpit).toHaveBeenCalledTimes(2));
  });

  it('coche une action venue de l’Inbox avec le slug de son espace', async () => {
    api.fetchJourCockpit.mockResolvedValue(
      avec([
        el({
          id: 'bloc:1',
          genre: 'bloc',
          titre: "Bloc d'actions",
          minutes: 20,
          debut: '2026-12-11T07:30:00Z',
          source: { type: 'seance', id: 'bloc-1', slug: 'simatis' },
        }),
        el({
          id: 'sujet:s1',
          genre: 'action',
          titre: 'Répondre à la question reçue',
          espace: 'mandat-a',
          minutes: 5,
          debut: '2026-12-11T07:30:00Z',
          source: { type: 'sujet', id: 's1', slug: 'mandat-a' },
        }),
      ]),
    );
    api.marquerSujetTraite.mockResolvedValue({});
    render(<Journee slug="simatis" />);
    await programme();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Fait : Répondre à la question reçue' }));
    await waitFor(() => expect(api.marquerSujetTraite).toHaveBeenCalledWith('mandat-a', 's1'));
  });

  it("montre un bloc comme un bloc d'actions, jamais comme une séance", async () => {
    api.fetchJourCockpit.mockResolvedValue(
      avec([
        el({
          id: 'bloc:1',
          genre: 'bloc',
          titre: "Bloc d'actions",
          minutes: 20,
          debut: '2026-12-11T07:30:00Z',
          source: { type: 'seance', id: 'bloc-1', slug: 'simatis' },
        }),
      ]),
    );
    render(<Journee slug="simatis" />);
    const liste = await programme();
    expect(liste.textContent).toContain('Actions · 20 min');
    expect(within(liste).queryByRole('link', { name: /Ouvrir/ })).toBeNull();
    expect(within(liste).queryByRole('checkbox')).toBeNull();
  });

  it("ouvre une séance dans l'écran du module, avec son objectif, et la coche", async () => {
    api.fetchJourCockpit.mockResolvedValue(
      avec([
        el({
          id: 'seance:simatis:mails',
          genre: 'seance',
          titre: 'Mails de prospection',
          minutes: 60,
          objectif: 8,
          ecran: '#/simatis/prospection',
          debut: '2026-12-11T13:00:00Z',
          source: { type: 'seance', id: 'mails', slug: 'simatis' },
        }),
      ]),
    );
    api.marquerSeance.mockResolvedValue({ seancesFaites: ['mails'] });
    render(<Journee slug="simatis" />);
    const liste = await programme();
    expect(liste.textContent).toContain('8 mails');
    const ouvrir = within(liste).getByRole('link', { name: 'Ouvrir Mails de prospection' });
    expect(ouvrir.getAttribute('href')).toBe('#/simatis/prospection');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Fait : Mails de prospection' }));
    await waitFor(() =>
      expect(api.marquerSeance).toHaveBeenCalledWith('simatis', aujourdhui, 'mails', true),
    );
  });

  it('montre une erreur sur place quand la case ne peut pas être cochée', async () => {
    api.fetchJourCockpit.mockResolvedValue(
      avec([
        el({ id: 'tache:t1', genre: 'tache', titre: 'Relire', debut: '2026-12-11T09:00:00Z' }),
      ]),
    );
    api.marquerTacheFaite.mockRejectedValue(new Error('CRM indisponible'));
    render(<Journee slug="simatis" />);
    await programme();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Fait : Relire' }));
    expect((await screen.findByRole('alert')).textContent).toContain('CRM indisponible');
  });

  it('change le mandat du jour puis affiche la journée recalculée', async () => {
    api.fetchJourCockpit.mockResolvedValue(jour());
    api.choisirMandatDuJour.mockResolvedValue(
      avec(
        [el({ id: 'tache:t9', genre: 'tache', titre: 'Atelier', debut: '2026-12-11T09:00:00Z' })],
        {
          programme: { ...jour().programme, espaceDuJour: 'mandat-a' },
        },
      ),
    );
    render(<Journee slug="simatis" />);
    const choix = await screen.findByRole('combobox', { name: 'Mandat du jour' });
    expect((choix as HTMLSelectElement).value).toBe('mon-activite');
    fireEvent.change(choix, { target: { value: 'mandat-a' } });
    await waitFor(() =>
      expect(api.choisirMandatDuJour).toHaveBeenCalledWith('simatis', aujourdhui, 'mandat-a'),
    );
    expect(await screen.findByText('Atelier')).toBeTruthy();
    expect((choix as HTMLSelectElement).value).toBe('mandat-a');
  });

  it("dit quand le mandat du jour vient de l'agenda", async () => {
    api.fetchJourCockpit.mockResolvedValue(
      jour({
        programme: { ...jour().programme, espaceDuJour: 'mandat-a' },
        presence: { slug: 'mandat-a', inconnus: [], autres: [] },
      }),
    );
    render(<Journee slug="simatis" />);
    expect(await screen.findByText("d'après l'agenda")).toBeTruthy();
  });

  it('réorganise la suite de la journée', async () => {
    api.fetchJourCockpit.mockResolvedValue(jour());
    api.reorganiserJour.mockResolvedValue(jour());
    render(<Journee slug="simatis" />);
    fireEvent.click(
      await screen.findByRole('button', { name: 'Réorganiser la suite de la journée' }),
    );
    await waitFor(() => expect(api.reorganiserJour).toHaveBeenCalledWith('simatis', aujourdhui));
  });

  it('signale ce qui ne tient pas dans la journée', async () => {
    const j = jour();
    api.fetchJourCockpit.mockResolvedValue({
      ...j,
      programme: {
        ...j.programme,
        debordement: [
          el({ id: 'tache:a', genre: 'tache', titre: 'Dossier A' }),
          el({ id: 'tache:b', genre: 'tache', titre: 'Dossier B' }),
        ],
        aPlacer: [el({ id: 'tache:c', genre: 'tache', titre: 'Urgence C' })],
      },
    });
    render(<Journee slug="simatis" />);
    expect(await screen.findByText('2 éléments ne tiennent pas dans la journée')).toBeTruthy();
    expect(screen.getByText('À placer (1)')).toBeTruthy();
  });

  it("avertit quand l'agenda est indisponible", async () => {
    api.fetchJourCockpit.mockResolvedValue(jour({ agenda: 'erreur' }));
    render(<Journee slug="simatis" />);
    expect(
      await screen.findByText(
        'Agenda indisponible : les rendez-vous peuvent manquer. Réessayez avec Réorganiser.',
      ),
    ).toBeTruthy();
  });

  it('nomme les invitations « P - » sans mandat connu', async () => {
    api.fetchJourCockpit.mockResolvedValue(
      jour({ presence: { slug: null, inconnus: ['Société Bêta'], autres: [] } }),
    );
    render(<Journee slug="simatis" />);
    expect(
      await screen.findByText(
        'Invitation « P - Société Bêta » : aucun mandat de ce nom — à renseigner dans les réglages',
      ),
    ).toBeTruthy();
  });

  it('affiche la raison quand le rythme ne peut pas être calculé', async () => {
    const j = jour();
    api.fetchJourCockpit.mockResolvedValue({
      ...j,
      ouJenSuis: {
        ...j.ouJenSuis,
        rythme: null,
        raison: 'Objectif mensuel non défini : saisissez-le dans les réglages.',
      },
    });
    render(<Journee slug="simatis" />);
    expect(
      await screen.findByText('Objectif mensuel non défini : saisissez-le dans les réglages.'),
    ).toBeTruthy();
  });

  it('présente le réel sur les 7 derniers jours, avec l’origine des taux en texte brut', async () => {
    const j = jour();
    api.fetchJourCockpit.mockResolvedValue({
      ...j,
      ouJenSuis: {
        ...j.ouJenSuis,
        taux: [
          { de: 'contact', valeur: 0.2, origine: 'estime', source: '<b>x</b>' },
          { de: 'reponse', valeur: 0.25, origine: 'saisi' },
          { de: 'rdv', valeur: 0.5, origine: 'mesure' },
        ],
      },
    });
    render(<Journee slug="simatis" />);
    const bloc = await screen.findByRole('region', { name: "Où j'en suis" });
    expect(bloc.textContent).toContain('7 derniers jours');
    // Le rythme est une fenêtre glissante, jamais la semaine du calendrier (le temps par espace, lui, l'est).
    expect(within(bloc).getByRole('heading', { name: 'Rythme, 7 derniers jours' })).toBeTruthy();
    expect(within(bloc).getByText('estimé')).toBeTruthy();
    expect(within(bloc).getByText('saisi')).toBeTruthy();
    expect(within(bloc).getByText('mesuré')).toBeTruthy();
    expect(within(bloc).getByText('<b>x</b>')).toBeTruthy();
    expect(bloc.querySelector('b')).toBeNull();
    // Contacts réels = mails + demandes.
    expect(bloc.textContent).toContain('18 / 40');
  });

  it("ne dit pas « d'après l'agenda » quand le pilote a forcé le même mandat", async () => {
    api.fetchJourCockpit.mockResolvedValue(
      jour({
        programme: { ...jour().programme, espaceDuJour: 'mandat-a' },
        presence: { slug: 'mandat-a', inconnus: [], autres: [] },
        mandatChoisi: 'mandat-a',
      }),
    );
    render(<Journee slug="simatis" />);
    await programme();
    expect(screen.queryByText("d'après l'agenda")).toBeNull();
  });

  it("« Selon l'agenda » annule le choix forcé (slug null)", async () => {
    api.fetchJourCockpit.mockResolvedValue(jour({ mandatChoisi: 'mon-activite' }));
    api.choisirMandatDuJour.mockResolvedValue(jour());
    render(<Journee slug="simatis" />);
    const choix = await screen.findByRole('combobox', { name: 'Mandat du jour' });
    fireEvent.change(choix, { target: { value: '' } });
    await waitFor(() =>
      expect(api.choisirMandatDuJour).toHaveBeenCalledWith('simatis', aujourdhui, null),
    );
  });

  it('le total prévu ne compte pas deux fois les actions du bloc', async () => {
    const debut = '2026-12-11T07:30:00Z';
    api.fetchJourCockpit.mockResolvedValue(
      avec([
        el({
          id: 'bloc:1',
          genre: 'bloc',
          titre: "Bloc d'actions",
          minutes: 20,
          debut,
          source: { type: 'seance', id: 'bloc-1', slug: 'simatis' },
        }),
        el({ id: 'tache:a1', genre: 'action', titre: 'Appel A', minutes: 10, debut }),
        el({ id: 'tache:a2', genre: 'action', titre: 'Appel B', minutes: 10, debut }),
        el({
          id: 'tache:t1',
          genre: 'tache',
          titre: 'Dossier',
          minutes: 60,
          debut: '2026-12-11T09:00:00Z',
        }),
      ]),
    );
    render(<Journee slug="simatis" />);
    const liste = await programme();
    expect(liste.textContent).toContain('1 h 20 prévues');
  });

  it("coche chaque action d'un bloc dans son propre espace", async () => {
    const debut = '2026-12-11T07:30:00Z';
    api.fetchJourCockpit.mockResolvedValue(
      avec([
        el({
          id: 'bloc:1',
          genre: 'bloc',
          titre: "Bloc d'actions",
          minutes: 20,
          debut,
          source: { type: 'seance', id: 'bloc-1', slug: 'simatis' },
        }),
        el({
          id: 'tache:a1',
          genre: 'action',
          titre: 'Relance du mandat',
          minutes: 5,
          debut,
          espace: 'mandat-a',
          source: { type: 'tache', id: 'a1', slug: 'mandat-a' },
        }),
        el({
          id: 'tache:a2',
          genre: 'action',
          titre: 'Relance maison',
          minutes: 5,
          debut,
          source: { type: 'tache', id: 'a2', slug: 'simatis' },
        }),
      ]),
    );
    api.marquerTacheFaite.mockResolvedValue({});
    render(<Journee slug="simatis" />);
    const liste = await programme();
    const bloc = within(liste).getByText('Actions · 20 min').closest('li')!;
    fireEvent.click(within(bloc).getByRole('checkbox', { name: 'Fait : Relance du mandat' }));
    await waitFor(() => expect(api.marquerTacheFaite).toHaveBeenCalledWith('mandat-a', 'a1'));
    await waitFor(() => expect(api.fetchJourCockpit).toHaveBeenCalledTimes(2));
    fireEvent.click(within(bloc).getByRole('checkbox', { name: 'Fait : Relance maison' }));
    await waitFor(() => expect(api.marquerTacheFaite).toHaveBeenCalledWith('simatis', 'a2'));
  });

  it('dit que la case est cochée quand seul le rechargement échoue', async () => {
    api.fetchJourCockpit.mockResolvedValueOnce(
      avec([
        el({ id: 'tache:t1', genre: 'tache', titre: 'Relire', debut: '2026-12-11T09:00:00Z' }),
      ]),
    );
    api.fetchJourCockpit.mockRejectedValueOnce(new Error('hors ligne'));
    api.marquerTacheFaite.mockResolvedValue({});
    render(<Journee slug="simatis" />);
    await programme();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Fait : Relire' }));
    expect((await screen.findByRole('alert')).textContent).toBe(
      "Case cochée, mais l'écran n'a pas pu se recharger",
    );
  });

  it("montre une notice neutre quand l'agenda n'est pas connecté", async () => {
    api.fetchJourCockpit.mockResolvedValue(jour({ agenda: 'non_configure' }));
    render(<Journee slug="simatis" />);
    expect(
      await screen.findByText(
        'Agenda non connecté : le programme ne contient pas les rendez-vous.',
      ),
    ).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('signale chaque autre présence du jour, avec le nom du mandat', async () => {
    api.fetchJourCockpit.mockResolvedValue(
      jour({
        programme: { ...jour().programme, espaceDuJour: 'mandat-b' },
        presence: { slug: 'mandat-b', inconnus: [], autres: ['mandat-a', 'mandat-z'] },
      }),
    );
    render(<Journee slug="simatis" />);
    expect(
      await screen.findByText(
        'Autre présence ce jour : Mandat Alpha — la plus longue a été retenue',
      ),
    ).toBeTruthy();
    // Un slug absent de la liste des mandats s'affiche tel quel.
    expect(
      screen.getByText('Autre présence ce jour : mandat-z — la plus longue a été retenue'),
    ).toBeTruthy();
  });

  it("met la date et l'espace du jour en tête, et range le rail sous « Où j'en suis »", async () => {
    api.fetchJourCockpit.mockResolvedValue(jour());
    render(<Journee slug="simatis" rail={<p>Raccourcis du jour</p>} />);
    await programme();
    const entete = screen.getByRole('banner');
    expect(within(entete).getByRole('heading', { level: 2 }).textContent).toMatch(/\d/);
    expect(entete.textContent).toContain('Mon activité');
    const rail = screen.getByText('Raccourcis du jour').parentElement!;
    expect(rail.contains(screen.getByRole('region', { name: "Où j'en suis" }))).toBe(true);
  });

  it("ouvre seulement le bloc d'actions en cours ou le prochain, les autres restent repliés", async () => {
    const dans = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString();
    const bloc = (n: number, debut: string, action: string) => [
      el({
        id: `bloc:${n}`,
        genre: 'bloc',
        titre: "Bloc d'actions",
        minutes: 20,
        debut,
        source: { type: 'seance', id: `bloc-${n}`, slug: 'simatis' },
      }),
      el({
        id: `tache:${n}`,
        genre: 'action',
        titre: action,
        minutes: 5,
        debut,
        source: { type: 'tache', id: String(n), slug: 'simatis' },
      }),
    ];
    api.fetchJourCockpit.mockResolvedValue(
      avec([...bloc(1, dans(-5), 'Action en cours'), ...bloc(2, dans(90), 'Action plus tard')]),
    );
    render(<Journee slug="simatis" />);
    const liste = await programme();
    const blocs = [...liste.querySelectorAll('details.cockpit-jour-corps')] as HTMLDetailsElement[];
    expect(blocs.map((b) => b.open)).toEqual([true, false]);
    expect(blocs[1]?.textContent).toContain('1 action à faire');
    // La ligne dont le créneau contient l'heure actuelle est mise en évidence.
    expect(liste.querySelectorAll('.maintenant')).toHaveLength(1);
  });

  it('dessine l’objectif et le rythme en barres lisibles par un lecteur d’écran', async () => {
    api.fetchJourCockpit.mockResolvedValue(jour());
    render(<Journee slug="simatis" />);
    await programme();
    expect(screen.getByRole('img', { name: "50 % de l'objectif" })).toBeTruthy();
    expect(screen.getByRole('img', { name: 'Contacts : 18 sur 40' })).toBeTruthy();
  });

  it('propose de reporter une tâche qui déborde au prochain jour ouvré, puis recharge le jour', async () => {
    const debord = el({
      id: 'tache:t9',
      genre: 'tache',
      titre: 'Tâche qui déborde',
      source: { type: 'tache', id: 't9', slug: 'mandat-a' },
    });
    const base = avec([]);
    api.fetchJourCockpit.mockResolvedValue({
      ...base,
      programme: { ...base.programme, debordement: [debord] },
    });
    api.reporterTacheDuJour.mockResolvedValue(base);
    render(<Journee slug="simatis" />);
    await programme();
    fireEvent.click(screen.getByText(/Débordement \(1\)/));
    const bouton = screen.getByRole('button', { name: 'Reporter : Tâche qui déborde' });
    expect(bouton.textContent).toMatch(/^Reporter à (lundi|mardi|mercredi|jeudi|vendredi)$/);
    fireEvent.click(bouton);
    await waitFor(() =>
      expect(api.reporterTacheDuJour).toHaveBeenCalledWith('simatis', aujourdhui, 'mandat-a', 't9'),
    );
    await waitFor(() => expect(screen.queryByText(/Débordement/)).toBeNull());
  });

  it('rappelle de valider la semaine et ouvre la fenêtre sur la bonne semaine', async () => {
    api.fetchJourCockpit.mockResolvedValue({ ...jour(), semaineAValider: '2027-01-18' });
    api.fetchSemaineCockpit.mockResolvedValue({
      lundi: '2027-01-18',
      statut: 'proposee',
      agenda: 'ok',
      valideeLe: null,
      proposition: { lundi: '2027-01-18', jours: [], taches: [], genereAt: '2027-01-15T09:00:00Z' },
    });
    render(<Journee slug="simatis" />);
    expect(await screen.findByText(/La semaine du 18 janvier n.est pas validée/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Valider la semaine' }));
    expect(await screen.findByRole('dialog', { name: 'Planifier la semaine' })).toBeTruthy();
    expect(api.fetchSemaineCockpit).toHaveBeenCalledWith('simatis', '2027-01-18');
  });

  it('sans semaine en attente, aucun rappel', async () => {
    api.fetchJourCockpit.mockResolvedValue({ ...jour(), semaineAValider: null });
    render(<Journee slug="simatis" />);
    await programme();
    expect(screen.queryByText(/n.est pas validée/)).toBeNull();
  });

  describe('temps par espace', () => {
    const avecTemps = () => {
      const j = jour();
      api.fetchJourCockpit.mockResolvedValue({
        ...j,
        ouJenSuis: {
          ...j.ouJenSuis,
          temps: {
            semaine: {
              debut: '2027-01-18',
              fin: '2027-01-24',
              espaces: [
                { slug: 'mandat-a', nom: 'Mandat Alpha', prevu: 210, realise: 120 },
                { slug: 'simatis', nom: 'Mon activité', prevu: 45, realise: 0 },
              ],
            },
            mois: {
              debut: '2027-01-01',
              fin: '2027-01-31',
              espaces: [{ slug: 'mandat-a', nom: 'Mandat Alpha', prevu: 900, realise: 300 }],
            },
          },
        },
      });
    };

    it('montre le réalisé sur le prévu de chaque espace pour la semaine', async () => {
      avecTemps();
      render(<Journee slug="simatis" />);
      await programme();
      expect(screen.getByText('Du 18 janvier au 24 janvier')).toBeTruthy();
      expect(screen.getByText('2 h / 3 h 30')).toBeTruthy();
      expect(screen.getByText('0 min / 45 min')).toBeTruthy();
      expect(
        screen.getByRole('img', { name: 'Mandat Alpha : 2 h faites sur 3 h 30 prévues' }),
      ).toBeTruthy();
    });

    it('passe au mois d’un clic', async () => {
      avecTemps();
      render(<Journee slug="simatis" />);
      await programme();
      expect(screen.getByRole('button', { name: 'Semaine' }).getAttribute('aria-pressed')).toBe(
        'true',
      );
      fireEvent.click(screen.getByRole('button', { name: 'Mois' }));
      expect(screen.getByText('Du 1 janvier au 31 janvier')).toBeTruthy();
      expect(screen.getByText('5 h / 15 h')).toBeTruthy();
      expect(screen.queryByText('0 min / 45 min')).toBeNull();
    });

    it('dit quand rien n’est planifié', async () => {
      api.fetchJourCockpit.mockResolvedValue(jour());
      render(<Journee slug="simatis" />);
      await programme();
      expect(screen.getByText('Rien de planifié sur cette période.')).toBeTruthy();
    });
  });

  describe('filtre par espace', () => {
    const debut = '2026-12-11T07:30:00Z';
    const mixte = () =>
      avec(
        [
          el({
            id: 'bloc:1',
            genre: 'bloc',
            titre: "Bloc d'actions",
            minutes: 20,
            debut,
            source: { type: 'seance', id: 'bloc-1', slug: 'simatis' },
          }),
          el({ id: 'tache:a1', genre: 'action', titre: 'Appel Alpha', minutes: 10, debut }),
          el({
            id: 'tache:a2',
            genre: 'action',
            titre: 'Appel Mandat',
            minutes: 10,
            debut,
            espace: 'mandat-a',
            source: { type: 'tache', id: 'a2', slug: 'mandat-a' },
          }),
          el({ id: 'tache:t1', genre: 'tache', titre: 'Dossier Activité', minutes: 60 }),
          el({
            id: 'tache:t2',
            genre: 'tache',
            titre: 'Dossier Mandat',
            minutes: 90,
            espace: 'mandat-a',
            source: { type: 'tache', id: 't2', slug: 'mandat-a' },
          }),
        ],
        {
          programme: {
            jour: aujourdhui,
            espaceDuJour: 'simatis',
            elements: [],
            genereAt: '2026-12-11T06:45:00.000Z',
            aPlacer: [
              el({
                id: 'tache:p1',
                genre: 'tache',
                titre: 'À placer Mandat',
                espace: 'mandat-a',
                source: { type: 'tache', id: 'p1', slug: 'mandat-a' },
              }),
              el({ id: 'tache:p2', genre: 'tache', titre: 'À placer Activité' }),
            ],
            debordement: [
              el({
                id: 'tache:d1',
                genre: 'tache',
                titre: 'Déborde Mandat',
                espace: 'mandat-a',
                source: { type: 'tache', id: 'd1', slug: 'mandat-a' },
              }),
              el({ id: 'tache:d2', genre: 'tache', titre: 'Déborde Activité' }),
            ],
          },
        },
      );
    const ouvrir = async () => {
      api.fetchJourCockpit.mockResolvedValue(mixte());
      render(<Journee slug="simatis" />);
      await programme();
    };
    const choisir = (valeur: string) =>
      fireEvent.change(screen.getByLabelText('Espace affiché'), { target: { value: valeur } });

    it('montre tout par défaut', async () => {
      await ouvrir();
      expect(screen.getByLabelText<HTMLSelectElement>('Espace affiché').value).toBe('');
      expect(screen.getByText('Dossier Activité')).toBeTruthy();
      expect(screen.getByText('Dossier Mandat')).toBeTruthy();
      expect(screen.getByText('Appel Alpha')).toBeTruthy();
      expect(screen.getByText('Appel Mandat')).toBeTruthy();
    });

    it('réduit le programme, le bloc d’actions, ce qui est à placer et le débordement à un mandat', async () => {
      await ouvrir();
      choisir('mandat-a');
      expect(screen.getByText('Dossier Mandat')).toBeTruthy();
      expect(screen.getByText('Appel Mandat')).toBeTruthy();
      expect(screen.queryByText('Dossier Activité')).toBeNull();
      expect(screen.queryByText('Appel Alpha')).toBeNull();
      // Le bloc ne compte plus que l'action du mandat.
      expect(screen.getByText('1 action à faire')).toBeTruthy();
      expect(screen.getByText('À placer (1)')).toBeTruthy();
      expect(screen.getByText('Débordement (1)')).toBeTruthy();
      expect(screen.getByText('1 élément ne tient pas dans la journée')).toBeTruthy();
      // Le temps prévu suit : le bloc (20 min) et le dossier du mandat (1 h 30).
      expect(screen.getByText('1 h 50 prévues')).toBeTruthy();
    });

    it('réduit à Mon activité, et laisse un bloc sans action de cet espace se retirer', async () => {
      await ouvrir();
      choisir('simatis');
      expect(screen.getByText('Dossier Activité')).toBeTruthy();
      expect(screen.getByText('Appel Alpha')).toBeTruthy();
      expect(screen.queryByText('Dossier Mandat')).toBeNull();
      expect(screen.queryByText('Appel Mandat')).toBeNull();
    });

    it('retire le bloc d’actions quand l’espace n’y a aucune action', async () => {
      const j = mixte();
      api.fetchJourCockpit.mockResolvedValue({
        ...j,
        mandats: [...j.mandats, { slug: 'mandat-b', nom: 'Mandat Bravo', nomAgenda: null }],
      });
      render(<Journee slug="simatis" />);
      await programme();
      choisir('mandat-b');
      expect(screen.queryByText(/Actions ·/)).toBeNull();
      expect(screen.getByText("Rien de prévu aujourd'hui pour Mandat Bravo.")).toBeTruthy();
    });

    it('revient à tout avec « Tous les espaces »', async () => {
      await ouvrir();
      choisir('mandat-a');
      choisir('');
      expect(screen.getByText('Dossier Activité')).toBeTruthy();
      expect(screen.getByText('Dossier Mandat')).toBeTruthy();
    });

    it('réduit aussi le temps par espace à la ligne de l’espace choisi', async () => {
      const j = mixte();
      api.fetchJourCockpit.mockResolvedValue({
        ...j,
        ouJenSuis: {
          ...j.ouJenSuis,
          temps: {
            semaine: {
              debut: '2027-01-18',
              fin: '2027-01-24',
              espaces: [
                { slug: 'mandat-a', nom: 'Mandat Alpha', prevu: 210, realise: 120 },
                { slug: 'simatis', nom: 'Mon activité', prevu: 45, realise: 0 },
              ],
            },
            mois: j.ouJenSuis.temps.mois,
          },
        },
      });
      render(<Journee slug="simatis" />);
      await programme();
      expect(screen.getByText('2 h / 3 h 30')).toBeTruthy();
      expect(screen.getByText('0 min / 45 min')).toBeTruthy();
      choisir('mandat-a');
      expect(screen.getByText('2 h / 3 h 30')).toBeTruthy();
      expect(screen.queryByText('0 min / 45 min')).toBeNull();
    });
  });
});
