// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../agenda.js', async (original) => ({
  ...(await original<object>()),
  fetchInvitation: vi.fn(),
  repondreInvitation: vi.fn(),
  supprimerEvenement: vi.fn(),
  annulerGesteAgenda: vi.fn(),
}));

import {
  annulerGesteAgenda,
  fetchInvitation,
  repondreInvitation,
  supprimerEvenement,
  type InvitationMail,
} from '../../agenda.js';
import { ApiError } from '../../api.js';
import { InvitationRecue } from './InvitationRecue.js';

const invitation = (plus: Partial<InvitationMail> = {}): InvitationMail => ({
  methode: 'REQUEST',
  etat: 'ouverte',
  titre: 'Point reçu',
  debut: '2027-01-07T08:00:00.000Z',
  fin: '2027-01-07T09:30:00.000Z',
  journee: false,
  serie: false,
  lieu: '3 rue Fictive',
  lienVisio: 'https://visio.example/abc',
  organisateur: { adresse: 'claire@boreal.example', nom: 'Claire Fictive' },
  envoyePar: null,
  maReponse: null,
  agenda: null,
  conflit: null,
  libre: true,
  ...plus,
});
const dansLAgenda = (plus: object = {}) => ({
  id: 'e1',
  version: 'v1',
  portee: 'tout' as const,
  change: null,
  debut: '2027-01-07T08:00:00.000Z',
  fin: '2027-01-07T09:30:00.000Z',
  ...plus,
});
const donner = (...vues: (InvitationMail | null)[]) => {
  vi.mocked(fetchInvitation).mockReset();
  for (const v of vues) vi.mocked(fetchInvitation).mockResolvedValueOnce({ invitation: v });
};
const texte = () => (document.body.textContent ?? '').replaceAll('\u00a0', ' ');
const ouvrir = () => render(<InvitationRecue slug="demo" messageId="m1" />);
const bouton = (name: string) => screen.findByRole<HTMLButtonElement>('button', { name });

