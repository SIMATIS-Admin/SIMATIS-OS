// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgendaOs, ConnexionInfo } from '../../api.js';
import { AgendaConnexion, ChoixAgenda } from './AgendaConnexion.js';

const agenda = (id: string, plus: Partial<AgendaOs> = {}): AgendaOs => ({
  id,
  fournisseur: 'google',
  sorte: 'moi',
  nom: `Agenda ${id}`,
  nomOrigine: null,
  couleur: '#1f3a68',
  droits: 'modification',
  principal: false,
  affiche: true,
  suivi: false,
  genre: 'simple',
  erreur: null,
  ...plus,
});
const connexion = (plus: Partial<ConnexionInfo> = {}): ConnexionInfo => ({
  kind: 'agenda',
  fournisseur: 'google-agenda',
  etat: 'ok',
  reglages: { tamponMin: 15 },
  derniereSynchro: new Date(Date.now() - 3 * 60_000).toISOString(),
  derniereErreur: null,
  secret: { nom: 'GOOGLE_REFRESH_TOKEN', present: true },
  ...plus,
});

type Appel = { url: string; method: string; body: unknown };
let appels: Appel[] = [];
let liste: AgendaOs[] = [];
let etat: object = {};
let refus: Record<string, string> = {};

const faux = (url: string, init?: { method?: string; body?: string }) => {
  const method = init?.method ?? 'GET';
  const body = init?.body ? (JSON.parse(init.body) as Record<string, unknown>) : undefined;
  appels.push({ url, method, body });
  const cle = Object.keys(refus).find((c) => `${method} ${url}`.endsWith(c));
  if (cle) return Promise.resolve(Response.json({ error: refus[cle] }, { status: 400 }));
  const id = /\/agendas\/(.+)$/.exec(url)?.[1];
  if (method === 'PATCH' && id)
    liste = liste.map((a) => (a.id === id ? { ...a, suivi: body?.suivi === true } : a));
  if (method === 'POST' && url.endsWith('/agendas'))
    liste = [...liste, agenda(String(body?.identifiant), { suivi: true, sorte: 'relie' })];
  if (url.endsWith('/reservation')) return Promise.resolve(Response.json({ possible: false }));
  if (url.includes('/agendas'))
    return Promise.resolve(
      Response.json({ etat: 'ok', releveLe: '2027-01-10T08:00:00Z', ...etat, agendas: liste }),
    );
  return Promise.resolve(Response.json({ ok: true }));
};
const trouver = (method: string, fin: string) =>
  appels.find((a) => a.method === method && a.url.endsWith(fin));

