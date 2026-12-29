// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { JourSemaine, SemaineCockpit, TacheSemaine } from '../../api.js';

const api = vi.hoisted(() => ({
  fetchSemaineCockpit: vi.fn(),
  validerSemaine: vi.fn(),
  changerSemaine: vi.fn(),
  annulerSemaine: vi.fn(),
}));
vi.mock('../../api.js', () => api);

import { Semaine } from './Semaine.js';

const [LUNDI, MARDI, MERCREDI, JEUDI, VENDREDI] = [18, 19, 20, 21, 22].map(
  (n) => `2027-01-${n}`,
) as [string, string, string, string, string];

const tache = (id: string, titre: string, t: Partial<TacheSemaine> = {}): TacheSemaine => ({
  id,
  espace: 'simatis',
  nom: 'SIMATIS',
  titre,
  minutes: 60,
  jour: LUNDI,
  retard: false,
  ...t,
});
const action = (id: string, titre: string, t: Partial<TacheSemaine> = {}) =>
  tache(id, titre, {
    espace: 'mandat-a',
    nom: 'Mandat Alpha',
    plan: { actionId: id, ref: '1.3', fin: '2027-01-22' },
    ...t,
  });
const jour = (j: string, modif: Partial<JourSemaine> = {}): JourSemaine => ({
  jour: j,
  espace: 'simatis',
  espaceNom: 'SIMATIS',
  off: false,
  passe: false,
  libreMinutes: 340,
  rdv: [],
  mails: { n: 0, minutes: 0 },
  ...modif,
});
const semaine = (
  taches: TacheSemaine[],
  modif: Partial<SemaineCockpit> = {},
  jours: JourSemaine[] = [],
): SemaineCockpit => ({
  lundi: LUNDI,
  statut: 'proposee',
  agenda: 'ok',
  valideeLe: null,
  jours: [LUNDI, MARDI, MERCREDI, JEUDI, VENDREDI].map(
    (j) => jours.find((x) => x.jour === j) ?? jour(j),
  ),
  taches,
  ...modif,
});
const VALIDEE = { statut: 'validee', valideeLe: '2027-01-15T10:00:00.000Z' } as const;

const texte = (e: Element | null) => e?.textContent.replaceAll('\u00a0', ' ') ?? '';
const titre = () => texte(screen.queryByRole('heading', { level: 2 }));
const bouton = (name: string | RegExp) => screen.getByRole('button', { name });
const colonne = (nom: string) => screen.getByRole('listitem', { name: nom });
const choisir = (t: string, vers: string) =>
  fireEvent.change(screen.getByRole('combobox', { name: `Jour : ${t}` }), {
    target: { value: vers },
  });
const afficher = async (s: SemaineCockpit) => {
  api.fetchSemaineCockpit.mockResolvedValue(s);
  render(<Semaine slug="simatis" lundi={LUNDI} />);
  await waitFor(() => expect(titre()).not.toBe(''));
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-15T09:00:00Z') });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.resetAllMocks();
  sessionStorage.clear();
});

