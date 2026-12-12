import { verifier, type Message } from 'os-agents-relay';
import { describe, expect, it } from 'vitest';
import {
  assemblerInstantane,
  estMessagePlan,
  lireRetourRecu,
  messageRetrait,
  messagesInstantane,
  PROFIL_PLAN,
  type PartiePlan,
} from './miroir.js';
import type { ContenuPartage } from './partage-vue.js';

// Tous les noms et valeurs sont fictifs.
const UUID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

function contenu(nbActions: number, titreLong = 'x'): ContenuPartage {
  return {
    plan: { titre: 'Plan fictif', statut: 'valide', demarrage: '2027-01-04' },
    personne: { libelle: 'Dirigeante fictive', profil: 'dirigeant' },
    chantiers: [{ id: UUID(900), numero: 1, titre: 'Offre' }],
    actions: Array.from({ length: nbActions }, (_, i) => ({
      id: UUID(i + 1),
      chantierId: UUID(900),
      parentId: null,
      ref: `1.${i + 1}`,
      titre: `Action ${i + 1} ${titreLong}`,
      livrable: null,
      debut: '2027-01-04',
      fin: '2027-02-01',
      continue: false,
      statut: 'a_venir',
      avancement: null,
      roles: ['R'],
      signalable: true,
    })),
    responsabilites: Array.from({ length: nbActions }, (_, i) => ({
      actionId: UUID(i + 1),
      acteur: 'Dirigeante fictive',
      role: 'R',
    })),
    jalons: [
      { date: '2027-03-01', libelle: 'Revue', type: 'revue', actionId: null, atteintLe: null },
    ],
    indicateurs: [],
    propositions: [],
  };
}

const donnee = (m: Message): PartiePlan => {
  const part = m.parts.find((p) => p.kind === 'data');
  if (part?.kind !== 'data') throw new Error('partie data absente');
  return part.data as unknown as PartiePlan;
};
const brut = (m: Message): Record<string, unknown> => {
  const part = m.parts.find((p) => p.kind === 'data');
  if (part?.kind !== 'data') throw new Error('partie data absente');
  return part.data;
};
const cadre = {
  planId: UUID(500),
  refClient: 'utilisateur-17',
  publieLe: '2027-03-10T12:00:00.000Z',
  empreinte: 'a'.repeat(64),
};

describe('Profil plan/1 : instantané', () => {
  it('un petit plan tient dans un message libre valide pour le kit', () => {
    const msgs = messagesInstantane({ ...cadre, contenu: contenu(3) });
    expect(msgs).toHaveLength(1);
    const m = msgs[0]!;
    expect(verifier('message', m)).toEqual([]);
    expect(m.metadata).toMatchObject({ type: 'info', profil: PROFIL_PLAN });
    expect(estMessagePlan(m)).toBe(true);
    expect(String((m.metadata as Record<string, unknown>)['sujet'])).not.toMatch(/[\r\n]/);
    expect(donnee(m)).toMatchObject({
      profil: PROFIL_PLAN,
      genre: 'plan',
      planId: cadre.planId,
      personne: 'utilisateur-17',
      partie: 1,
      parties: 1,
      empreinte: cadre.empreinte,
    });
  });

  it('un grand plan se découpe sous la taille voulue, chaque action une seule fois', () => {
    const complet = contenu(120, 'y'.repeat(200));
    const msgs = messagesInstantane({ ...cadre, contenu: complet, tailleMax: 12_000 });
    expect(msgs.length).toBeGreaterThan(2);
    for (const m of msgs) {
      expect(verifier('message', m)).toEqual([]);
      expect(Buffer.byteLength(JSON.stringify(donnee(m)))).toBeLessThanOrEqual(12_000);
    }
    const parties = msgs.map((m) => donnee(m));
    expect(new Set(parties.map((p) => p.instantane)).size).toBe(1);
    expect(parties.map((p) => p.partie)).toEqual(parties.map((_, i) => i + 1));
    expect(parties.every((p) => p.parties === msgs.length)).toBe(true);
    const ids = parties.flatMap((p) => (p.contenu.actions ?? []).map((a) => a.id));
    expect(ids).toHaveLength(120);
    expect(new Set(ids).size).toBe(120);
    // Une responsabilité voyage avec son action.
    for (const p of parties) {
      const dans = new Set((p.contenu.actions ?? []).map((a) => a.id));
      for (const r of p.contenu.responsabilites ?? []) expect(dans.has(r.actionId)).toBe(true);
    }
  });

  it('le client réassemble exactement le contenu envoyé, dans le désordre aussi', () => {
    const complet = contenu(60, 'z'.repeat(150));
    const msgs = messagesInstantane({ ...cadre, contenu: complet, tailleMax: 8_000 });
    const parties = msgs.map((m) => donnee(m)).reverse();
    expect(assemblerInstantane(parties)).toEqual(complet);
  });

  it("refuse d'assembler un instantané incomplet", () => {
    const msgs = messagesInstantane({
      ...cadre,
      contenu: contenu(60, 'z'.repeat(150)),
      tailleMax: 8_000,
    });
    const parties = msgs.map((m) => donnee(m)).slice(1);
    expect(() => assemblerInstantane(parties)).toThrow(/incomplet/i);
  });
});

