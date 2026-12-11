// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ObjectifCockpit } from '../../api.js';

const api = vi.hoisted(() => ({
  fetchObjectifCockpit: vi.fn(),
  saveObjectifCockpit: vi.fn(),
  saveNomsAgendaCockpit: vi.fn(),
  lancerRoutine: vi.fn(),
  fetchPipeline: vi.fn(),
}));
vi.mock('../../api.js', () => api);

import { ReglagesObjectif } from './ReglagesObjectif.js';

// Données fictives : espace « simatis », deux mandats imaginaires.
const objectif = (modif: Partial<ObjectifCockpit> = {}): ObjectifCockpit => ({
  mensuel: 6000,
  dateCible: '2027-06-30',
  dureeMoyenneMois: 12,
  panierDefaut: 1500,
  taux: [
    { de: 'contact', valeur: 0.2, origine: 'estime', source: 'Étude fictive A' },
    { de: 'reponse', valeur: 0.3, origine: 'saisi' },
  ],
  etapes: { rdv: 'e-rdv', proposition: null },
  tempsUnitaire: { mail: 6, demande: 3, publication: 10 },
  heures: { debut: '08:30', fin: '18:00' },
  exceptionnels: [{ mois: '2027-01', montant: 800, libelle: 'Formation fictive' }],
  ...modif,
});

const mandats = [
  { slug: 'mandat-a', nom: 'Mandat Alpha', nomAgenda: 'Alpha' },
  { slug: 'mandat-b', nom: 'Mandat Bêta', nomAgenda: null },
];

const ouvrir = (onEnregistre = vi.fn()) => {
  render(
    <ReglagesObjectif
      slug="simatis"
      mandats={mandats}
      onFermer={vi.fn()}
      onEnregistre={onEnregistre}
    />,
  );
  return onEnregistre;
};

const champ = (nom: string | RegExp) => screen.findByLabelText(nom);
const valeur = (nom: string) => screen.getByLabelText<HTMLInputElement>(nom).value;
const enregistrer = () =>
  fireEvent.click(screen.getByRole('button', { name: "Enregistrer l'objectif" }));
const envoye = () => api.saveObjectifCockpit.mock.calls[0]?.[1] as ObjectifCockpit;

