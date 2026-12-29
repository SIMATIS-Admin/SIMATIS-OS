// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TriCockpit } from '../../api.js';

const api = vi.hoisted(() => ({
  annulerTri: vi.fn(),
  deciderTri: vi.fn(),
  fetchTri: vi.fn(),
  marquerTacheFaite: vi.fn(),
  updateTache: vi.fn(),
}));
vi.mock('../../api.js', () => api);

import { Anciennes } from './Anciennes.js';

// Mardi 12 janvier 2027. Données fictives.
const JOUR = '2027-01-12';
const VIDE: TriCockpit = {
  jour: JOUR,
  garderPour: '2027-01-13',
  froides: 0,
  contacts: [],
  aRegarder: [],
};
const contacts = {
  espace: 'simatis',
  nom: 'Mon activité',
  n: 12,
  parJour: 8,
  jours: 2,
  jusquAu: '2027-01-13',
  claude: true,
};
const tache = (id: string, titre: string) => ({
  slug: 'mandat-a',
  nom: 'Mandat Alpha',
  id,
  titre,
  echeance: '2026-12-15T11:00:00.000Z',
  creeeLe: '2026-11-03T11:00:00.000Z',
});
const NOTAIRE = tache('t1', 'Rappeler le notaire fictif');
const DEVIS = tache('t2', 'Finir le devis Nordalis');
const PLEIN: TriCockpit = {
  ...VIDE,
  froides: 23,
  contacts: [contacts],
  aRegarder: [NOTAIRE, DEVIS],
};
const AVANT = [{ slug: 'simatis', id: 'f1', echeance: '2027-01-12T11:00:00.000Z', choisie: true }];

const afficher = async (tri: TriCockpit) => {
  api.fetchTri.mockResolvedValue(tri);
  render(<Anciennes slug="simatis" />);
  await waitFor(() => expect(titre()).not.toBe(''));
};
const texte = (e: Element | null) => e?.textContent.replaceAll('\u00a0', ' ') ?? '';
const titre = () => texte(screen.queryByRole('heading', { level: 2 }));
const bouton = (name: string | RegExp) => screen.getByRole('button', { name });
const ligne = (name: RegExp) => {
  const l = screen.getAllByRole('listitem').find((x) => name.test(x.textContent));
  if (!l) throw new Error(`Ligne absente : ${name.source}`);
  return l;
};

