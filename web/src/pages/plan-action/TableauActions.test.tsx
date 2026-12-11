// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { planFictif } from './fixture.js';
import { TableauActions } from './TableauActions.js';

const edition = () => ({
  sauver: vi.fn().mockResolvedValue(undefined),
  ajouter: vi.fn().mockResolvedValue(undefined),
  supprimer: vi.fn().mockResolvedValue(undefined),
});
const rendre = (e = edition(), aujourdhui?: string) => {
  render(<TableauActions complet={planFictif()} edition={e} aujourdhui={aujourdhui} />);
  return e;
};
const ligne = (ref: string) => screen.getByText(ref).closest('tr') as HTMLElement;

describe("Plan d'action : tableau des actions", () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => cleanup());

  it('affiche chantiers, actions et sous-actions dans l’ordre, sous-actions en retrait', () => {
    rendre();
    const refs = Array.from(document.querySelectorAll('tbody tr[data-ref]')).map((tr) =>
      tr.getAttribute('data-ref'),
    );
    expect(refs).toEqual(['1.1', '1.1.1', '1.2']);
    expect(ligne('1.1').getAttribute('data-niveau')).toBe('1');
    expect(ligne('1.1.1').getAttribute('data-niveau')).toBe('2');
    expect(screen.getByDisplayValue('Chantier fictif')).toBeTruthy();
  });

  it('une action dont la fin est passée et non faite porte « En retard » ; sinon rien', () => {
    rendre(edition(), '2027-03-01');
    expect(within(ligne('1.1')).getByText('En retard')).toBeTruthy();
    expect(within(ligne('1.2')).queryByText('En retard')).toBeNull();
  });

  it('sans date du jour, aucune mention de retard', () => {
    rendre();
    expect(screen.queryByText('En retard')).toBeNull();
  });

  it('modifier le titre d’une action puis quitter le champ enregistre ce seul champ', () => {
    const e = rendre();
    const champ = within(ligne('1.1')).getByDisplayValue('Première action');
    fireEvent.change(champ, { target: { value: 'Titre modifié' } });
    fireEvent.blur(champ);
    expect(e.sauver).toHaveBeenCalledWith('actions', 'a1', { titre: 'Titre modifié' });
  });

  it('quitter un champ sans l’avoir changé n’enregistre rien', () => {
    const e = rendre();
    fireEvent.blur(within(ligne('1.1')).getByDisplayValue('Première action'));
    expect(e.sauver).not.toHaveBeenCalled();
  });

  it('vider une date l’enregistre à null', () => {
    const e = rendre();
    const champ = within(ligne('1.1')).getByDisplayValue('2027-01-04');
    fireEvent.change(champ, { target: { value: '' } });
    fireEvent.blur(champ);
    expect(e.sauver).toHaveBeenCalledWith('actions', 'a1', { debut: null });
  });

  it('changer le statut l’enregistre aussitôt', () => {
    const e = rendre();
    fireEvent.change(within(ligne('1.1')).getByLabelText('Statut'), { target: { value: 'faite' } });
    expect(e.sauver).toHaveBeenCalledWith('actions', 'a1', { statut: 'faite' });
  });

  it('« + Sous-action » n’est proposé que sur une action, pas sur une sous-action', () => {
    const e = rendre();
    expect(screen.getAllByRole('button', { name: '+ Sous-action' })).toHaveLength(2);
    expect(within(ligne('1.1.1')).queryByRole('button', { name: '+ Sous-action' })).toBeNull();
    fireEvent.click(within(ligne('1.1')).getByRole('button', { name: '+ Sous-action' }));
    expect(e.ajouter).toHaveBeenCalledWith('actions', {
      parentId: 'a1',
      titre: 'Nouvelle sous-action',
    });
  });

  it('« + Action » et « + Chantier » ajoutent une ligne à renommer', () => {
    const e = rendre();
    fireEvent.click(screen.getByRole('button', { name: '+ Action' }));
    expect(e.ajouter).toHaveBeenCalledWith('actions', {
      chantierId: 'c1',
      titre: 'Nouvelle action',
    });
    fireEvent.click(screen.getByRole('button', { name: '+ Chantier' }));
    expect(e.ajouter).toHaveBeenCalledWith('chantiers', { titre: 'Nouveau chantier' });
  });

  it('la cellule Responsables affiche « R : Consultant SIMATIS » ; sans responsable, « Attribuer »', () => {
    rendre();
    expect(within(ligne('1.1')).getByText('R : Consultant SIMATIS')).toBeTruthy();
    expect(within(ligne('1.2')).getByText('Attribuer')).toBeTruthy();
  });

  it('le panneau des responsables ajoute une responsabilité et la supprime', () => {
    const e = rendre();
    fireEvent.click(within(ligne('1.2')).getByText('Attribuer'));
    fireEvent.click(screen.getByRole('button', { name: 'Ajouter un responsable' }));
    expect(e.ajouter).toHaveBeenCalledWith('responsabilites', {
      actionId: 'a3',
      acteurId: 'u1',
      role: 'R',
    });
    fireEvent.click(within(ligne('1.1')).getByText('R : Consultant SIMATIS'));
    fireEvent.click(screen.getByRole('button', { name: 'Retirer ce responsable' }));
    expect(e.supprimer).toHaveBeenCalledWith('responsabilites', 'r1');
  });

  it('supprimer une action ou un chantier demande confirmation', () => {
    const e = rendre();
    const confirmer = vi.spyOn(window, 'confirm').mockReturnValue(false);
    fireEvent.click(within(ligne('1.2')).getByRole('button', { name: 'Supprimer l’action' }));
    expect(confirmer).toHaveBeenCalled();
    expect(e.supprimer).not.toHaveBeenCalled();
    confirmer.mockReturnValue(true);
    fireEvent.click(within(ligne('1.2')).getByRole('button', { name: 'Supprimer l’action' }));
    expect(e.supprimer).toHaveBeenCalledWith('actions', 'a3');
    confirmer.mockRestore();
  });

  it('la note privée d’une action est marquée comme jamais partagée et s’enregistre', () => {
    const e = rendre();
    fireEvent.click(within(ligne('1.1')).getByRole('button', { name: 'Note privée' }));
    expect(screen.getByText('Privé — jamais partagé avec le client')).toBeTruthy();
    const champ = screen.getByLabelText('Note privée de l’action 1.1');
    fireEvent.change(champ, { target: { value: 'note fictive' } });
    fireEvent.blur(champ);
    expect(e.sauver).toHaveBeenCalledWith('actions', 'a1', { notePrivee: 'note fictive' });
  });
});
