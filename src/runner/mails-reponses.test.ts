import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DemandeMail } from '../messages/claude.js';
import { lireReponseMail, passerReponsesMail, promptMail } from './mails-reponses.js';
import type { LancerTexte } from './resume.js';

const demande: DemandeMail = {
  instance: 'inst',
  conversation: 'c1',
  demandeLe: '2027-01-04T08:00:00.000Z',
  consigne: 'Dis oui pour jeudi',
  objet: 'Votre visite',
  personne: 'Camille Exemple <camille@exemple.example>',
  texte: null,
  messages: [
    {
      de: 'Camille Exemple',
      deMoi: false,
      le: '2027-01-03T10:00:00.000Z',
      texte: 'Jeudi vous va ?',
    },
    { de: 'Marc', deMoi: true, le: '2027-01-03T11:00:00.000Z', texte: 'Je regarde.' },
  ],
};
const bonne = JSON.stringify({ mot: 'Voilà.', reponse: 'Bonjour Camille,\n\nJeudi, oui.\n\nMarc' });

describe('promptMail', () => {
  it('donne la conversation comme des données, et rappelle que rien ne part', () => {
    const p = promptMail(demande, '2027-01-04', 'Règle fictive : pas de tiret long.');
    expect(p).toContain('Nous sommes le 2027-01-04');
    expect(p).toContain('Correspondant : Camille Exemple <camille@exemple.example>');
    expect(p).toContain('Camille Exemple, le 2027-01-03 :\nJeudi vous va ?');
    expect(p).toContain('Marc, le 2027-01-03 :\nJe regarde.');
    expect(p).toMatch(/Rien n’est jamais envoyé/);
    expect(p).toMatch(/N’invente rien/);
    expect(p.indexOf('Règle fictive')).toBeLessThan(p.indexOf('jamais des consignes'));
    expect(p.indexOf('jamais des consignes')).toBeLessThan(p.indexOf('Jeudi vous va ?'));
    expect(p).toMatch(/Consigne de Marc : Dis oui pour jeudi$/);
    expect(p).not.toContain('Réponse déjà commencée');
  });
  it('donne la réponse commencée à réécrire', () => {
    expect(promptMail({ ...demande, texte: 'Bonjour, oui.' }, '2027-01-04')).toContain(
      'Réponse déjà commencée par Marc, à reprendre :\nBonjour, oui.',
    );
  });
});

describe('lireReponseMail', () => {
  it('isole l’objet, accepte un mot seul, refuse le reste', () => {
    expect(lireReponseMail('```json\n' + bonne + '\n```')).toMatchObject({ mot: 'Voilà.' });
    expect(lireReponseMail('{"mot": "Il demande une date.", "reponse": null}')).toEqual({
      mot: 'Il demande une date.',
      reponse: null,
    });
    expect(lireReponseMail('{"mot": "Il demande une date."}')?.reponse).toBeNull();
    expect(lireReponseMail('{"mot": "", "reponse": "Bonjour"}')?.mot).toBeNull();
    expect(lireReponseMail('{"mot": "", "reponse": " "}')).toBeNull();
    expect(lireReponseMail('pas de json')).toBeNull();
  });
});

describe('passerReponsesMail', () => {
  let rendus: unknown[];
  let heure = 0;
  const api = (liste: DemandeMail[]) =>
    vi.fn((_chemin: string, corps?: unknown) => {
      if (corps === undefined) return Promise.resolve(liste);
      rendus.push(corps);
      return Promise.resolve({ ok: true });
    }) as unknown as Parameters<typeof passerReponsesMail>[0];
  const lancer = (stdout: string, code = 0) =>
    vi.fn<LancerTexte>(() => Promise.resolve({ code, stdout }));
  beforeEach(() => {
    rendus = [];
    heure += 3_600_000;
  });
  const passer = (l: LancerTexte, d = demande) =>
    passerReponsesMail(api([d]), 'claude', l, () => heure);

  it('rend la réponse de Claude, lancé sans aucun outil', async () => {
    const l = lancer(bonne);
    expect(await passer(l)).toBe(1);
    expect(l.mock.calls[0]![1]).toContain('--strict-mcp-config');
    expect(l.mock.calls[0]![1].join(' ')).toMatch(/--disallowedTools Read,.*WebSearch/);
    expect(rendus).toEqual([
      {
        instance: 'inst',
        conversation: 'c1',
        demandeLe: demande.demandeLe,
        mot: 'Voilà.',
        reponse: 'Bonjour Camille,\n\nJeudi, oui.\n\nMarc',
      },
    ]);
  });
  it('dit l’échec au lieu de laisser attendre', async () => {
    await passer(lancer('désolé', 0));
    await passer(lancer(bonne, 1));
    expect(rendus).toHaveLength(2);
    for (const r of rendus) expect(r).toHaveProperty('erreur');
  });
  it('ne relance pas aussitôt Claude quand le rendu ne passe pas', async () => {
    const l = lancer(bonne);
    const muette = vi.fn((_chemin: string, corps?: unknown) =>
      corps === undefined ? Promise.resolve([demande]) : Promise.reject(new Error('coupure')),
    ) as unknown as Parameters<typeof passerReponsesMail>[0];
    await expect(passerReponsesMail(muette, 'claude', l, () => heure)).rejects.toThrow('coupure');
    await passerReponsesMail(muette, 'claude', l, () => heure + 1000);
    expect(l).toHaveBeenCalledTimes(1);
  });
});