describe('Trier les tâches anciennes', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(`${JOUR}T09:00:00Z`) });
    for (const f of Object.values(api)) f.mockReset();
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('range tout en trois décisions, avec un seul bouton plein', async () => {
    await afficher(PLEIN);
    expect(titre()).toBe('37 tâches en trois décisions');
    expect(texte(ligne(/^23/))).toContain('relances à froid');
    expect(texte(ligne(/^12/))).toContain('Claude en prépare 8 par jour');
    expect(texte(ligne(/^12/))).toContain('jusqu’au mercredi 13 janvier');
    expect(texte(ligne(/^2 /))).toContain('tâches à regarder');
    expect(document.querySelectorAll('.btn.go')).toHaveLength(1);
    expect(bouton('Rendre à la campagne').className).toContain('go');
  });

  it('dit le singulier, et pour quel jour le tri se fait pendant un congé', async () => {
    await afficher({ ...VIDE, jour: '2027-01-18', froides: 1 });
    expect(titre()).toBe('1 tâche en une décision');
    expect(texte(ligne(/^1 /))).toContain('relance à froid');
    expect(screen.getByText('Tâches anciennes, pour le lundi 18 janvier')).toBeTruthy();
  });

  it('une décision prise devient une ligne qui s’annule', async () => {
    await afficher(PLEIN);
    api.deciderTri.mockResolvedValue({ tri: { ...PLEIN, froides: 0 }, avant: AVANT });
    // Double clic : une seule demande.
    fireEvent.click(bouton('Rendre à la campagne'));
    fireEvent.click(bouton('Rendre à la campagne'));
    await waitFor(() => expect(titre()).toBe('14 tâches en deux décisions'));
    expect(api.deciderTri).toHaveBeenCalledExactlyOnceWith('simatis', { decision: 'campagne' });
    const faite = ligne(/23 relances rendues à la campagne/);
    // Le clavier reste sur la ligne, jamais sur « Annuler ».
    await waitFor(() => expect(document.activeElement).toBe(faite));

    api.annulerTri.mockResolvedValue(PLEIN);
    fireEvent.click(within(faite).getByRole('button', { name: /Annuler/ }));
    await waitFor(() => expect(titre()).toBe('37 tâches en trois décisions'));
    expect(api.annulerTri).toHaveBeenCalledWith('simatis', AVANT);
    expect(bouton('Rendre à la campagne')).toBeTruthy();
  });

  it('étale les contacts ; sans la routine, il ne dit pas que Claude les prépare', async () => {
    await afficher({ ...VIDE, contacts: [{ ...contacts, claude: false }] });
    expect(texte(ligne(/^12/))).not.toContain('Claude');
    api.deciderTri.mockResolvedValue({ tri: VIDE, avant: AVANT });
    fireEvent.click(bouton('Étaler sur 2 jours'));
    await screen.findByText('12 contacts étalés jusqu’au mercredi 13 janvier');
    expect(api.deciderTri).toHaveBeenCalledWith('simatis', { decision: 'etaler' });
  });

  it('passe en revue : garder, terminer, mettre de côté, et chaque geste s’annule', async () => {
    await afficher({ ...VIDE, aRegarder: [NOTAIRE, DEVIS] });
    expect(screen.queryByText(NOTAIRE.titre)).toBeNull();
    fireEvent.click(bouton('Les passer en revue'));
    expect(texte(ligne(/^Rappeler/))).toContain('Mandat Alpha, notée le 3 novembre');

    const cible = { slug: 'mandat-a', id: 't1' };
    api.deciderTri.mockResolvedValue({ tri: { ...VIDE, aRegarder: [DEVIS] }, avant: AVANT });
    fireEvent.click(bouton('Garder pour mercredi : Rappeler le notaire fictif'));
    await waitFor(() => expect(texte(ligne(/^Rappeler/))).toContain('Gardée pour mercredi'));
    expect(api.deciderTri).toHaveBeenCalledWith('simatis', { decision: 'garder', tache: cible });
    expect(titre()).toBe('1 tâche en une décision');

    api.marquerTacheFaite.mockResolvedValue({});
    api.fetchTri.mockResolvedValue(VIDE);
    fireEvent.click(bouton('C’est fait : Finir le devis Nordalis'));
    await waitFor(() => expect(titre()).toBe('Plus aucune tâche ancienne'));
    expect(api.marquerTacheFaite).toHaveBeenCalledWith('mandat-a', 't2');
    expect(screen.getByText('2 tâches passées en revue')).toBeTruthy();

    api.updateTache.mockResolvedValue({});
    api.fetchTri.mockResolvedValue({ ...VIDE, aRegarder: [DEVIS] });
    fireEvent.click(within(ligne(/^Finir/)).getByRole('button', { name: /Annuler/ }));
    await waitFor(() => expect(titre()).toBe('1 tâche en une décision'));
    expect(api.updateTache).toHaveBeenCalledWith('mandat-a', 't2', { fait: false });

    api.deciderTri.mockResolvedValue({ tri: VIDE, avant: AVANT });
    fireEvent.click(bouton('Mettre de côté : Finir le devis Nordalis'));
    await waitFor(() => expect(texte(ligne(/^Finir/))).toContain('Mise de côté'));
  });

  it('nomme l’espace du pilote comme le reste du Cockpit', async () => {
    const chezMoi = { ...NOTAIRE, slug: 'simatis', nom: 'SIMATIS' };
    const parEspace = [
      { ...contacts, nom: 'SIMATIS' },
      { ...contacts, espace: 'mandat-a', nom: 'Mandat Alpha' },
    ];
    await afficher({ ...VIDE, contacts: parEspace, aRegarder: [chezMoi] });
    fireEvent.click(bouton('La regarder'));
    expect(texte(ligne(/^Rappeler/))).toContain('Mon activité, notée');
    expect(texte(ligne(/^24/))).toContain('Mon activité, 12 contacts : ');
    expect(texte(ligne(/^24/))).toContain('Mandat Alpha, 12 contacts : ');
  });

  it('HubSpot non modifié : l’écran le dit, sans proposer d’annuler', async () => {
    await afficher({ ...VIDE, aRegarder: [NOTAIRE] });
    fireEvent.click(bouton('La regarder'));
    api.marquerTacheFaite.mockResolvedValue({ simulation: true });
    api.fetchTri.mockResolvedValue(VIDE);
    fireEvent.click(bouton(/^C’est fait/));
    await waitFor(() => expect(texte(ligne(/^Rappeler/))).toContain('HubSpot n’a pas été modifié'));
    expect(within(ligne(/^Rappeler/)).queryByRole('button')).toBeNull();
  });

  it('plus rien à trier : le retour au cockpit devient le bouton plein', async () => {
    await afficher(VIDE);
    expect(titre()).toBe('Plus aucune tâche ancienne');
    const retour = screen.getByRole('link', { name: 'Revenir au Cockpit' });
    expect(retour.className).toContain('go');
    expect(retour.getAttribute('href')).toBe('#/simatis/cockpit');
  });

  it('une erreur se dit et ne perd pas l’écran ; à l’ouverture, elle se réessaie', async () => {
    api.fetchTri.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    render(<Anciennes slug="simatis" />);
    expect(texte(await screen.findByRole('alert'))).toContain("L'OS ne répond pas");
    api.fetchTri.mockResolvedValue(PLEIN);
    fireEvent.click(bouton('Réessayer'));
    await waitFor(() => expect(titre()).toBe('37 tâches en trois décisions'));
    api.deciderTri.mockRejectedValue(new TypeError('Failed to fetch'));
    fireEvent.click(bouton('Rendre à la campagne'));
    expect(texte(await screen.findByRole('alert'))).toContain("L'OS ne répond pas");
    expect(titre()).toBe('37 tâches en trois décisions');
  });
});