describe('Profil plan/1 : retrait', () => {
  it('dit au CRM du client de retirer la copie de la personne', () => {
    const m = messageRetrait({ planId: cadre.planId, refClient: 'utilisateur-17' });
    expect(verifier('message', m)).toEqual([]);
    expect(estMessagePlan(m)).toBe(true);
    expect(brut(m)).toEqual({
      profil: PROFIL_PLAN,
      genre: 'retrait',
      planId: cadre.planId,
      personne: 'utilisateur-17',
    });
  });
});

describe('Profil plan/1 : retour reçu du client', () => {
  const message = (data: Record<string, unknown>): Message =>
    ({
      kind: 'message',
      messageId: 'm1',
      role: 'user',
      parts: [
        { kind: 'text', text: 'Retour du plan' },
        { kind: 'data', data: { profil: PROFIL_PLAN, genre: 'retour', ...data } },
      ],
      metadata: { type: 'info', sujet: 'Retour du plan', profil: PROFIL_PLAN },
    });
  const base = {
    id: 'ret-1',
    planId: UUID(500),
    personne: 'utilisateur-17',
    recuLe: '2027-03-11T09:30:00.000Z',
    actionId: UUID(1),
  };

  it('lit un avancement', () => {
    const r = lireRetourRecu(
      message({ ...base, type: 'avancement', statut: 'en_cours', avancement: 40 }),
    );
    expect(r).toEqual({
      ok: true,
      retour: { ...base, type: 'avancement', statut: 'en_cours', avancement: 40 },
    });
  });

  it('lit une proposition de date', () => {
    const r = lireRetourRecu(
      message({ ...base, type: 'proposition', nouvelleFin: '2027-05-20', motif: 'Fictif' }),
    );
    expect(r).toMatchObject({
      ok: true,
      retour: { type: 'proposition', nouvelleFin: '2027-05-20' },
    });
  });

  it.each([
    ['statut inconnu', { type: 'avancement', statut: 'abandonnee' }],
    ['avancement hors limites', { type: 'avancement', statut: 'faite', avancement: 140 }],
    ['date impossible', { type: 'proposition', nouvelleFin: '2027-02-31' }],
    ['identifiant invalide', { type: 'avancement', statut: 'faite', id: 'a b' }],
    ['action absente', { type: 'avancement', statut: 'faite', actionId: undefined }],
    ['type inconnu', { type: 'suppression' }],
  ])('refuse un retour mal formé : %s', (_nom, extra) => {
    const r = lireRetourRecu(message({ ...base, ...extra }));
    expect(r.ok).toBe(false);
  });

  it('ne confond pas un message ordinaire avec le profil', () => {
    const ordinaire = {
      kind: 'message',
      messageId: 'm2',
      role: 'user',
      parts: [{ kind: 'text', text: 'Bonjour' }],
      metadata: { type: 'info', sujet: 'Bonjour' },
    } as Message;
    expect(estMessagePlan(ordinaire)).toBe(false);
  });
});
