// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SemaineCockpit, TacheSemaine } from '../../api.js';

const api = vi.hoisted(() => ({
  fetchSemaineCockpit: vi.fn(),
  recalculerSemaine: vi.fn(),
  validerSemaine: vi.fn(),
}));
vi.mock('../../api.js', () => api);

import { PlanifierSemaine, Semaine } from './Semaine.js';

const tache = (t: Partial<TacheSemaine> & Pick<TacheSemaine, 'id' | 'titre'>): TacheSemaine => ({
  actionId: t.id,
  mandat: 'mandat-a',
  mandatNom: 'Mandat A',
  ref: '1.1',
  minutes: 60,
  jour: '2027-01-18',
  retard: false,
  ...t,
});

const semaine = (
  modif: Partial<SemaineCockpit> = {},
  taches: TacheSemaine[] = [],
): SemaineCockpit => ({
  lundi: '2027-01-18',
  statut: 'proposee',
  agenda: 'ok',
  valideeLe: null,
  proposition: {
    lundi: '2027-01-18',
    genereAt: '2027-01-15T09:00:00.000Z',
    jours: [
      {
        jour: '2027-01-18',
        espace: 'mandat-a',
        espaceNom: 'Mandat A',
        capaciteMinutes: 120,
        prevuMinutes: 0,
      },
      {
        jour: '2027-01-19',
        espace: 'simatis',
        espaceNom: 'Mon activité',
        capaciteMinutes: 300,
        prevuMinutes: 0,
      },
      {
        jour: '2027-01-20',
        espace: 'simatis',
        espaceNom: 'Mon activité',
        capaciteMinutes: 300,
        prevuMinutes: 0,
      },
      {
        jour: '2027-01-21',
        espace: 'simatis',
        espaceNom: 'Mon activité',
        capaciteMinutes: 300,
        prevuMinutes: 0,
      },
      {
        jour: '2027-01-22',
        espace: 'simatis',
        espaceNom: 'Mon activité',
        capaciteMinutes: 300,
        prevuMinutes: 0,
      },
    ],
    taches,
  },
  ...modif,
});

const rendre = () => render(<Semaine slug="simatis" onFermer={() => undefined} />);

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

