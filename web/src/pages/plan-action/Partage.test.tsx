// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PartagePlan } from '../../api.js';

const api = vi.hoisted(() => ({
  fetchPartagePlan: vi.fn(),
  ouvrirAccesPartage: vi.fn(),
  renouvelerAccesPartage: vi.fn(),
  revoquerAccesPartage: vi.fn(),
  publierPartagePlan: vi.fn(),
}));
vi.mock('../../api.js', () => api);
import { Partage } from './Partage.js';

const acteurs = [
  { id: 'a1', libelle: 'Dirigeante', camp: 'client', profil: 'dirigeant' },
  { id: 'a2', libelle: 'Responsable A', camp: 'client', profil: 'membre' },
  { id: 'a3', libelle: 'Conseiller', camp: 'simatis', profil: null },
  { id: 'a4', libelle: 'Sans profil', camp: 'client', profil: null },
] as const;

const etat = (patch: Partial<PartagePlan> = {}): PartagePlan => ({
  mode: 'a_blanc',
  canal: 'site',
  connexion: null,
  acces: [
    {
      id: 'x1',
      acteurId: 'a1',
      personne: 'Dirigeante',
      profil: 'dirigeant',
      expireLe: '2027-06-08T12:00:00.000Z',
      revoqueLe: null,
      expire: false,
      publieLe: null,
      etat: 'a_blanc',
      erreur: null,
      canal: 'site',
      refClient: null,
    },
  ],
  retours: [
    {
      recuLe: '2027-03-10T10:00:00.000Z',
      personne: 'Dirigeante',
      type: 'avancement',
      resume: '« 1.1 Écrire l’offre » : en cours (35 %)',
      resultat: 'applique',
      detail: null,
    },
    {
      recuLe: '2027-03-11T10:00:00.000Z',
      personne: 'Dirigeante',
      type: 'avancement',
      resume: '« 1.1 Écrire l’offre » : faite',
      resultat: 'refuse',
      detail: 'Seule la personne responsable (R) signale l’avancement',
    },
  ],
  ouvertures: [],
  ...patch,
});

const chantiers = [{ id: 'c1', numero: 1, titre: 'Offre' }];
const actions = [{ id: 'x1', ref: '1.1', titre: 'Écrire l’offre' }];

const rendre = (statut: 'brouillon' | 'valide' = 'valide', onErreur = vi.fn()) =>
  render(
    <Partage
      slug="demo"
      id="p1"
      statut={statut}
      acteurs={[...acteurs]}
      chantiers={chantiers}
      actions={actions}
      onErreur={onErreur}
    />,
  );