describe('Ma semaine', () => {
  it('cinq jours : les rendez-vous, les mails, les tâches et la charge en mots', async () => {
    await afficher(
      semaine(
        [
          tache('a', 'Écrire la note', { minutes: 95, fiche: '#/simatis/fiche/contact/c1' }),
          action('b', 'Préparer l’atelier', { jour: MARDI, retard: true }),
          tache('c', 'Rappeler', { jour: MARDI, prevue: '2027-01-08', retard: true }),
          tache('d', 'Appeler le fournisseur', { jour: MARDI, heure: '2027-01-19T13:00:00.000Z' }),
        ],
        {},
        [
          jour(LUNDI, {
            rdv: [
              {
                titre: 'V - Ateliers Fontaine x Marc - Point mensuel',
                debut: '2027-01-18T08:30:00Z',
                lien: '#/x',
              },
            ],
            mails: { n: 12, minutes: 32 },
          }),
          jour(MARDI, { espace: 'mandat-a', espaceNom: 'Mandat Alpha' }),
          jour(JEUDI, { off: true, libreMinutes: 0 }),
        ],
      ),
    );
    expect(texte(document.querySelector('.aj-jour'))).toBe('Du 18 au 22 janvier');
    expect(titre()).toBe('Votre semaine, en une minute');
    expect(screen.getByText(/L’OS a placé 4 tâches autour de vos rendez-vous/)).toBeTruthy();

    const lundi = colonne('Lundi 18');
    expect(texte(lundi)).toContain('2 h 07 prévues sur 5 h 40 libres');
    expect(texte(within(lundi).getByRole('link', { name: /Ateliers Fontaine/ }))).toBe(
      '9 h 30 Ateliers Fontaine, Point mensuel',
    );
    expect(texte(lundi)).toContain('12 mails, environ 30 min');
    expect(within(lundi).getByRole('link', { name: 'Écrire la note' })).toBeTruthy();

    const mardi = colonne('Mardi 19');
    expect(texte(mardi)).toContain('Chez Mandat Alpha');
    expect(texte(mardi)).toContain('Mandat Alpha, en retard');
    expect(texte(mardi)).toContain('prévue le 8 janvier');
    expect(texte(mardi)).toContain('à 14 h');
    expect(texte(colonne('Mercredi 20'))).toContain('5 h 40 libres');
    expect(texte(colonne('Jeudi 21'))).toContain('Congé');
    // Un congé ne se propose pas.
    const options = within(screen.getByRole('combobox', { name: 'Jour : Écrire la note' }));
    expect(options.getAllByRole('option').map((o) => o.textContent)).toEqual([
      'lundi 18',
      'mardi 19',
      'mercredi 20',
      'vendredi 22',
      'Pas cette semaine',
    ]);
  });

  it('avant la validation, déplacer ne change que l’écran, dit l’excès, et garde le clavier', async () => {
    await afficher(
      semaine([tache('a', 'Première'), tache('b', 'Seconde', { jour: MARDI, minutes: 90 })], {}, [
        jour(LUNDI, { libreMinutes: 120 }),
      ]),
    );
    choisir('Seconde', LUNDI);
    const lundi = colonne('Lundi 18');
    expect(within(lundi).getByText('Seconde')).toBeTruthy();
    expect(texte(lundi)).toContain('2 h 30 prévues sur 2 h libres, c’est trop');
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('combobox', { name: 'Jour : Seconde' })),
    );
    choisir('Seconde', MERCREDI);
    expect(texte(colonne('Lundi 18'))).not.toContain('c’est trop');
    expect(api.changerSemaine).not.toHaveBeenCalled();
  });

  it('remise à sa date, une tâche ne dit plus qu’elle était prévue un autre jour', async () => {
    await afficher(semaine([tache('a', 'Première', { jour: MARDI, prevue: LUNDI })]));
    expect(texte(colonne('Mardi 19'))).toContain('prévue lundi');
    choisir('Première', LUNDI);
    expect(texte(colonne('Lundi 18'))).toContain('Première');
    expect(texte(colonne('Lundi 18'))).not.toContain('prévue lundi');
    expect(api.changerSemaine).not.toHaveBeenCalled();
  });

  it('« Pas cette semaine » met de côté, et se remet au dernier jour ouvert', async () => {
    await afficher(
      semaine([tache('a', 'Ranger les dossiers')], {}, [jour(VENDREDI, { off: true })]),
    );
    choisir('Ranger les dossiers', '');
    const cote = screen.getByRole('region', { name: 'Pas cette semaine' });
    expect(within(cote).getByText('Ranger les dossiers')).toBeTruthy();
    const remettre = bouton('Remettre à jeudi : Ranger les dossiers');
    await waitFor(() => expect(document.activeElement).toBe(remettre));
    fireEvent.click(remettre);
    expect(within(colonne('Jeudi 21')).getByText('Ranger les dossiers')).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Pas cette semaine' })).toBeNull();
  });

  it('valide en une fois ce qui est à l’écran, jours et durées compris', async () => {
    await afficher(
      semaine([
        tache('a', 'Première'),
        tache('b', 'Seconde', { jour: MARDI }),
        action('c', 'Sans place', { jour: null }),
      ]),
    );
    choisir('Première', '');
    fireEvent.click(bouton('Remettre à vendredi : Sans place'));
    fireEvent.change(screen.getByRole('combobox', { name: 'Durée : Seconde' }), {
      target: { value: '180' },
    });
    expect(texte(colonne('Mardi 19'))).toContain('3 h prévues');
    api.validerSemaine.mockResolvedValue(
      semaine([tache('b', 'Seconde', { jour: MARDI })], VALIDEE),
    );
    fireEvent.click(bouton('Valider la semaine'));
    await waitFor(() => expect(titre()).toBe('Votre semaine est fixée'));
    expect(api.validerSemaine).toHaveBeenCalledWith('simatis', LUNDI, [
      { id: 'a', jour: null },
      { id: 'b', jour: MARDI, minutes: 180 },
      { id: 'c', jour: VENDREDI },
    ]);
    expect(screen.queryByRole('button', { name: 'Valider la semaine' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Revenir au Cockpit' }).getAttribute('href')).toBe(
      '#/simatis/cockpit',
    );
  });

  it('n’envoie pas ce qui est resté à sa date : elle a pu changer ailleurs entre-temps', async () => {
    await afficher(
      semaine([
        tache('a', 'À sa place'),
        tache('b', 'Glissée par l’OS', { jour: MARDI, prevue: LUNDI }),
        action('c', 'Action placée'),
        action('d', 'Action sans place', { jour: null }),
      ]),
    );
    api.validerSemaine.mockResolvedValue(semaine([], VALIDEE));
    fireEvent.click(bouton('Valider la semaine'));
    await waitFor(() => expect(titre()).toBe('Votre semaine est fixée'));
    expect(api.validerSemaine).toHaveBeenCalledWith('simatis', LUNDI, [
      { id: 'b', jour: MARDI },
      { id: 'c', jour: LUNDI },
    ]);
  });

  it('un refus relit la semaine et garde les choix qui tiennent encore', async () => {
    await afficher(semaine([tache('a', 'Première'), tache('b', 'Seconde', { jour: JEUDI })]));
    choisir('Première', MERCREDI);
    choisir('Seconde', LUNDI);
    api.validerSemaine.mockRejectedValue(new Error('« Seconde » : ce jour est passé'));
    // Page restée ouverte : le lundi est passé.
    api.fetchSemaineCockpit.mockResolvedValue(
      semaine(
        [tache('a', 'Première', { jour: MARDI }), tache('b', 'Seconde', { jour: JEUDI })],
        {},
        [jour(LUNDI, { passe: true, libreMinutes: 0 })],
      ),
    );
    fireEvent.click(bouton('Valider la semaine'));
    expect(texte(await screen.findByRole('alert'))).toContain('« Seconde » : ce jour est passé');
    await waitFor(() => expect(texte(colonne('Lundi 18'))).toContain('Passé'));
    expect(within(colonne('Mercredi 20')).getByText('Première')).toBeTruthy();
    expect(within(colonne('Jeudi 21')).getByText('Seconde')).toBeTruthy();
  });

  it('validée dans un autre onglet : l’écran passe à la semaine fixée', async () => {
    await afficher(semaine([tache('a', 'Première')]));
    api.validerSemaine.mockRejectedValue(new Error('Cette semaine est déjà validée'));
    api.fetchSemaineCockpit.mockResolvedValue(semaine([tache('a', 'Première')], VALIDEE));
    fireEvent.click(bouton('Valider la semaine'));
    await waitFor(() => expect(titre()).toBe('Votre semaine est fixée'));
    expect(screen.queryByRole('button', { name: 'Valider la semaine' })).toBeNull();
  });

  it('aller lire une fiche puis revenir garde les choix ; valider les oublie', async () => {
    const s = semaine([tache('a', 'Première'), tache('b', 'Seconde')]);
    await afficher(s);
    choisir('Première', MERCREDI);
    choisir('Seconde', '');
    fireEvent.change(screen.getByRole('combobox', { name: 'Durée : Première' }), {
      target: { value: '180' },
    });
    cleanup();
    await afficher(s);
    expect(texte(colonne('Mercredi 20'))).toContain('3 h prévues');
    expect(
      within(screen.getByRole('region', { name: 'Pas cette semaine' })).getByText('Seconde'),
    ).toBeTruthy();
    api.validerSemaine.mockResolvedValue(semaine([tache('a', 'Première')], VALIDEE));
    fireEvent.click(bouton('Valider la semaine'));
    await waitFor(() => expect(titre()).toBe('Votre semaine est fixée'));
    expect(within(colonne('Lundi 18')).getByText('Première')).toBeTruthy();
    expect(sessionStorage.length).toBe(0);
  });

  it('une erreur à la validation ne perd pas les choix', async () => {
    await afficher(semaine([tache('a', 'Première')]));
    choisir('Première', MERCREDI);
    api.validerSemaine.mockRejectedValue(new TypeError('Failed to fetch'));
    fireEvent.click(bouton('Valider la semaine'));
    expect(texte(await screen.findByRole('alert'))).toContain("L'OS ne répond pas");
    expect(within(colonne('Mercredi 20')).getByText('Première')).toBeTruthy();
    expect(bouton('Valider la semaine').hasAttribute('disabled')).toBe(false);
  });

  it('une fois validée, un déplacement part tout de suite et s’annule', async () => {
    await afficher(semaine([tache('a', 'Première')], VALIDEE));
    const avant = [
      { slug: 'simatis', id: 'a', echeance: '2027-01-18T11:00:00.000Z', choisie: true },
    ];
    api.changerSemaine.mockResolvedValue({
      semaine: semaine([tache('a', 'Première', { jour: JEUDI })], VALIDEE),
      avant,
    });
    choisir('Première', JEUDI);
    await waitFor(() => expect(within(colonne('Jeudi 21')).getByText('Première')).toBeTruthy());
    expect(api.changerSemaine).toHaveBeenCalledWith('simatis', {
      lundi: LUNDI,
      id: 'a',
      jour: JEUDI,
    });
    expect(texte(screen.getByText('Première : jeudi 21.'))).toBeTruthy();
    api.annulerSemaine.mockResolvedValue(semaine([tache('a', 'Première')], VALIDEE));
    fireEvent.click(bouton('Annuler'));
    await waitFor(() => expect(within(colonne('Lundi 18')).getByText('Première')).toBeTruthy());
    expect(api.annulerSemaine).toHaveBeenCalledWith('simatis', LUNDI, avant);
    expect(screen.queryByRole('button', { name: 'Annuler' })).toBeNull();
  });

  it('une annulation qui échoue se retente', async () => {
    await afficher(semaine([tache('a', 'Première')], VALIDEE));
    const avant = [{ slug: 'simatis', id: 'a', echeance: null, choisie: false }];
    api.changerSemaine.mockResolvedValue({
      semaine: semaine([tache('a', 'Première', { jour: JEUDI })], VALIDEE),
      avant,
    });
    choisir('Première', JEUDI);
    api.annulerSemaine.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    fireEvent.click(await screen.findByRole('button', { name: 'Annuler' }));
    expect(texte(await screen.findByRole('alert'))).toContain("L'OS ne répond pas");
    api.annulerSemaine.mockResolvedValue(semaine([tache('a', 'Première')], VALIDEE));
    fireEvent.click(bouton('Annuler'));
    await waitFor(() => expect(within(colonne('Lundi 18')).getByText('Première')).toBeTruthy());
    expect(api.annulerSemaine).toHaveBeenLastCalledWith('simatis', LUNDI, avant);
  });

  it('le clavier reste sur la carte après un refus, sur le titre si la carte a changé', async () => {
    const s = semaine([tache('a', 'Première'), action('b', 'Laissée', { jour: null })], VALIDEE);
    await afficher(s);
    api.changerSemaine.mockRejectedValueOnce(new Error('Réessayez'));
    choisir('Première', JEUDI);
    await screen.findByRole('alert');
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole('combobox', { name: 'Jour : Première' }),
      ),
    );
    // L'action devient une tâche : sa carte porte un nouvel identifiant.
    api.changerSemaine.mockResolvedValue({
      semaine: semaine(
        [tache('a', 'Première'), tache('n', '1.3 · Laissée', { jour: VENDREDI })],
        VALIDEE,
      ),
      avant: [],
    });
    fireEvent.click(bouton('Remettre à vendredi : Laissée'));
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('heading', { level: 2 })),
    );
  });

  it('un déplacement refusé se dit, et la semaine se relit', async () => {
    await afficher(semaine([tache('a', 'Première')], VALIDEE));
    api.changerSemaine.mockRejectedValue(new Error('Cette tâche n’est plus à faire'));
    api.fetchSemaineCockpit.mockResolvedValue(semaine([], VALIDEE));
    choisir('Première', JEUDI);
    expect(texte(await screen.findByRole('alert'))).toContain('Cette tâche n’est plus à faire');
    await waitFor(() => expect(screen.queryByText('Première')).toBeNull());
  });

  it('prépare un message de report au client pour une action écartée, sans rien envoyer', async () => {
    await afficher(
      semaine([
        action('a', 'Valider le discours', { jour: null }),
        tache('b', 'Tâche ordinaire', { jour: null }),
        tache('c', 'Point de pilotage', {
          jour: null,
          plan: { actionId: null, genre: 'pilotage', ref: 'Pilotage', fin: null },
        }),
      ]),
    );
    expect(screen.getAllByText('Préparer un message de report au client')).toHaveLength(1);
    const ecrire = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText: ecrire } });
    fireEvent.click(screen.getByText('Préparer un message de report au client'));
    const zone = screen.getByLabelText<HTMLTextAreaElement>(
      'Message de report : Valider le discours',
    );
    expect(zone.value).toContain(
      '« Valider le discours » (réf. 1.3) la semaine du 18 au 22 janvier.',
    );
    expect(zone.value).toContain('Elle était prévue pour le 22 janvier : je vous propose');
    expect(zone.value).toContain('décaler à la semaine du 25 janvier');
    fireEvent.change(zone, { target: { value: 'Texte relu' } });
    fireEvent.click(bouton('Copier'));
    await waitFor(() => expect(ecrire).toHaveBeenCalledWith('Texte relu'));
    expect(await screen.findByRole('button', { name: 'Copié' })).toBeTruthy();
    vi.unstubAllGlobals();
  });

  it('mène à la semaine suivante, et à la précédente sans remonter avant celle d’aujourd’hui', async () => {
    await afficher(semaine([]));
    expect(titre()).toBe('Rien à placer cette semaine');
    const lien = (name: string) => screen.queryByRole('link', { name })?.getAttribute('href');
    expect(lien('Semaine suivante')).toBe('#/simatis/cockpit/semaine/2027-01-25');
    expect(lien('Semaine précédente')).toBe('#/simatis/cockpit/semaine/2027-01-11');
    cleanup();
    vi.setSystemTime(new Date('2027-01-20T09:00:00Z'));
    await afficher(semaine([], {}, [jour(LUNDI, { passe: true, libreMinutes: 0 })]));
    expect(lien('Semaine précédente')).toBeUndefined();
    expect(texte(colonne('Lundi 18'))).toContain('Passé');
  });

  it('avertit d’un agenda illisible ; une erreur à l’ouverture se réessaie', async () => {
    await afficher(semaine([], { agenda: 'erreur' }));
    expect(screen.getByText(/L’agenda n’a pas pu être lu/)).toBeTruthy();
    cleanup();
    api.fetchSemaineCockpit.mockRejectedValueOnce(new Error('Serveur indisponible'));
    render(<Semaine slug="simatis" />);
    expect(texte(await screen.findByRole('alert'))).toContain('Serveur indisponible');
    expect(api.fetchSemaineCockpit).toHaveBeenLastCalledWith('simatis', undefined);
    api.fetchSemaineCockpit.mockResolvedValue(semaine([]));
    fireEvent.click(bouton('Réessayer'));
    await waitFor(() => expect(titre()).toBe('Rien à placer cette semaine'));
  });
});
