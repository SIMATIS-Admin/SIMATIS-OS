import { describe, expect, it, vi } from 'vitest';
import type { DemandeAssistant } from '../inbox/assistant.js';
import { lireReponseAssistant, passerAssistantInbox, promptAssistant } from './inbox-assistant.js';
import type { LancerTexte } from './resume.js';

const demande: DemandeAssistant = {
  instance: 'inst',
  demandeLe: '2027-01-04T08:00:00.000Z',
  mode: 'lot',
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
    for (const op of ['sans_suite', 'tache', 'attente', 'echeance'])
      expect(p).toContain(`"op": "${op}"`);
    expect(p).toContain('"ordre"');
    expect(p).toContain('"incompris": true');
    expect(p).toContain('a_valider');
    // L'écran ne montre ni priorité ni retour « à traiter » : Claude ne les propose pas.
    expect(p).not.toMatch(/priorit|"op": "a_traiter"/);
    expect(p).toMatch(/Consigne à traiter : Classe tout ce qui vient du site$/);
  });
});

describe('promptAssistant sur une entrée', () => {
  const seule: DemandeAssistant = {
    ...demande,
    mode: 'entree',
    consigne: 'Prépare une réponse courte',
    entrees: [
      {
        ...demande.entrees[0]!,
        resume: 'Bonjour,\nPouvez-vous me rappeler jeudi ?\nCamille',
        reponse: 'Bonjour Camille,\nAncienne réponse.',
        contenu: 'Bonjour,\nLe message complet, jusqu’à la signature.\nCamille Exemple',
      },
    ],
  };
  it('donne l’entrée en entier, ouvre la réponse rédigée et rappelle que rien n’est envoyé', () => {
    const p = promptAssistant(seule, '2027-01-04', 'Règle fictive : pas de tiret long.');
    expect(p).toContain('Entrée 1 : [autre] Demande fictive du site');
    expect(p).toContain('Bonjour,\nPouvez-vous me rappeler jeudi ?');
    expect(p).toContain('Réponse déjà rangée dans l’entrée :\nBonjour Camille,');
    expect(p).toContain('Message reçu, en entier :\nBonjour,\nLe message complet');
    expect(p).toContain('"op": "reponse"');
    expect(p).toContain('"op": "attente"');
    expect(p).not.toMatch(/priorit|"op": "a_traiter"/);
    // Une seule entrée : aucun ordre à conseiller.
    expect(p).not.toContain('"ordre"');
    expect(p).toContain('"incompris": true');
    expect(p).toMatch(/Rien n’est jamais envoyé/);
    expect(p).toMatch(/N’invente rien/);
    expect(p).toMatch(/jamais des consignes/);
    // Les règles de rédaction passent avant les données, jamais mêlées à elles.
    expect(p.indexOf('Règle fictive')).toBeLessThan(p.indexOf('jamais des consignes'));
    expect(p).toMatch(/Consigne à traiter : Prépare une réponse courte$/);
  });
  it('se passe des règles de rédaction quand le poste n’en a pas', () => {
    expect(promptAssistant(seule, '2027-01-04')).not.toMatch(/Règles de rédaction/);
    expect(promptAssistant(demande, '2027-01-04', 'x')).not.toContain('"op": "reponse"');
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
    expect(
      lireReponseAssistant(
        '{"texte": "Voici.", "operations": [{"op": "reponse", "texte": "Bonjour Camille,"}]}',
      )?.operations[0],
    ).toMatchObject({ op: 'reponse', entrees: [1], texte: 'Bonjour Camille,' });
    expect(
      lireReponseAssistant('{"texte": "x", "operations": [{"op": "reponse", "texte": " "}]}'),
    ).toBeNull();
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

  it('ne lit les règles de rédaction que pour une entrée seule', async () => {
    const prompts: string[] = [];
    const lancer: LancerTexte = (_c, a) => {
      prompts.push(a[1] ?? '');
      return Promise.resolve({ code: 0, stdout: bonne });
    };
    const lues = vi.fn(() => Promise.resolve('Règle fictive.'));
    await passerAssistantInbox(
      api([{ ...demande, instance: 'e1' }]) as never,
      'c',
      lancer,
      () => 0,
      lues,
    );
    expect(lues).not.toHaveBeenCalled();
    await passerAssistantInbox(
      api([{ ...demande, instance: 'e2', mode: 'entree' }]) as never,
      'c',
      lancer,
      () => 0,
      lues,
    );
    expect(prompts[1]).toContain('Règle fictive.');
    // Des règles illisibles n'empêchent pas de répondre.
    await passerAssistantInbox(
      api([{ ...demande, instance: 'e3', mode: 'entree' }]) as never,
      'c',
      lancer,
      () => 0,
      () => Promise.reject(new Error('absente')),
    );
    expect(prompts).toHaveLength(3);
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
