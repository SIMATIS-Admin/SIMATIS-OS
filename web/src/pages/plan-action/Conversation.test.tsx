// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ConversationPlan, PlanEntete } from '../../api.js';
import { Conversation } from './Conversation.js';
import { planFictif } from './fixture.js';

const api = vi.hoisted(() => ({
  poserQuestionPlan: vi.fn(),
  annulerQuestionPlan: vi.fn(),
  appliquerChangementsPlan: vi.fn(),
  ecarterChangementsPlan: vi.fn(),
}));
vi.mock('../../api.js', () => api);

const plan = (conversation: ConversationPlan | null = null): PlanEntete => ({
  ...planFictif().plan,
  conversation,
});
const rendre = (p: PlanEntete) => {
  const onChange = vi.fn();
  const onErreur = vi.fn();
  render(<Conversation slug="demo" plan={p} onChange={onChange} onErreur={onErreur} />);
  return { onChange, onErreur };
};
const propose: ConversationPlan = {
  messages: [
    {
      id: 'm1',
      de: 'marc',
      texte: 'Décale la grille et ajoute un suivi',
      creeLe: '2026-12-11T10:00:00Z',
    },
    {
      id: 'm2',
      de: 'claude',
      texte: 'Voici deux changements.',
      creeLe: '2026-12-11T10:01:00Z',
      statut: 'en_attente',
      changements: [
        {
          operation: { op: 'decaler' },
          resume: 'Décaler l’action 1.1 « Grille » de 1 mois plus tard',
        },
        { operation: { op: 'ajouter_chantier' }, resume: 'Ajouter le chantier « Suivi »' },
      ],
    },
  ],
  enCours: null,
};

describe('Plan d’action : conversation de modification', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.poserQuestionPlan.mockResolvedValue({});
    api.annulerQuestionPlan.mockResolvedValue({ ok: true });
    api.appliquerChangementsPlan.mockResolvedValue({ ok: true });
    api.ecarterChangementsPlan.mockResolvedValue({ ok: true });
  });
  afterEach(() => cleanup());

  it('envoie la demande puis relit le plan ; un champ vide ne s’envoie pas', async () => {
    const { onChange } = rendre(plan());
    const envoyer = screen.getByRole('button', { name: 'Envoyer à Claude' });
    expect(envoyer).toHaveProperty('disabled', true);
    fireEvent.change(screen.getByLabelText('Modification souhaitée'), {
      target: { value: 'Ajoute une revue trimestrielle' },
    });
    fireEvent.click(envoyer);
    await waitFor(() => expect(onChange).toHaveBeenCalled());
    expect(api.poserQuestionPlan).toHaveBeenCalledWith(
      'demo',
      'p1',
      'Ajoute une revue trimestrielle',
    );
  });

  it('montre le fil et les changements proposés, tous cochés', () => {
    rendre(plan(propose));
    expect(screen.getByText('Décale la grille et ajoute un suivi')).toBeTruthy();
    expect(screen.getByText('Voici deux changements.')).toBeTruthy();
    const cases = screen.getAllByRole('checkbox');
    expect(cases).toHaveLength(2);
    expect(cases.every((c) => (c as HTMLInputElement).checked)).toBe(true);
    expect(screen.getByText('Ajouter le chantier « Suivi »')).toBeTruthy();
  });

  it('applique les changements cochés seulement', async () => {
    const { onChange } = rendre(plan(propose));
    fireEvent.click(screen.getAllByRole('checkbox')[0]!);
    fireEvent.click(screen.getByRole('button', { name: 'Appliquer (1)' }));
    await waitFor(() => expect(onChange).toHaveBeenCalled());
    expect(api.appliquerChangementsPlan).toHaveBeenCalledWith('demo', 'p1', 'm2', [1]);
  });

  it('écarte la proposition', async () => {
    const { onChange } = rendre(plan(propose));
    fireEvent.click(screen.getByRole('button', { name: 'Écarter' }));
    await waitFor(() => expect(onChange).toHaveBeenCalled());
    expect(api.ecarterChangementsPlan).toHaveBeenCalledWith('demo', 'p1', 'm2');
  });

  it('un refus à l’application remonte son message et laisse la proposition', async () => {
    api.appliquerChangementsPlan.mockRejectedValue(
      new Error('Action 1.1 introuvable dans le plan.'),
    );
    const { onErreur } = rendre(plan(propose));
    fireEvent.click(screen.getByRole('button', { name: 'Appliquer (2)' }));
    await waitFor(() =>
      expect(onErreur).toHaveBeenCalledWith('Action 1.1 introuvable dans le plan.'),
    );
  });

  it('une proposition déjà traitée n’a plus de boutons', () => {
    const traitee: ConversationPlan = {
      ...propose,
      messages: [
        propose.messages[0]!,
        { ...propose.messages[1]!, statut: 'appliquee', appliquees: [1] },
      ],
    };
    rendre(plan(traitee));
    expect(screen.queryByRole('button', { name: /Appliquer/ })).toBeNull();
    expect(screen.getByText('Appliqué')).toBeTruthy();
  });

  it('pendant que Claude répond : message, relecture régulière, annulation', async () => {
    vi.useFakeTimers();
    try {
      const { onChange } = rendre(
        plan({
          messages: propose.messages.slice(0, 1),
          enCours: { demandeLe: '2026-12-11T10:00:00Z' },
        }),
      );
      expect(screen.getByText(/Claude réfléchit/)).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Envoyer à Claude' })).toBeNull();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(4000);
      });
      expect(onChange).toHaveBeenCalled();
      fireEvent.click(screen.getByRole('button', { name: 'Annuler' }));
      expect(api.annulerQuestionPlan).toHaveBeenCalledWith('demo', 'p1');
    } finally {
      vi.useRealTimers();
    }
  });

  it('affiche l’échec de la dernière demande', () => {
    rendre(plan({ messages: [], enCours: null, erreur: 'Claude n’a pas pu répondre. Réessayez.' }));
    expect(screen.getByText('Claude n’a pas pu répondre. Réessayez.')).toBeTruthy();
  });
});