describe('Paramètres > Connexions > Agenda', () => {
  const onChange = vi.fn();
  const montrer = (plus: Partial<ConnexionInfo> = {}) =>
    render(<AgendaConnexion slug="pilote" c={connexion(plus)} onChange={onChange} />);

  beforeEach(() => {
    [appels, refus, etat] = [[], {}, {}];
    onChange.mockClear();
    liste = [
      agenda('marc', { nom: 'Marc', principal: true, suivi: true }),
      agenda('zoe', { nom: 'Zoé', sorte: 'relie', droits: 'lecture' }),
    ];
    vi.stubGlobal('fetch', vi.fn(faux));
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('cocher un agenda le compte ; un refus remet la case et dit pourquoi', async () => {
    montrer();
    const zoe = await screen.findByLabelText<HTMLInputElement>(/Zoé/);
    expect(zoe.checked).toBe(false);
    expect(screen.getByLabelText<HTMLInputElement>(/Marc/).checked).toBe(true);
    fireEvent.click(zoe);
    await waitFor(() =>
      expect(trouver('PATCH', '/api/i/pilote/agendas/zoe')?.body).toEqual({ suivi: true }),
    );
    await waitFor(() => expect(screen.getByLabelText<HTMLInputElement>(/Zoé/).checked).toBe(true));

    refus = { '/agendas/marc': 'Gardez au moins un agenda coché.' };
    fireEvent.click(screen.getByLabelText(/Marc/));
    expect(await screen.findByText('Gardez au moins un agenda coché.')).toBeTruthy();
    expect(screen.getByLabelText<HTMLInputElement>(/Marc/).checked).toBe(true);
  });

  it('une salle et les jours fériés ne se comptent pas : pas de case ; un agenda par lien, si', async () => {
    liste = [
      agenda('marc', { suivi: true }),
      agenda('perso', { fournisseur: 'os', sorte: 'os', nom: 'Agenda à part' }),
      agenda('salle', { fournisseur: 'os', sorte: 'os', genre: 'salle', nom: 'Salle fictive' }),
      agenda('feries', { fournisseur: 'os', sorte: 'os', genre: 'feries', nom: 'Jours fériés' }),
      agenda('lien', { fournisseur: 'lien', sorte: 'relie', nom: 'Agenda par lien' }),
    ];
    montrer();
    await screen.findByRole('checkbox', { name: /Agenda marc/ });
    expect(screen.getAllByRole('checkbox')).toHaveLength(3);
    expect(screen.getByRole('checkbox', { name: /Agenda à part/ })).toBeTruthy();
    fireEvent.click(screen.getByRole('checkbox', { name: /Agenda par lien/ }));
    await waitFor(() =>
      expect(trouver('PATCH', '/api/i/pilote/agendas/lien')?.body).toEqual({ suivi: true }),
    );
  });

  it('un agenda pas relu dit pourquoi, à côté de son nom', async () => {
    liste.push(
      agenda('ancien', { nom: 'Ancien', suivi: true, erreur: 'Google ne répond pas (503).' }),
    );
    montrer();
    const ligne = (await screen.findByLabelText(/Ancien/)).closest('li')!;
    expect(within(ligne).getByText(/pas relu : Google ne répond pas \(503\)\./)).toBeTruthy();
  });

  it('passage retenu par un agenda : lequel, et quoi faire', async () => {
    etat = { passage: { vers: 'infomaniak', restants: ['Équipe'], total: 4, repris: 4 } };
    montrer({
      fournisseur: 'infomaniak-agenda',
      derniereErreur: 'Le changement d’agenda n’est pas fini.',
    });
    expect(
      await screen.findByText(
        /Vos rendez-vous viennent encore de Google Agenda : « Équipe » n’a pas encore pu être lu chez Infomaniak\. S’il ne sert plus, décochez-le\./,
      ),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: /quand même/ })).toBeNull();
    expect(screen.queryByText(/Le changement d’agenda n’est pas fini/)).toBeNull();
    // Un accès refusé, lui, se dit toujours.
    cleanup();
    montrer({
      fournisseur: 'infomaniak-agenda',
      etat: 'erreur',
      derniereErreur: 'Infomaniak refuse.',
    });
    expect(await screen.findByText(/Dernière lecture : Infomaniak refuse\./)).toBeTruthy();
  });

  it('pendant le changement, seuls les agendas du nouveau fournisseur se cochent', async () => {
    liste.push(agenda('copie', { nom: 'Copie Google', fournisseur: 'infomaniak', suivi: true }));
    etat = { passage: { vers: 'infomaniak', restants: [], total: 40, repris: 3 } };
    montrer({ fournisseur: 'infomaniak-agenda' });
    await screen.findByLabelText(/Copie Google/);
    expect(screen.getAllByRole('checkbox')).toHaveLength(1);
  });

  it('date de lecture : celle de la liste affichée, pas celle d’avant', async () => {
    etat = { releveLe: new Date().toISOString() };
    montrer({ derniereSynchro: null });
    expect(await screen.findByText(/Relu à l’instant|Relu à l'instant/)).toBeTruthy();
    cleanup();
    etat = { etat: 'erreur', releveLe: null, erreur: 'Google 503' };
    montrer({ derniereSynchro: null });
    expect(await screen.findByText(/Pas encore lu/)).toBeTruthy();
  });

  it('revenu à Google, le formulaire d’Infomaniak est refermé', async () => {
    const { rerender } = montrer();
    fireEvent.click(await screen.findByRole('button', { name: 'Passer à l’agenda Infomaniak' }));
    expect(screen.getByLabelText(/Mot de passe d’application/)).toBeTruthy();
    for (const fournisseur of ['infomaniak-agenda', 'google-agenda'])
      rerender(
        <AgendaConnexion slug="pilote" c={connexion({ fournisseur })} onChange={onChange} />,
      );
    expect(screen.queryByLabelText(/Mot de passe d’application/)).toBeNull();
  });

  it('copie presque vide : explique, et ne passe que si Marc confirme', async () => {
    etat = { passage: { vers: 'infomaniak', restants: [], total: 40, repris: 3 } };
    montrer({ fournisseur: 'infomaniak-agenda' });
    expect(
      await screen.findByText(
        /Vos rendez-vous viennent encore de Google Agenda : Infomaniak n’a que 3 de vos 40 rendez-vous à venir\. Cochez l’agenda qui les porte, ou recopiez-les\./,
      ),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Passer quand même à Infomaniak' }));
    await waitFor(() => expect(trouver('POST', '/api/i/pilote/agendas/passage')).toBeTruthy());
    await waitFor(() => expect(onChange).toHaveBeenCalled());
  });

  it('copie sans aucun rendez-vous : la phrase reste juste', async () => {
    etat = { passage: { vers: 'google', restants: [], total: 1, repris: 0 } };
    montrer();
    expect(
      await screen.findByText(
        /viennent encore d’Infomaniak : Google Agenda n’a pas votre rendez-vous à venir\./,
      ),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Passer quand même à Google Agenda' })).toBeTruthy();
  });

  it('retour à Google : dit ce qui n’est que chez Infomaniak', async () => {
    const premiers = [{ titre: 'Point fictif', debut: '2027-01-12T09:00:00Z' }];
    etat = { manquants: { de: 'infomaniak', n: 1, premiers } };
    montrer();
    expect(
      await screen.findByText(
        /Un rendez-vous à venir d’Infomaniak n’est pas dans Google Agenda : Point fictif \(mardi 12 janvier\)\. Ajoutez-le/,
      ),
    ).toBeTruthy();
  });

  it('dit de quand date la lecture, et relit à la demande', async () => {
    montrer({ derniereErreur: 'Google 503' });
    expect(await screen.findByText(/Relu il y a 3 min/)).toBeTruthy();
    expect(screen.getByText(/Google 503/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Relire maintenant' }));
    await waitFor(() =>
      expect(trouver('POST', '/api/i/pilote/connexions/agenda/sync')).toBeTruthy(),
    );
    await waitFor(() => expect(onChange).toHaveBeenCalled());
  });

  it('ajoute un agenda Google par son identifiant', async () => {
    montrer();
    const champ = await screen.findByLabelText("Identifiant d'un autre agenda");
    fireEvent.change(champ, { target: { value: ' salle@exemple.example ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Ajouter' }));
    expect(await screen.findByLabelText(/salle@exemple.example/)).toBeTruthy();
    expect(trouver('POST', '/agendas')?.body).toEqual({ identifiant: 'salle@exemple.example' });
  });

  it('passe à Infomaniak : prévient, vérifie, puis bascule', async () => {
    montrer();
    fireEvent.click(await screen.findByRole('button', { name: 'Passer à l’agenda Infomaniak' }));
    expect(screen.getByText(/refaites d’abord la copie de votre agenda Google/i)).toBeTruthy();
    expect(screen.getByText(/Ce n’est pas le mot de passe d’appareil des mails/)).toBeTruthy();
    const bouton = screen.getByRole<HTMLButtonElement>('button', {
      name: 'Vérifier et brancher l’agenda Infomaniak',
    });
    expect(bouton.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(/Identifiant Infomaniak/), {
      target: { value: 'ZZ00000' },
    });
    const motDePasse = screen.getByLabelText<HTMLInputElement>(/Mot de passe d’application/);
    expect(motDePasse.type).toBe('password');
    fireEvent.change(motDePasse, { target: { value: 'fictif' } });
    refus = { '/connexions/infomaniak-agenda': 'Infomaniak refuse cet identifiant.' };
    fireEvent.click(bouton);
    expect(await screen.findByText('Infomaniak refuse cet identifiant.')).toBeTruthy();
    expect(onChange).not.toHaveBeenCalled();
    refus = {};
    fireEvent.click(bouton);
    await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1));
    expect(trouver('POST', '/connexions/infomaniak-agenda')?.body).toEqual({
      identifiant: 'ZZ00000',
      motDePasse: 'fictif',
    });
  });

  it('chez Infomaniak : pas d’identifiant Google, et le retour est possible', async () => {
    montrer({ fournisseur: 'infomaniak-agenda' });
    await screen.findByLabelText(/Marc/);
    expect(screen.queryByLabelText("Identifiant d'un autre agenda")).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Revenir à Google Agenda' }));
    await waitFor(() =>
      expect(trouver('POST', '/api/i/pilote/connexions/agenda/google')).toBeTruthy(),
    );
    await waitFor(() => expect(onChange).toHaveBeenCalled());
  });

  it('dit quels rendez-vous à venir manquent chez Infomaniak', async () => {
    const premiers = [{ titre: 'Point fictif', debut: '2027-01-12T09:00:00Z' }];
    etat = { manquants: { de: 'google', n: 1, premiers } };
    montrer({ fournisseur: 'infomaniak-agenda' });
    expect(
      await screen.findByText(
        /Un rendez-vous à venir de Google Agenda n’est pas chez Infomaniak : Point fictif \(mardi 12 janvier\)\. Recopiez/,
      ),
    ).toBeTruthy();
    cleanup();
    etat = { manquants: { de: 'google', n: 7, premiers } };
    montrer({ fournisseur: 'infomaniak-agenda' });
    expect(await screen.findByText(/^7 rendez-vous à venir .* janvier\)… Recopiez/)).toBeTruthy();
  });

  it('chez Infomaniak, accès refusé : le mot de passe se ressaisit ici', async () => {
    etat = { etat: 'erreur', releveLe: null, erreur: 'Infomaniak refuse.' };
    liste = [];
    montrer({
      fournisseur: 'infomaniak-agenda',
      etat: 'erreur',
      derniereSynchro: null,
      derniereErreur: 'Infomaniak refuse.',
    });
    expect(await screen.findByLabelText(/Mot de passe d’application/)).toBeTruthy();
    expect(screen.getAllByText(/Infomaniak refuse\./).length).toBeGreaterThan(0);
  });

  it('rien de branché : Google ou Infomaniak', () => {
    render(
      <ChoixAgenda slug="pilote" onChange={onChange}>
        <p>Bouton Google</p>
      </ChoixAgenda>,
    );
    expect(screen.getByText('Bouton Google')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Agenda Infomaniak' }));
    expect(screen.queryByText('Bouton Google')).toBeNull();
    expect(screen.getByLabelText(/Identifiant Infomaniak/)).toBeTruthy();
    // Rien à recopier : il n'y a pas d'agenda en place.
    expect(screen.queryByText(/refaites d’abord la copie/i)).toBeNull();
  });
});