describe('L’invitation d’un mail', () => {
  beforeEach(() => {
    vi.mocked(repondreInvitation).mockReset();
    vi.mocked(supprimerEvenement).mockReset();
    vi.mocked(annulerGesteAgenda).mockReset().mockResolvedValue({});
  });
  afterEach(() => {
    vi.useRealTimers();
    cleanup();
  });

  it('envoyée par un autre au nom de l’organisateur : c’est dit', async () => {
    donner(invitation({ envoyePar: { adresse: 'secretariat@boreal.example', nom: 'Léa' } }));
    ouvrir();
    await bouton('Oui');
    expect(texte()).toContain(
      'Envoyé par Léa (secretariat@boreal.example), au nom de Claire Fictive.',
    );
  });

  it('dit qui invite, quand, où, et si Marc est libre', async () => {
    donner(invitation());
    ouvrir();
    await screen.findByRole('group', { name: 'Invitation : Point reçu' });
    expect(fetchInvitation).toHaveBeenCalledWith('demo', 'm1');
    expect(texte()).toContain('Claire Fictive vous invite');
    expect(texte()).toContain('jeudi 7 janvier, 9 h à 10 h 30');
    expect(texte()).toContain('3 rue Fictive');
    expect(texte()).toContain('Vous êtes libre.');
    expect(screen.getByRole('link', { name: 'Lien de la visio' }).getAttribute('href')).toBe(
      'https://visio.example/abc',
    );
    for (const nom of ['Oui', 'Peut-être', 'Non'])
      expect((await bouton(nom)).getAttribute('aria-pressed')).toBe('false');
  });

  it('oui : enregistré, et dix secondes pour annuler', async () => {
    donner(
      invitation({ libre: false, conflit: 'Point banque' }),
      invitation({ maReponse: 'oui', agenda: dansLAgenda() }),
      invitation(),
    );
    vi.mocked(repondreInvitation).mockResolvedValue({
      jeton: 'j1',
      envoyerLe: new Date(Date.now() + 10_000).toISOString(),
      dansLOs: false,
    });
    ouvrir();
    await screen.findByText(/En même temps que « Point banque »/);
    fireEvent.click(await bouton('Oui'));
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Non' }).disabled).toBe(true);
    await waitFor(() => expect(texte()).toContain('Vous avez accepté.'));
    expect(repondreInvitation).toHaveBeenCalledWith('demo', 'm1', 'oui');
    expect((await bouton('Oui')).getAttribute('aria-pressed')).toBe('true');
    expect(texte()).toMatch(/Claire Fictive le saura dans \d+ s/);
    fireEvent.click(await bouton('Annuler'));
    await waitFor(() => expect(annulerGesteAgenda).toHaveBeenCalledWith('demo', 'j1'));
    await waitFor(() => expect(texte()).not.toContain('Vous avez accepté'));
    expect(screen.queryByRole('button', { name: 'Annuler' })).toBeNull();
  });

  it('les dix secondes passées : la réponse part, elle ne s’annule plus', async () => {
    donner(invitation(), invitation({ maReponse: 'non' }));
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.mocked(repondreInvitation).mockResolvedValue({
      jeton: 'j1',
      envoyerLe: new Date(Date.now() + 10_000).toISOString(),
      dansLOs: false,
    });
    ouvrir();
    fireEvent.click(await bouton('Non'));
    await screen.findByRole('button', { name: 'Annuler' });
    await act(() => vi.advanceTimersByTimeAsync(10_500));
    expect(screen.queryByRole('button', { name: 'Annuler' })).toBeNull();
    expect(texte()).toContain('Vous avez refusé. La réponse part à Claire Fictive.');
  });

  it('déjà répondu : le même bouton ne renvoie rien, un autre change d’avis', async () => {
    donner(invitation({ maReponse: 'oui', agenda: dansLAgenda() }));
    vi.mocked(repondreInvitation).mockRejectedValue(
      new ApiError('Agenda en lecture seule.', 400, {}),
    );
    ouvrir();
    fireEvent.click(await bouton('Oui'));
    expect(repondreInvitation).not.toHaveBeenCalled();
    expect(texte()).not.toContain('Vous êtes libre');
    fireEvent.click(await bouton('Non'));
    expect((await screen.findByRole('alert')).textContent).toBe('Agenda en lecture seule.');
    expect((await bouton('Non')).disabled).toBe(false);
  });

  it('déplacée, ou ailleurs : ce qui a changé, et le même oui redevient utile', async () => {
    const avant = dansLAgenda({ change: 'horaire', debut: '2027-01-05T08:00:00.000Z' });
    donner(invitation({ agenda: avant }));
    ouvrir();
    await screen.findByText(/Déplacé/);
    expect(texte()).toContain('Déplacé : c’était le mardi 5 janvier, 9 h.');
    cleanup();
    donner(invitation({ maReponse: 'oui', agenda: dansLAgenda({ change: 'lieu' }) }));
    vi.mocked(repondreInvitation).mockReturnValue(new Promise(() => undefined));
    ouvrir();
    await screen.findByText(/Le lieu ou le lien a changé/);
    fireEvent.click(await bouton('Oui'));
    expect(repondreInvitation).toHaveBeenCalledWith('demo', 'm1', 'oui');
  });

  it('annulée : à retirer de l’agenda, et à remettre', async () => {
    const vue = invitation({ methode: 'CANCEL', maReponse: 'oui', agenda: dansLAgenda() });
    donner(vue, { ...vue, agenda: null }, vue);
    vi.mocked(supprimerEvenement).mockResolvedValue({
      id: null,
      jeton: 'j2',
      prevenir: null,
      dansLOs: false,
    });
    ouvrir();
    await screen.findByText(/Claire Fictive a annulé/);
    expect(screen.queryByRole('button', { name: 'Oui' })).toBeNull();
    fireEvent.click(await bouton('Retirer de l’agenda'));
    await waitFor(() =>
      expect(supprimerEvenement).toHaveBeenCalledWith('demo', 'e1', {
        version: 'v1',
        portee: 'tout',
      }),
    );
    await screen.findByText(/Retiré de votre agenda/);
    fireEvent.click(await bouton('Annuler'));
    await bouton('Retirer de l’agenda');
    expect(annulerGesteAgenda).toHaveBeenCalledWith('demo', 'j2');
  });

  it.each([
    ['passee', /Ce rendez-vous est passé/],
    ['remplacee', /Un mail plus récent remplace cette invitation/],
    ['etrangere', /ne vient pas de l’organisateur/],
  ] as const)('%s : dite, sans bouton', async (etat, phrase) => {
    donner(invitation({ etat, agenda: dansLAgenda() }));
    ouvrir();
    await screen.findByText(phrase);
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('une série, une journée entière, un titre vide', async () => {
    donner(
      invitation({
        titre: '',
        serie: true,
        journee: true,
        debut: '2027-01-07',
        fin: '2027-01-09',
        lieu: null,
        lienVisio: null,
      }),
    );
    ouvrir();
    await screen.findByRole('group', { name: 'Invitation' });
    expect(texte()).toContain('Plusieurs dates, à partir du jeudi 7 janvier');
  });

  it('rien d’utile dans la pièce : rien à l’écran ; une panne se dit', async () => {
    donner(null);
    const { container } = ouvrir();
    await waitFor(() => expect(container.textContent).toBe(''));
    cleanup();
    vi.mocked(fetchInvitation).mockReset().mockRejectedValueOnce(new Error('coupé'));
    ouvrir();
    donner(invitation());
    fireEvent.click(await bouton('Réessayer'));
    await bouton('Oui');
  });
});
