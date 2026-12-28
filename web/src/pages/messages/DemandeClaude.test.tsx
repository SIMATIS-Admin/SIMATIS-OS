// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../messages.js', () => ({
  GESTES_MAX: 200,
  fetchConversation: vi.fn(),
  creerRedaction: vi.fn(),
  modifierRedaction: vi.fn(),
  retirerSiVide: vi.fn(() => Promise.resolve({})),
  chercherPersonnes: vi.fn(() => Promise.resolve([])),
  fetchClaude: vi.fn(),
  demanderClaude: vi.fn(),
  fermerClaude: vi.fn(),
  revenirAvantClaude: vi.fn(),
}));
vi.mock('./inbox/useAssistant.js', async (vrai) => ({
  ...(await vrai<typeof import('./inbox/useAssistant.js')>()),
  useArret: vi.fn(() => null),
}));

import {
  creerRedaction,
  demanderClaude,
  fermerClaude,
  fetchClaude,
  fetchConversation,
  modifierRedaction,
  revenirAvantClaude,
  type ClaudeMail,
  type ConversationMail,
} from '../../messages.js';
import {
  conversationMail,
  envoisMail,
  gestesMail,
  ligneMail,
  messageMail,
  redactionMail,
} from './essais.js';
import { useArret } from './inbox/useAssistant.js';
import { Lecture } from './Lecture.js';

const claude = (plus: Partial<ClaudeMail> = {}): ClaudeMail => ({
  enCours: false,
  consigne: 'Dis oui',
  mot: null,
  erreur: null,
  avant: null,
  ...plus,
});
const connu = { etat: 'connu', id: 'k1', nom: 'Paul Fictif', choisi: false } as const;
const lire = (plus: Partial<ConversationMail> = {}) =>
  vi.mocked(fetchConversation).mockResolvedValue(conversationMail({ contact: connu, ...plus }));
const ecran = (tour = 0) => (
  <Lecture
    slug="demo"
    id="b"
    ordre={[ligneMail('b')]}
    encore={false}
    libelles={[]}
    moi="moi@exemple.example"
    tour={tour}
    retour="#/demo/messages/onglet/mails"
    envois={envoisMail()}
    gestes={gestesMail()}
    possible
    onAide={() => undefined}
    onFiltrer={() => undefined}
    onSuivante={() => undefined}
    onChange={() => undefined}
  />
);
const champ = () => screen.findByRole('textbox', { name: 'Demander à Claude' });
const texte = () => screen.findByRole('textbox', { name: 'Texte du mail' });
const bouton = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name });
const demander = async (consigne: string) => {
  fireEvent.change(await champ(), { target: { value: consigne } });
  fireEvent.click(bouton('Envoyer à Claude'));
};
// Relit tout de suite, sans attendre les trois secondes.
const revenir = () => document.dispatchEvent(new Event('visibilitychange'));