describe('ReglagesObjectif', () => {
  beforeEach(() => {
    api.fetchObjectifCockpit.mockResolvedValue(objectif());
    api.saveObjectifCockpit.mockImplementation((_s: string, o: ObjectifCockpit) =>
      Promise.resolve(o),
    );
    api.fetchPipeline.mockResolvedValue({
      etapes: [
        { id: 'e-contact', label: 'Contact' },
        { id: 'e-rdv', label: 'Rendez-vous' },
        { id: 'e-prop', label: 'Proposition' },
      ],
    });
  });
  afterEach(() => {
    cleanup();
    vi.resetAllMocks();
  });

  it('enregistre les valeurs saisies avec l’objectif complet', async () => {
    const onEnregistre = ouvrir();
    fireEvent.change(await champ('Objectif mensuel récurrent (€)'), { target: { value: '9000' } });
    fireEvent.change(await champ('Date cible'), { target: { value: '2027-09-30' } });
    fireEvent.change(await champ('Panier par défaut (€ par mois)'), {
      target: { value: '2000' },
    });
    fireEvent.change(await champ('Étape « proposition »'), { target: { value: 'e-prop' } });
    fireEvent.change(await champ('Début de journée'), { target: { value: '09:00' } });
    enregistrer();
    await waitFor(() => expect(api.saveObjectifCockpit).toHaveBeenCalledTimes(1));
    expect(api.saveObjectifCockpit.mock.calls[0]?.[0]).toBe('simatis');
    expect(envoye()).toEqual(
      objectif({
        mensuel: 9000,
        dateCible: '2027-09-30',
        panierDefaut: 2000,
        etapes: { rdv: 'e-rdv', proposition: 'e-prop' },
        heures: { debut: '09:00', fin: '18:00' },
      }),
    );
    expect(await screen.findByText('Enregistré.')).toBeTruthy();
    expect(onEnregistre).toHaveBeenCalled();
  });

  it('un taux modifié à la main passe en saisi, les autres gardent leur origine', async () => {
    ouvrir();
    fireEvent.change(await champ('Taux contact → réponse (%)'), { target: { value: '12,5' } });
    fireEvent.change(await champ('Taux rendez-vous → proposition (%)'), {
      target: { value: '40' },
    });
    enregistrer();
    await waitFor(() => expect(api.saveObjectifCockpit).toHaveBeenCalledTimes(1));
    expect(envoye().taux).toEqual([
      { de: 'contact', valeur: 0.125, origine: 'saisi' },
      { de: 'reponse', valeur: 0.3, origine: 'saisi' },
      { de: 'rdv', valeur: 0.4, origine: 'saisi' },
    ]);
  });

  it('garde un taux estimé intact quand il n’est pas touché', async () => {
    ouvrir();
    fireEvent.change(await champ('Objectif mensuel récurrent (€)'), { target: { value: '7000' } });
    enregistrer();
    await waitFor(() => expect(api.saveObjectifCockpit).toHaveBeenCalledTimes(1));
    expect(envoye().taux[0]).toEqual({
      de: 'contact',
      valeur: 0.2,
      origine: 'estime',
      source: 'Étude fictive A',
    });
  });

  it('refuse un taux à 150 % avant envoi', async () => {
    ouvrir();
    fireEvent.change(await champ('Taux contact → réponse (%)'), { target: { value: '150' } });
    enregistrer();
    expect((await screen.findByRole('alert')).textContent).toContain(
      'Un taux doit être compris entre 0,1 % et 100 %',
    );
    expect(api.saveObjectifCockpit).not.toHaveBeenCalled();
  });

  it('refuse aussi un taux à 0 %', async () => {
    ouvrir();
    fireEvent.change(await champ('Taux contact → réponse (%)'), { target: { value: '0' } });
    enregistrer();
    expect((await screen.findByRole('alert')).textContent).toContain('0,1 % et 100 %');
    expect(api.saveObjectifCockpit).not.toHaveBeenCalled();
  });

  it('« Demander à Claude » lance la routine et affiche « demandé »', async () => {
    let finir: (v: unknown) => void = () => undefined;
    api.lancerRoutine.mockReturnValue(new Promise((r) => (finir = r)));
    ouvrir();
    const bouton = await screen.findByRole('button', { name: 'Demander à Claude' });
    fireEvent.click(bouton);
    expect(api.lancerRoutine).toHaveBeenCalledWith('simatis', 'objectif');
    expect((bouton as HTMLButtonElement).disabled).toBe(true);
    finir({ id: 'x', statut: 'demandee' });
    expect(await screen.findByText(/demandé/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Recharger les taux' })).toBeTruthy();
  });

  it('affiche l’erreur de lancement dans la fenêtre', async () => {
    api.lancerRoutine.mockRejectedValue(new Error('Routine en pause : activez-la pour la lancer.'));
    ouvrir();
    fireEvent.click(await screen.findByRole('button', { name: 'Demander à Claude' }));
    expect((await screen.findByRole('alert')).textContent).toContain('Routine en pause');
  });

  it('« Recharger les taux » ne remplace que les taux non modifiés', async () => {
    api.lancerRoutine.mockResolvedValue({ id: 'x', statut: 'demandee' });
    ouvrir();
    fireEvent.change(await champ('Objectif mensuel récurrent (€)'), { target: { value: '7000' } });
    fireEvent.change(await champ('Taux réponse → rendez-vous (%)'), { target: { value: '35' } });
    fireEvent.click(screen.getByRole('button', { name: 'Demander à Claude' }));
    api.fetchObjectifCockpit.mockResolvedValue(
      objectif({
        mensuel: 1,
        taux: [
          { de: 'contact', valeur: 0.15, origine: 'estime', source: 'Étude fictive B' },
          { de: 'reponse', valeur: 0.25, origine: 'estime', source: 'Étude fictive C' },
          { de: 'rdv', valeur: 0.5, origine: 'estime', source: 'Étude fictive D' },
        ],
      }),
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Recharger les taux' }));
    await waitFor(() => expect(valeur('Taux rendez-vous → proposition (%)')).toBe('50'));
    expect(valeur('Taux contact → réponse (%)')).toBe('15');
    // Modifié dans la fenêtre : gardé tel quel.
    expect(valeur('Taux réponse → rendez-vous (%)')).toBe('35');
    // Les autres champs ne bougent pas.
    expect(valeur('Objectif mensuel récurrent (€)')).toBe('7000');
    enregistrer();
    await waitFor(() => expect(api.saveObjectifCockpit).toHaveBeenCalledTimes(1));
    expect(envoye().mensuel).toBe(7000);
    expect(envoye().taux).toEqual([
      { de: 'contact', valeur: 0.15, origine: 'estime', source: 'Étude fictive B' },
      { de: 'reponse', valeur: 0.35, origine: 'saisi' },
      { de: 'rdv', valeur: 0.5, origine: 'estime', source: 'Étude fictive D' },
    ]);
  });

  it('affiche l’origine et la source comme du texte brut', async () => {
    api.fetchObjectifCockpit.mockResolvedValue(
      objectif({ taux: [{ de: 'contact', valeur: 0.2, origine: 'estime', source: '<b>x</b>' }] }),
    );
    ouvrir();
    const source = await screen.findByText('<b>x</b>');
    expect(source.querySelector('b')).toBeNull();
    expect(screen.getAllByText('estimé').length).toBeGreaterThan(0);
  });

  it('ajoute et supprime des revenus exceptionnels', async () => {
    ouvrir();
    await champ('Libellé du revenu 1');
    fireEvent.click(screen.getByRole('button', { name: 'Ajouter un revenu' }));
    fireEvent.change(screen.getByLabelText('Libellé du revenu 2'), {
      target: { value: 'Atelier fictif' },
    });
    fireEvent.change(screen.getByLabelText('Mois du revenu 2'), { target: { value: '2027-03' } });
    fireEvent.change(screen.getByLabelText('Montant du revenu 2 (€)'), {
      target: { value: '450' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Supprimer le revenu 1' }));
    enregistrer();
    await waitFor(() => expect(api.saveObjectifCockpit).toHaveBeenCalledTimes(1));
    expect(envoye().exceptionnels).toEqual([
      { mois: '2027-03', montant: 450, libelle: 'Atelier fictif' },
    ]);
  });

  it('enregistre les noms dans l’agenda à part', async () => {
    api.saveNomsAgendaCockpit.mockResolvedValue([
      { slug: 'mandat-a', nom: 'Mandat Alpha', nomAgenda: null },
      { slug: 'mandat-b', nom: 'Mandat Bêta', nomAgenda: 'Bêta' },
    ]);
    const onEnregistre = ouvrir();
    const zone = await screen.findByRole('group', { name: "Nom dans l'agenda" });
    fireEvent.change(within(zone).getByLabelText('Mandat Alpha'), { target: { value: '' } });
    fireEvent.change(within(zone).getByLabelText('Mandat Bêta'), { target: { value: ' Bêta ' } });
    fireEvent.click(within(zone).getByRole('button', { name: 'Enregistrer les noms' }));
    await waitFor(() =>
      expect(api.saveNomsAgendaCockpit).toHaveBeenCalledWith('simatis', [
        { slug: 'mandat-a', nom: '' },
        { slug: 'mandat-b', nom: ' Bêta ' },
      ]),
    );
    expect(await within(zone).findByText('Noms enregistrés.')).toBeTruthy();
    expect(api.saveObjectifCockpit).not.toHaveBeenCalled();
    expect(onEnregistre).toHaveBeenCalled();
  });

  it('propose les étapes du pipeline pour le rendez-vous', async () => {
    ouvrir();
    const select = (await champ('Étape « rendez-vous »')) as HTMLSelectElement;
    await waitFor(() => expect(select.value).toBe('e-rdv'));
    expect(within(select).getByRole('option', { name: 'Proposition' })).toBeTruthy();
    expect(within(select).getByRole('option', { name: 'Aucune' })).toBeTruthy();
  });
});