describe('Plan d’action : onglet Partage', () => {
  beforeEach(() => {
    api.fetchPartagePlan.mockResolvedValue(etat());
  });
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('dit que rien ne part tant que le mode est à blanc, et liste les accès et les retours', async () => {
    rendre();
    expect(await screen.findByText(/mode à blanc/i)).toBeTruthy();
    expect(screen.getByText(/rien n.est envoyé/i)).toBeTruthy();
    const acces = screen.getByRole('group', { name: /Dirigeante/ });
    expect(within(acces).getByText(/prêt, non envoyé/i)).toBeTruthy();
    expect(within(acces).getByText(/08\/06\/2027/)).toBeTruthy();
    expect(screen.getByText(/en cours \(35 %\)/)).toBeTruthy();
    expect(screen.getByText(/refusé/i)).toBeTruthy();
    expect(screen.getByText(/Seule la personne responsable/)).toBeTruthy();
  });

  it('propose seulement les personnes du client avec profil qui n’ont pas déjà un accès', async () => {
    rendre();
    const choix = await screen.findByLabelText('Personne du client');
    const options = within(choix)
      .getAllByRole('option')
      .map((o) => o.textContent);
    expect(options).toEqual(['Choisir…', 'Responsable A (membre)']);
  });

  it('ouvre un accès et montre le lien une seule fois', async () => {
    api.ouvrirAccesPartage.mockResolvedValue({
      id: 'x2',
      jeton: 'j'.repeat(64),
      lien: 'https://site.exemple/plan?t=' + 'j'.repeat(64),
      expireLe: '2027-06-08T12:00:00.000Z',
    });
    rendre();
    fireEvent.change(await screen.findByLabelText('Personne du client'), {
      target: { value: 'a2' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Donner l’accès' }));
    await waitFor(() => expect(api.ouvrirAccesPartage).toHaveBeenCalledWith('demo', 'p1', 'a2'));
    const lien = await screen.findByLabelText('Lien à transmettre');
    expect((lien as HTMLInputElement).value).toMatch(/^https:\/\/site\.exemple\/plan\?t=j+$/);
    expect(screen.getByText(/une seule fois/i)).toBeTruthy();
    // La liste est relue : le lien ne revient pas ensuite.
    expect(api.fetchPartagePlan).toHaveBeenCalledTimes(2);
  });

  it('sans site configuré, le jeton seul est montré avec une explication', async () => {
    api.fetchPartagePlan.mockResolvedValue(etat({ mode: 'non_configure' }));
    api.ouvrirAccesPartage.mockResolvedValue({
      id: 'x2',
      jeton: 'k'.repeat(64),
      lien: null,
      expireLe: '2027-06-08T12:00:00.000Z',
    });
    rendre();
    expect(await screen.findByText(/site n.est pas relié/i)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Personne du client'), { target: { value: 'a2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Donner l’accès' }));
    expect(await screen.findByText(/pas de lien tant que le site n.est pas relié/i)).toBeTruthy();
  });

  it('révoque et renouvelle un accès, puis publie maintenant', async () => {
    api.revoquerAccesPartage.mockResolvedValue({ ok: true });
    api.renouvelerAccesPartage.mockResolvedValue({
      id: 'x1',
      jeton: 'n'.repeat(64),
      lien: 'https://site.exemple/plan?t=' + 'n'.repeat(64),
      expireLe: '2027-09-01T12:00:00.000Z',
    });
    api.publierPartagePlan.mockResolvedValue(etat());
    rendre();
    const acces = await screen.findByRole('group', { name: /Dirigeante/ });
    fireEvent.click(within(acces).getByRole('button', { name: 'Renouveler' }));
    await waitFor(() =>
      expect(api.renouvelerAccesPartage).toHaveBeenCalledWith('demo', 'p1', 'x1'),
    );
    fireEvent.click(within(acces).getByRole('button', { name: 'Révoquer' }));
    await waitFor(() => expect(api.revoquerAccesPartage).toHaveBeenCalledWith('demo', 'p1', 'x1'));
    fireEvent.click(screen.getByRole('button', { name: 'Publier maintenant' }));
    await waitFor(() => expect(api.publierPartagePlan).toHaveBeenCalledWith('demo', 'p1'));
  });

  it('un accès révoqué ou expiré est signalé et ne se révoque plus', async () => {
    api.fetchPartagePlan.mockResolvedValue(
      etat({
        acces: [
          {
            id: 'x1',
            acteurId: 'a1',
            personne: 'Dirigeante',
            profil: 'dirigeant',
            expireLe: '2027-01-01T12:00:00.000Z',
            revoqueLe: '2027-02-01T12:00:00.000Z',
            expire: true,
            publieLe: null,
            etat: 'jamais',
            erreur: null,
            canal: 'site',
            refClient: null,
          },
        ],
      }),
    );
    rendre();
    const acces = await screen.findByRole('group', { name: /Dirigeante/ });
    expect(within(acces).getByText(/révoqué/i)).toBeTruthy();
    expect(within(acces).queryByRole('button', { name: 'Révoquer' })).toBeNull();
    // Une personne dont l'accès est révoqué peut en recevoir un nouveau.
    const options = within(screen.getByLabelText('Personne du client'))
      .getAllByRole('option')
      .map((o) => o.textContent);
    expect(options).toContain('Dirigeante (dirigeant)');
  });

  it('montre une proposition de date décidée par Marc comme acceptée ou écartée', async () => {
    const base = etat().retours[0]!;
    api.fetchPartagePlan.mockResolvedValue(
      etat({
        retours: [
          {
            ...base,
            type: 'proposition',
            resume: '« 1.1 » : fin proposée au 15/04/2027',
            resultat: 'accepte',
          },
          {
            ...base,
            type: 'proposition',
            resume: '« 1.2 » : fin proposée au 01/05/2027',
            resultat: 'ecarte',
          },
        ],
      }),
    );
    rendre();
    expect(await screen.findByText(/acceptée, la date est changée/)).toBeTruthy();
    expect(screen.getByText('écartée')).toBeTruthy();
    expect(screen.queryByText(/à valider dans l.Inbox/)).toBeNull();
  });

  it('affiche l’erreur du site publiée sur un accès', async () => {
    api.fetchPartagePlan.mockResolvedValue(
      etat({ acces: [{ ...etat().acces[0]!, erreur: 'Site : dépôt refusé (503)' }] }),
    );
    rendre();
    expect(await screen.findByText(/dépôt refusé \(503\)/)).toBeTruthy();
  });

  describe('quand le CRM du client est relié (canal relais)', () => {
    const relais = (patch: Partial<PartagePlan> = {}) =>
      etat({
        canal: 'relais',
        connexion: 'Intranet fictif',
        mode: 'reel',
        acces: [],
        ...patch,
      });

    it("explique que le plan part dans le CRM du client et demande l'identifiant de la personne", async () => {
      api.fetchPartagePlan.mockResolvedValue(relais());
      api.ouvrirAccesPartage.mockResolvedValue({
        id: 'x9',
        jeton: null,
        lien: null,
        expireLe: '2027-06-08T12:00:00.000Z',
      });
      rendre();
      expect(await screen.findByText(/envoyé dans le CRM de .{1,2}Intranet fictif/i)).toBeTruthy();
      const bouton = screen.getByRole('button', { name: 'Donner l’accès' });
      fireEvent.change(screen.getByLabelText('Personne du client'), { target: { value: 'a2' } });
      // Sans identifiant, le bouton reste fermé.
      expect((bouton as HTMLButtonElement).disabled).toBe(true);
      fireEvent.change(screen.getByLabelText(/Identifiant de la personne dans le CRM du client/), {
        target: { value: 'u-42' },
      });
      fireEvent.click(bouton);
      await waitFor(() =>
        expect(api.ouvrirAccesPartage).toHaveBeenCalledWith('demo', 'p1', 'a2', 'u-42'),
      );
      // Pas de lien à transmettre : le plan part tout seul.
      expect(await screen.findByText(/le plan part dans le CRM du client/i)).toBeTruthy();
      expect(screen.queryByLabelText('Lien à transmettre')).toBeNull();
      expect(screen.queryByLabelText('Jeton')).toBeNull();
    });

    it("dit que rien ne part en mode à blanc, et montre l'identifiant et l'envoi sur l'accès", async () => {
      api.fetchPartagePlan.mockResolvedValue(
        relais({
          mode: 'a_blanc',
          acces: [
            {
              ...etat().acces[0]!,
              canal: 'relais',
              refClient: 'u-42',
              etat: 'publie',
              publieLe: '2027-03-10T12:00:00.000Z',
            },
          ],
        }),
      );
      rendre();
      expect(await screen.findByText(/rien n.est envoyé au CRM du client/i)).toBeTruthy();
      const acces = screen.getByRole('group', { name: /Dirigeante/ });
      expect(
        within(acces).getByText(/envoyé au CRM du client depuis le 10\/03\/2027/i),
      ).toBeTruthy();
      expect(within(acces).getByText(/u-42/)).toBeTruthy();
      expect(within(acces).getByRole('button', { name: 'Prolonger' })).toBeTruthy();
    });
  });

  it('un plan brouillon ne se partage pas encore', async () => {
    rendre('brouillon');
    expect(await screen.findByText(/validez le plan/i)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Donner l’accès' })).toBeNull();
  });

  it('remonte l’erreur du serveur', async () => {
    api.fetchPartagePlan.mockResolvedValue(etat());
    api.publierPartagePlan.mockRejectedValue(new Error("Le site n'est pas configuré"));
    const onErreur = vi.fn();
    rendre('valide', onErreur);
    fireEvent.click(await screen.findByRole('button', { name: 'Publier maintenant' }));
    await waitFor(() => expect(onErreur).toHaveBeenCalledWith("Le site n'est pas configuré"));
  });
});

describe('Plan d’action : onglet Partage, parties ouvertes', () => {
  it('montre le bloc des parties en plus, avec seulement les membres du client', async () => {
    api.fetchPartagePlan.mockResolvedValue(etat());
    rendre();
    expect(await screen.findByText('Parties en plus pour un membre')).toBeTruthy();
    const membre = screen.getByLabelText<HTMLSelectElement>('Membre');
    expect([...membre.options].map((o) => o.text)).toEqual(['Choisir…', 'Responsable A']);
  });
});