describe('Demander à Claude dans une conversation', () => {
  beforeEach(() => {
    localStorage.setItem('simatis.mails.volet', 'ferme');
    vi.mocked(useArret).mockReturnValue(null);
    lire();
    vi.mocked(fetchClaude)
      .mockReset()
      .mockResolvedValue({ claude: claude({ enCours: true }) });
    vi.mocked(demanderClaude)
      .mockReset()
      .mockResolvedValue({ claude: claude({ enCours: true }) });
    vi.mocked(fermerClaude).mockReset().mockResolvedValue({ claude: null });
    vi.mocked(revenirAvantClaude).mockReset().mockResolvedValue({ claude: null });
    vi.mocked(creerRedaction).mockReset().mockResolvedValue(redactionMail());
    vi.mocked(modifierRedaction).mockReset().mockResolvedValue(redactionMail());
  });
  afterEach(cleanup);

  it('demande une réponse, attend, puis la montre à relire', async () => {
    render(ecran());
    await demander('Dis oui pour jeudi');
    await waitFor(() =>
      expect(demanderClaude).toHaveBeenCalledWith('demo', 'b', 'Dis oui pour jeudi'),
    );
    expect(await screen.findByText('Claude relit la conversation')).toBeTruthy();
    // Répondre de son côté maintenant effacerait l'un des deux textes.
    expect(bouton('Répondre').disabled).toBe(true);
    fireEvent.keyDown(document.body, { key: 'r' });
    expect(creerRedaction).not.toHaveBeenCalled();
    lire({
      claude: claude({ mot: 'J’ai dit oui.' }),
      redactions: [redactionMail({ corps: '<p>Bonjour Paul</p>', claude: true })],
    });
    vi.mocked(fetchClaude).mockResolvedValue({ claude: claude({ mot: 'J’ai dit oui.' }) });
    revenir();
    expect((await texte()).textContent).toBe('Bonjour Paul');
    expect(screen.getByText('Écrit par Claude, à relire')).toBeTruthy();
    expect(screen.getByText('J’ai dit oui.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Revenir au texte d’avant' })).toBeNull();
    // Retouché, ce n'est plus son texte.
    (await texte()).innerHTML = 'Bonjour Paul, oui';
    fireEvent.input(await texte());
    expect(screen.queryByText('Écrit par Claude, à relire')).toBeNull();
  });

  it('une réponse préparée s’ouvre toute seule, sans prendre le clavier', async () => {
    lire({ redactions: [redactionMail({ corps: '<p>Bonjour Paul</p>', claude: true })] });
    render(ecran());
    expect((await texte()).textContent).toBe('Bonjour Paul');
    expect(screen.getByText('Écrit par Claude, à relire')).toBeTruthy();
    expect(document.activeElement).not.toBe(await texte());
  });

  it('réécrit la réponse en cours, gardée d’abord, et rend le texte d’avant', async () => {
    render(ecran());
    fireEvent.click(await screen.findByRole('button', { name: 'Répondre' }));
    expect(await screen.findByRole('button', { name: 'Rédige une réponse' })).toBeTruthy();
    (await texte()).innerHTML = 'Bonjour, voici un long texte';
    fireEvent.input(await texte());
    const avant = redactionMail({ corps: 'Bonjour, voici un long texte' });
    lire({ redactions: [avant] });
    fireEvent.click(await screen.findByRole('button', { name: 'Plus court' }));
    await waitFor(() => expect(demanderClaude).toHaveBeenCalledWith('demo', 'b', 'Plus court'));
    expect(vi.mocked(modifierRedaction).mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(demanderClaude).mock.invocationCallOrder[0]!,
    );
    const zone = () => screen.getByRole('group', { name: 'Votre réponse' });
    await waitFor(() => expect(zone().hasAttribute('inert')).toBe(true));

    lire({
      claude: claude({ mot: 'Raccourci.', avant: '<p>Bonjour, voici un long texte</p>' }),
      redactions: [
        redactionMail({ corps: 'Bonjour', claude: true, modifieLe: '2026-12-01T10:05:00.000Z' }),
      ],
    });
    vi.mocked(fetchClaude).mockResolvedValue({ claude: claude({ mot: 'Raccourci.' }) });
    revenir();
    await waitFor(async () => expect((await texte()).textContent).toBe('Bonjour'));
    expect(zone().hasAttribute('inert')).toBe(false);

    lire({ redactions: [{ ...avant, modifieLe: '2026-12-01T10:06:00.000Z' }] });
    fireEvent.click(bouton('Revenir au texte d’avant'));
    await waitFor(async () =>
      expect((await texte()).textContent).toBe('Bonjour, voici un long texte'),
    );
    expect(revenirAvantClaude).toHaveBeenCalledWith('demo', 'b');
    expect(screen.queryByText('Raccourci.')).toBeNull();
  });

  it('le texte arrive aussi quand la boîte se relit avant', async () => {
    lire({ claude: claude({ enCours: true }), redactions: [redactionMail({ corps: 'Un' })] });
    const { rerender } = render(ecran());
    await screen.findByText('Claude relit la conversation');
    lire({
      claude: claude({ mot: 'Voilà.' }),
      redactions: [
        redactionMail({ corps: 'Deux', claude: true, modifieLe: '2026-12-01T10:05:00.000Z' }),
      ],
    });
    rerender(ecran(1));
    await waitFor(async () => expect((await texte()).textContent).toBe('Deux'));
  });

  it('résume sans rien rédiger, et se referme', async () => {
    lire({
      messages: ['m1', 'm2', 'm3'].map((m) => messageMail(m)),
      claude: claude({ mot: 'Paul demande une date.' }),
    });
    render(ecran());
    expect(await screen.findByText('Paul demande une date.')).toBeTruthy();
    expect(bouton('Résume cet échange')).toBeTruthy();
    fireEvent.click(bouton('Fermer la réponse'));
    await waitFor(() => expect(screen.queryByText('Paul demande une date.')).toBeNull());
    expect(fermerClaude).toHaveBeenCalledWith('demo', 'b');
  });

  it('dit ce qui a manqué, et garde la demande à corriger', async () => {
    lire({ claude: claude({ erreur: 'Claude n’a pas répondu en 15 minutes.' }) });
    render(ecran());
    expect((await screen.findByRole('alert')).textContent).toContain('n’a pas répondu');
    expect((await champ()).getAttribute('value')).toBe('Dis oui');
  });

  it('un refus reste écrit à côté de la demande', async () => {
    vi.mocked(demanderClaude).mockRejectedValue(new Error('Claude répond encore.'));
    render(ecran());
    await demander('Dis oui');
    expect((await screen.findByRole('alert')).textContent).toContain('Claude répond encore.');
    expect((await champ()).getAttribute('value')).toBe('Dis oui');
  });

  it('ne plus attendre rend la main', async () => {
    lire({ claude: claude({ enCours: true }) });
    render(ecran());
    fireEvent.click(await screen.findByRole('button', { name: 'Ne plus attendre' }));
    await champ();
    expect(fermerClaude).toHaveBeenCalledWith('demo', 'b');
    expect(bouton('Répondre').disabled).toBe(false);
  });

  it('se tait devant un mail automatique, et dit quand Claude est à l’arrêt', async () => {
    lire({ contact: { etat: 'aucun' } });
    const { unmount } = render(ecran());
    await screen.findByRole('button', { name: 'Répondre' });
    expect(screen.queryByRole('textbox', { name: 'Demander à Claude' })).toBeNull();
    unmount();
    lire();
    vi.mocked(useArret).mockReturnValue('votre Mac ne répond pas');
    render(ecran());
    expect(await screen.findByText(/Claude est à l’arrêt : votre Mac ne répond pas/)).toBeTruthy();
  });
});