describe('Semaine à planifier', () => {
  it('affiche chaque jour avec son espace et sa charge, et les tâches sous leur jour', async () => {
    api.fetchSemaineCockpit.mockResolvedValue(
      semaine({}, [
        tache({ id: 'a', titre: 'Préparer l’atelier' }),
        tache({ id: 'b', titre: 'Écrire la note', jour: '2027-01-19', minutes: 90 }),
      ]),
    );
    rendre();
    const lundi = (await screen.findByRole('heading', { name: 'lundi 18 janvier' })).closest('li')!;
    expect(within(lundi).getByText('Mandat A')).toBeTruthy();
    expect(within(lundi).getByText('1 h sur 2 h')).toBeTruthy();
    expect(within(lundi).getByText('Préparer l’atelier')).toBeTruthy();
    const mardi = screen.getByRole('heading', { name: 'mardi 19 janvier' }).closest('li')!;
    expect(within(mardi).getByText('Écrire la note')).toBeTruthy();
    expect(within(mardi).getByText('1 h 30 sur 5 h')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Valider la semaine (2 tâches)' })).toBeTruthy();
  });

  it('signale un jour trop chargé quand on y déplace une tâche, et le retire quand on la remet', async () => {
    api.fetchSemaineCockpit.mockResolvedValue(
      semaine({}, [
        tache({ id: 'a', titre: 'Première' }),
        tache({ id: 'b', titre: 'Seconde', jour: '2027-01-19', minutes: 90 }),
      ]),
    );
    rendre();
    await screen.findByText('Seconde');
    expect(screen.queryByText(/trop chargé/)).toBeNull();
    // La ligne change de jour, donc de nœud : on la retrouve à chaque fois.
    const choix = () => screen.getByLabelText('Jour de la tâche : Seconde');
    // Lundi : 1 h + 1 h 30 sur 2 h disponibles.
    fireEvent.change(choix(), { target: { value: '2027-01-18' } });
    expect(screen.getByText('2 h 30 sur 2 h · trop chargé')).toBeTruthy();
    fireEvent.change(choix(), { target: { value: '2027-01-19' } });
    expect(screen.queryByText(/trop chargé/)).toBeNull();
  });

  it('range à part les tâches sans place et les envoie à la validation avec leur jour final', async () => {
    api.fetchSemaineCockpit.mockResolvedValue(
      semaine({}, [
        tache({ id: 'a', titre: 'Placée' }),
        tache({ id: 'b', titre: 'Sans place', jour: null }),
        tache({ id: 'c', titre: 'À écarter', jour: '2027-01-19' }),
      ]),
    );
    api.validerSemaine.mockResolvedValue(
      semaine({ statut: 'validee', valideeLe: '2027-01-15T10:00:00.000Z' }, []),
    );
    const onValide = vi.fn();
    render(<Semaine slug="simatis" onFermer={() => undefined} onValide={onValide} />);
    const hors = await screen.findByRole('region', { name: 'Hors de la semaine' });
    expect(within(hors).getByText('Sans place')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Valider la semaine (2 tâches)' })).toBeTruthy();

    fireEvent.change(screen.getByLabelText('Jour de la tâche : Sans place'), {
      target: { value: '2027-01-20' },
    });
    fireEvent.change(screen.getByLabelText('Jour de la tâche : À écarter'), {
      target: { value: '' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Valider la semaine (2 tâches)' }));
    await waitFor(() => expect(onValide).toHaveBeenCalled());
    expect(api.validerSemaine).toHaveBeenCalledWith('simatis', '2027-01-18', [
      { id: 'a', jour: '2027-01-18' },
      { id: 'b', jour: '2027-01-20' },
      { id: 'c', jour: null },
    ]);
  });

  it('une durée changée recalcule la charge du jour et part à la validation, les autres gardent la leur', async () => {
    api.fetchSemaineCockpit.mockResolvedValue(
      semaine({}, [
        tache({ id: 'a', titre: 'Première' }),
        tache({ id: 'b', titre: 'Seconde', jour: '2027-01-19', minutes: 90 }),
      ]),
    );
    api.validerSemaine.mockResolvedValue(
      semaine({ statut: 'validee', valideeLe: '2027-01-15T10:00:00.000Z' }, []),
    );
    render(<Semaine slug="simatis" onFermer={() => undefined} onValide={() => undefined} />);
    await screen.findByText('Seconde');
    expect(screen.getByText('1 h sur 2 h')).toBeTruthy();
    // Une durée proposée hors de la liste (1 h 30) reste choisie telle quelle.
    const duree = screen.getByLabelText<HTMLSelectElement>('Durée de la tâche : Seconde');
    expect(duree.value).toBe('90');
    fireEvent.change(screen.getByLabelText('Durée de la tâche : Première'), {
      target: { value: '180' },
    });
    expect(screen.getByText('3 h sur 2 h · trop chargé')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Valider la semaine (2 tâches)' }));
    await waitFor(() => expect(api.validerSemaine).toHaveBeenCalled());
    expect(api.validerSemaine).toHaveBeenCalledWith('simatis', '2027-01-18', [
      { id: 'a', jour: '2027-01-18', minutes: 180 },
      { id: 'b', jour: '2027-01-19' },
    ]);
  });

  it('une semaine validée se lit sans pouvoir être modifiée', async () => {
    api.fetchSemaineCockpit.mockResolvedValue(
      semaine({ statut: 'validee', valideeLe: '2027-01-15T10:00:00.000Z' }, [
        tache({ id: 'a', titre: 'Faite et créée', tacheId: 't1' }),
        tache({ id: 'b', titre: 'Laissée', jour: null }),
      ]),
    );
    rendre();
    expect(await screen.findByText(/Semaine validée le 15 janvier/)).toBeTruthy();
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(screen.queryByRole('button', { name: /Valider la semaine/ })).toBeNull();
    expect(screen.getByText('Tâche créée')).toBeTruthy();
    expect(screen.getByText('Laissée de côté')).toBeTruthy();
  });

  it('recalcule la proposition à la demande', async () => {
    api.fetchSemaineCockpit.mockResolvedValue(semaine({}, [tache({ id: 'a', titre: 'Avant' })]));
    api.recalculerSemaine.mockResolvedValue(semaine({}, [tache({ id: 'z', titre: 'Après' })]));
    rendre();
    await screen.findByText('Avant');
    fireEvent.click(screen.getByRole('button', { name: 'Recalculer' }));
    expect(await screen.findByText('Après')).toBeTruthy();
    expect(api.recalculerSemaine).toHaveBeenCalledWith('simatis', '2027-01-18');
  });

  it('dit pourquoi la semaine est vide, avertit d’un agenda illisible, montre une erreur', async () => {
    api.fetchSemaineCockpit.mockResolvedValue(semaine({ agenda: 'erreur' }, []));
    rendre();
    expect(await screen.findByText(/Aucune action de plan à placer/)).toBeTruthy();
    expect(screen.getByText(/L’agenda n’a pas pu être lu/)).toBeTruthy();
    cleanup();
    api.fetchSemaineCockpit.mockRejectedValue(new Error('Serveur indisponible'));
    rendre();
    expect((await screen.findByRole('alert')).textContent).toBe('Serveur indisponible');
  });

  it('la pastille n’appelle le serveur qu’à l’ouverture de la fenêtre', async () => {
    api.fetchSemaineCockpit.mockResolvedValue(semaine({}, []));
    render(<PlanifierSemaine slug="simatis" />);
    expect(api.fetchSemaineCockpit).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Planifier la semaine' }));
    expect(await screen.findByRole('dialog', { name: 'Planifier la semaine' })).toBeTruthy();
    expect(api.fetchSemaineCockpit).toHaveBeenCalledWith('simatis', undefined);
  });

  it('prépare un message de report au client pour une tâche hors de la semaine, sans rien envoyer', async () => {
    api.fetchSemaineCockpit.mockResolvedValue(
      semaine({}, [
        tache({ id: 'a', titre: 'Valider le discours', ref: '1.3', jour: null, fin: '2027-01-22' }),
      ]),
    );
    const ecrire = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: ecrire },
      configurable: true,
    });
    rendre();
    fireEvent.click(await screen.findByText('Préparer un message de report au client'));
    const zone = screen.getByLabelText<HTMLTextAreaElement>(
      'Message de report : Valider le discours',
    );
    expect(zone.value).toContain(
      '« Valider le discours » (réf. 1.3) la semaine du 18 au 22 janvier.',
    );
    expect(zone.value).toContain('Elle était prévue pour le 22 janvier : je vous propose');
    expect(zone.value).toContain('décaler à la semaine du 25 janvier');
    fireEvent.change(zone, { target: { value: 'Texte relu' } });
    fireEvent.click(screen.getByRole('button', { name: 'Copier' }));
    await waitFor(() => expect(ecrire).toHaveBeenCalledWith('Texte relu'));
    expect(await screen.findByRole('button', { name: 'Copié' })).toBeTruthy();
    expect(api.validerSemaine).not.toHaveBeenCalled();
  });

  it('montre un point de pilotage et une mission comme des tâches du jour, sans message de report', async () => {
    api.fetchSemaineCockpit.mockResolvedValue(
      semaine({}, [
        tache({
          id: 'pilotage:m',
          actionId: null,
          genre: 'pilotage',
          ref: 'Pilotage',
          titre: "Point de pilotage : 2 actions tenues par l'équipe",
          minutes: 20,
        }),
        tache({
          id: 'mission:m:i',
          actionId: null,
          genre: 'mission',
          ref: 'Mission',
          titre: 'Confier une mission : « Rendez-vous » recule',
          minutes: 15,
          jour: null,
        }),
      ]),
    );
    rendre();
    const lundi = (await screen.findByRole('heading', { name: 'lundi 18 janvier' })).closest('li')!;
    expect(
      within(lundi).getByText("Point de pilotage : 2 actions tenues par l'équipe"),
    ).toBeTruthy();
    expect(within(lundi).getByText('Pilotage')).toBeTruthy();
    expect(screen.getByText('Confier une mission : « Rendez-vous » recule')).toBeTruthy();
    expect(screen.queryByText('Préparer un message de report au client')).toBeNull();
  });

  it('ouvre la semaine demandée par le rappel', async () => {
    api.fetchSemaineCockpit.mockResolvedValue(semaine({}, []));
    render(<Semaine slug="simatis" lundi="2027-01-18" onFermer={() => undefined} />);
    await screen.findByRole('dialog', { name: 'Planifier la semaine' });
    expect(api.fetchSemaineCockpit).toHaveBeenCalledWith('simatis', '2027-01-18');
  });
});
