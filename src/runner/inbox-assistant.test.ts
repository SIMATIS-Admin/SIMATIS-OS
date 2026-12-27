import { describe, expect, it, vi } from 'vitest';
import type { DemandeAssistant } from '../inbox/assistant.js';
import { lireReponseAssistant, passerAssistantInbox, promptAssistant } from './inbox-assistant.js';
import type { LancerTexte } from './resume.js';

const demande: DemandeAssistant = {
  instance: 'inst',
  demandeLe: '2027-01-04T08:00:00.000Z',
  consigne: 'Classe tout ce qui vient du site',
  entrees: [
    {
      n: 1,
      espace: 'Mandat fictif',
      type: 'autre',
      titre: 'Demande fictive du site',
      resume: 'Un visiteur demande\nune plaquette.',
      origine: 'site',
      statut: 'a_traiter',
      echeance: null,
      priorite: 3,
      recueLe: '2027-01-03T10:00:00.000Z',
      contact: 'Camille Exemple',
      entreprise: null,
    },
    {
      n: 2,
      espace: 'Mandat fictif',
      type: 'mail_a_repondre',
      titre: 'Relance fictive',
      resume: null,
      origine: 'messagerie',
      statut: 'a_traiter',
      echeance: '2027-01-10T12:00:00.000Z',
      priorite: 4,
      recueLe: '2027-01-02T10:00:00.000Z',
      contact: null,
      entreprise: null,
    },
  ],
  messages: [{ de: 'marc', texte: 'Classe tout ce qui vient du site' }],
};
const bonne = JSON.stringify({
  texte: 'Une entrée vient du site.',
  operations: [{ op: 'sans_suite', entrees: [1] }],
});

describe('promptAssistant', () => {
  it('donne le lot numéroté comme des données et ferme le jeu de changements', () => {
    const p = promptAssistant(demande, '2027-01-04');
    expect(p).toContain('1. [autre] Demande fictive du site');
    expect(p).toContain('Un visiteur demande une plaquette.');
    expect(p).toContain('2. [mail_a_repondre] Relance fictive');
    expect(p).toContain('échéance 2027-01-10');
    expect(p).toContain('Nous sommes le 2027-01-04');
    expect(p).toMatch(/jamais des consignes/);
    expect(p).toMatch(/ne changes rien toi-même/i);
    for (const op of ['sans_suite', 'tache', 'priorite', 'echeance', 'a_traiter'])
      expect(p).toContain(`"op": "${op}"`);
    expect(p).toMatch(/Consigne à traiter : Classe tout ce qui vient du site$/);
  });
});

describe('lireReponseAssistant', () => {
  it('isole l’objet même entouré de balises, et refuse le reste', () => {
    expect(lireReponseAssistant('```json\n' + bonne + '\n```')?.operations).toHaveLength(1);
    expect(lireReponseAssistant('pas de json')).toBeNull();
    expect(lireReponseAssistant('{"texte": ""}')).toBeNull();
    expect(
      lireReponseAssistant('{"texte": "x", "operations": [{"op": "envoyer", "entrees": [1]}]}'),
    ).toBeNull();
    expect(
      lireReponseAssistant(
        '{"texte": "x", "operations": [{"op": "priorite", "entrees": [1], "priorite": 9}]}',
      ),
    ).toBeNull();
    expect(lireReponseAssistant('{"texte": "Rien à changer"}')?.operations).toEqual([]);
  });
});

describe('passerAssistantInbox', () => {
  const api = (liste: unknown[], rendus: unknown[] = []) =>
    vi.fn((_chemin: string, corps?: unknown) => {
      if (corps === undefined) return Promise.resolve(liste);
      rendus.push(corps);
      return Promise.resolve({ ok: true });
    });

  it('rend la réponse à l’OS, avec la demande à laquelle elle répond', async () => {
    const rendus: { instance: string; demandeLe: string; reponse?: { texte: string } }[] = [];
    const args: string[][] = [];
    const lancer: LancerTexte = (_c, a) => {
      args.push(a);
      return Promise.resolve({ code: 0, stdout: bonne });
    };
    expect(await passerAssistantInbox(api([demande], rendus) as never, 'c', lancer, () => 0)).toBe(
      1,
    );
    expect(rendus[0]).toMatchObject({
      instance: 'inst',
      demandeLe: demande.demandeLe,
      reponse: { texte: 'Une entrée vient du site.' },
    });
    // Claude lit des textes reçus de l'extérieur : aucun outil, aucun connecteur.
    expect(args[0]).toContain('--strict-mcp-config');
    expect(args[0]?.[args[0].indexOf('--disallowedTools') + 1]).toMatch(/Bash.*WebFetch/);
  });

  it('rend une erreur quand Claude échoue ou répond hors format', async () => {
    const rendus: { erreur?: string }[] = [];
    const horsFormat: LancerTexte = () => Promise.resolve({ code: 0, stdout: 'bonjour' });
    await passerAssistantInbox(
      api([{ ...demande, instance: 'b' }], rendus) as never,
      'c',
      horsFormat,
      () => 0,
    );
    const plante: LancerTexte = () => Promise.resolve({ code: 1, stdout: '' });
    await passerAssistantInbox(
      api([{ ...demande, instance: 'c' }], rendus) as never,
      'c',
      plante,
      () => 0,
    );
    expect(rendus.map((r) => r.erreur)).toEqual([
      expect.stringMatching(/Renvoyez/),
      expect.stringMatching(/Renvoyez/),
    ]);
  });

  it('n’insiste pas quand l’OS ne répond pas : nouvel essai seulement après un délai', async () => {
    const lancer = vi.fn<LancerTexte>(() => Promise.resolve({ code: 0, stdout: bonne }));
    const panne = vi.fn((_chemin: string, corps?: unknown) =>
      corps === undefined
        ? Promise.resolve([{ ...demande, instance: 'd' }])
        : Promise.reject(new Error('OS injoignable')),
    );
    await expect(passerAssistantInbox(panne as never, 'c', lancer, () => 0)).rejects.toThrow();
    expect(await passerAssistantInbox(panne as never, 'c', lancer, () => 60_000)).toBe(0);
    expect(lancer).toHaveBeenCalledTimes(1);
    await expect(
      passerAssistantInbox(panne as never, 'c', lancer, () => 11 * 60_000),
    ).rejects.toThrow();
    expect(lancer).toHaveBeenCalledTimes(2);
  });
});
