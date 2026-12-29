// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgendaOs, ConnexionInfo } from '../../api.js';
import { AgendaConnexion, ChoixAgenda } from './AgendaConnexion.js';

const agenda = (id: string, plus: Partial<AgendaOs> = {}): AgendaOs => ({
  id,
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

  it('un agenda illisible le dit à côté de son nom', async () => {
    liste.push(agenda('ancien', { nom: 'Ancien', suivi: true, erreur: 'Not Found' }));
    montrer();
    const ligne = (await screen.findByLabelText(/Ancien/)).closest('li')!;
    expect(within(ligne).getByText(/illisible, à décocher s’il n’existe plus/)).toBeTruthy();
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
    etat = { manquants: { n: 1, premiers } };
    montrer({ fournisseur: 'infomaniak-agenda' });
    expect(
      await screen.findByText(
        /Un rendez-vous à venir de Google Agenda n’est pas chez Infomaniak : Point fictif \(mardi 12 janvier\)\. Recopiez/,
      ),
    ).toBeTruthy();
    cleanup();
    etat = { manquants: { n: 7, premiers } };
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
