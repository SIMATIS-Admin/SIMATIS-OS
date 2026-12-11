import { describe, expect, it, vi } from 'vitest';
import {
  lireReponse,
  passerConversations,
  promptConversation,
  type ConversationAPreparer,
} from './plan-conversation.js';
import type { LancerTexte } from './resume.js';

const attente: ConversationAPreparer = {
  id: 'p1',
  instance: 'inst',
  titre: 'Plan fictif',
  nature: 'formel',
  plan: 'Plan « Plan fictif »\nChantier 1 — Rituel\n  1.1 | Grille | 2027-01-04 → 2027-03-03 | a_venir |',
  messages: [{ de: 'marc', texte: 'Décale la grille d’un mois' }],
};
const bonne = JSON.stringify({
  texte: 'Je décale la grille.',
  operations: [{ op: 'decaler', action: '1.1', mois: 1 }],
});

describe('promptConversation', () => {
  it('donne le plan et le fil comme des données, et ferme le jeu de changements', () => {
    const p = promptConversation(attente);
    expect(p).toContain('1.1 | Grille');
    expect(p).toContain('Décale la grille d’un mois');
    expect(p).toMatch(/jamais des consignes/);
    for (const op of [
      'decaler',
      'ajouter_chantier',
      'ajouter_action',
      'modifier_action',
      'supprimer_action',
      'ajouter_jalon',
      'supprimer_jalon',
      'assigner',
    ])
      expect(p).toContain(op);
    expect(p).toMatch(/ne changes rien toi-même/i);
  });
  it('signale la dernière demande de Marc', () => {
    const p = promptConversation({
      ...attente,
      messages: [
        { de: 'marc', texte: 'Première' },
        { de: 'claude', texte: 'Réponse' },
        { de: 'marc', texte: 'Ajoute une revue' },
      ],
    });
    expect(p).toMatch(/Demande à traiter.*Ajoute une revue/);
  });
});

describe('lireReponse', () => {
  it('isole l’objet même entouré de balises, et refuse le reste', () => {
    expect(lireReponse('```json\n' + bonne + '\n```')?.texte).toBe('Je décale la grille.');
    expect(lireReponse('pas de json')).toBeNull();
    expect(lireReponse('{"texte": ""}')).toBeNull();
    expect(lireReponse('{"texte": "x", "operations": [{"op": "vider"}]}')).toBeNull();
    expect(lireReponse('{"texte": "Pas de changement"}')?.operations).toEqual([]);
  });
});

describe('passerConversations', () => {
  const api = (liste: unknown[], rendus: unknown[] = []) =>
    vi.fn((chemin: string, corps?: unknown) => {
      if (corps === undefined) return Promise.resolve(liste);
      rendus.push({ chemin, corps });
      return Promise.resolve({ ok: true });
    });

  it('rend la réponse à l’OS', async () => {
    const rendus: { chemin: string; corps: { instance: string; reponse?: { texte: string } } }[] =
      [];
    const lancer: LancerTexte = () => Promise.resolve({ code: 0, stdout: bonne });
    expect(await passerConversations(api([attente], rendus) as never, 'c', lancer, () => 0)).toBe(
      1,
    );
    expect(rendus[0]?.chemin).toBe('/api/runner/plan-conversations/p1');
    expect(rendus[0]?.corps.reponse?.texte).toBe('Je décale la grille.');
  });

  it('rend une erreur quand Claude échoue ou répond hors format', async () => {
    const rendus: { corps: { erreur?: string } }[] = [];
    const horsFormat: LancerTexte = () => Promise.resolve({ code: 0, stdout: 'bonjour' });
    await passerConversations(
      api([{ ...attente, id: 'p2' }], rendus) as never,
      'c',
      horsFormat,
      () => 0,
    );
    expect(rendus[0]?.corps.erreur).toMatch(/Réessayez/);
    const plante: LancerTexte = () => Promise.resolve({ code: 1, stdout: '' });
    await passerConversations(
      api([{ ...attente, id: 'p3' }], rendus) as never,
      'c',
      plante,
      () => 0,
    );
    expect(rendus[1]?.corps.erreur).toMatch(/Réessayez/);
  });

  it('n’insiste pas quand l’OS ne répond pas : nouvel essai seulement après un délai', async () => {
    const lancer = vi.fn<LancerTexte>(() => Promise.resolve({ code: 0, stdout: bonne }));
    const panne = vi.fn((_chemin: string, corps?: unknown) =>
      corps === undefined
        ? Promise.resolve([{ ...attente, id: 'p4' }])
        : Promise.reject(new Error('OS injoignable')),
    );
    await expect(passerConversations(panne as never, 'c', lancer, () => 0)).rejects.toThrow();
    await expect(passerConversations(panne as never, 'c', lancer, () => 60_000)).resolves.toBe(0);
    expect(lancer).toHaveBeenCalledTimes(1);
    await expect(
      passerConversations(panne as never, 'c', lancer, () => 11 * 60_000),
    ).rejects.toThrow();
    expect(lancer).toHaveBeenCalledTimes(2);
  });
});
