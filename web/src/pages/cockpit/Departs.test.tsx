// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const envoi = vi.hoisted(() => ({
  A_VERIFIER: "L'OS n'a pas pu confirmer l'envoi.",
  envoyerRelance: vi.fn(),
  cloreRelance: vi.fn(),
  decalerRelance: vi.fn(),
  rangerBrouillon: vi.fn(),
}));
vi.mock('../../envoiRelance.js', () => envoi);

import { departs, feuilleRouverte, oublierTout, programmer } from '../../departs.js';
import type { Relance } from '../../envoiRelance.js';
import { Departs } from './Departs.js';

const partir = () =>
  act(() =>
    programmer({
      id: 'a',
      nom: 'Camille',
      relance: { espace: 'mandat-a', tacheIds: ['t1'] } as Relance,
      adresse: '#/simatis/cockpit/enchainer/relances',
    }),
  );
const attendre = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const ligne = () => screen.getByRole('listitem').textContent;
const bouton = (name: string) => screen.getByRole('button', { name });

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2027-01-12T09:00:00Z') });
  envoi.envoyerRelance.mockResolvedValue({ etat: 'parti', simulation: false });
  render(<Departs />);
});
afterEach(() => {
  cleanup();
  oublierTout();
  vi.useRealTimers();
  vi.resetAllMocks();
  location.hash = '';
});

describe('la ligne des départs', () => {
  it('compte les secondes, dit que c’est envoyé, puis s’efface', async () => {
    expect(screen.queryByRole('listitem')).toBeNull();
    partir();
    expect(ligne()).toMatch(/^Mail à Camille : .*part dans 30\u00a0s/);
    await attendre(6_000);
    expect(ligne()).toContain('part dans 24\u00a0s');
    await attendre(24_000);
    expect(ligne()).toBe('Mail envoyé à Camille');
    await attendre(10_000);
    expect(screen.queryByRole('listitem')).toBeNull();
  });

  it('« Annuler » rouvre la feuille là où elle a été écrite', () => {
    partir();
    fireEvent.click(bouton('Annuler le mail à Camille'));
    expect(departs()).toEqual([]);
    expect(location.hash).toBe('#/simatis/cockpit/enchainer/relances');
    expect(feuilleRouverte()).toMatchObject({
      depart: { id: 'a' },
      avis: "Envoi annulé : rien n'est parti.",
    });
  });

  it.each([
    [{ etat: 'refuse', motif: 'Adresse refusée.' }, 'Mail à Camille non envoyé. Adresse refusée.'],
    [{ etat: 'ferme' }, 'Mail à Camille non envoyé. Les envois réels sont fermés.'],
  ])('%o : dit pourquoi, et rend la feuille avec la raison', async (issue, texte) => {
    envoi.envoyerRelance.mockResolvedValue(issue);
    partir();
    await attendre(60_000);
    expect(ligne()).toContain(texte);
    fireEvent.click(bouton('Rouvrir le mail à Camille'));
    expect(feuilleRouverte()?.avis).toBe(
      texte.replace('Mail à Camille non envoyé.', "Ce mail n'est pas parti."),
    );
  });

  it('Mac endormi : rien n’est parti, et la ligne se referme', async () => {
    partir();
    vi.setSystemTime(Date.now() + 10 * 60_000);
    await attendre(30_000);
    expect(ligne()).toContain("Le Mac dormait à l'heure prévue.");
    expect(envoi.envoyerRelance).not.toHaveBeenCalled();
    fireEvent.click(bouton('Fermer : mail à Camille'));
    expect(screen.queryByRole('listitem')).toBeNull();
  });

  it('parti sans sa suite : réessayer la suite, ou revoir la tâche dans sept jours', async () => {
    envoi.envoyerRelance.mockResolvedValue({ etat: 'sans_suite', motif: 'HubSpot muet.' });
    partir();
    await attendre(30_000);
    expect(ligne()).toContain(
      "Mail envoyé à Camille, mais la suite n'a pas pu s'enregistrer. HubSpot muet.",
    );
    expect(screen.queryByRole('button', { name: /Rouvrir/ })).toBeNull();
    fireEvent.click(bouton('Réessayer pour Camille'));
    await attendre(0);
    expect(envoi.cloreRelance).toHaveBeenCalledTimes(1);
    expect(ligne()).toBe('Mail envoyé à Camille');
  });

  it('envoi incertain : vérifier, puis dire qu’il est parti ou le rouvrir', async () => {
    envoi.envoyerRelance.mockResolvedValue({ etat: 'incertain' });
    partir();
    await attendre(30_000);
    expect(ligne()).toContain("Mail à Camille : L'OS n'a pas pu confirmer l'envoi.");
    expect(bouton('Rouvrir le mail à Camille')).toBeTruthy();
    envoi.cloreRelance.mockResolvedValue({ simulation: false });
    fireEvent.click(bouton('Le mail à Camille est parti'));
    await attendre(0);
    expect(ligne()).toBe('Mail envoyé à Camille');
  });
});
